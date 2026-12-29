import GLib from 'gi://GLib';

import {ContextSelection, NO_CONTEXT, WindowMarks} from '../extension/contexts.js';
import {watchSessionEnd} from '../extension/sessionEnd.js';
import {WindowSwitcher} from '../extension/switcher.js';
import {reminder} from '../extension/transitions.js';
import {Level} from '../extension/usage.js';

function check(value, message) {
    if (!value)
        throw new Error(message);
}

function flush() {
    return new Promise(resolve => GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    }));
}

const a = {key: 'work', label: 'Work'};
const b = {key: 'study', label: 'Study'};
const c = {key: 'sport', label: 'Sport'};
const ab = {...a, others: [b]};
let nextWindowId = 0;
const selection = new ContextSelection();
selection.update([{start: 60, end: 70, text: 'Work: write'}], 60);
check(selection.target.key === a.key, 'Follow calendar at event start');
selection.manual = NO_CONTEXT;
check(!selection.current && selection.target === NO_CONTEXT, 'Explicit No context has no active tag');
selection.update([{start: 70, end: 80, text: 'Study: read'}], 70);
check(selection.target === NO_CONTEXT, 'No context overrides a calendar change');
selection.manual = null;
check(selection.target.key === b.key, 'Follow the latest event');
selection.update([], 90);
check(selection.target === null, 'A calendar gap is distinct from No context');

// ContextStore.startup drops the last Shell's live identities and applied
// target. Its on-disk conversion is covered by contextState.js.
function inherited({live, missing}) {
    return {target: null, live: new Map(), missing: [...live.values(), ...missing]};
}

function fixture() {
    const windows = [];
    const closes = [], opens = [], errors = [], reports = [];
    const backend = {
        async capture(window) {
            if (window.fail)
                throw new Error('capture failed');
            return window.unsafe ? null : {windows: [{appId: 'same.desktop'}], workspace: window.workspace};
        },
        close(window) {
            closes.push(window);
            if (!window.decline)
                window.closed();
            return true;
        },
        async reopen(profile, bind) {
            const window = makeWindow();
            window.workspace = profile.workspace;
            check(bind(window), 'Restored window must have a fresh identity');
            opens.push(window);
        },
        destroy() {},
    };
    const switcher = new WindowSwitcher(backend, (window, tags) => marks.bind(window, tags),
        (error, restore) => {
            errors.push(error.message);
            if (restore)
                reports.push(restore);
        });
    const marks = new WindowMarks(null, switcher);
    function makeWindow(...tags) {
        const id = ++nextWindowId;
        const window = {
            title: 'Identical window',
            get_stable_sequence: () => id,
            connectObject(signal, onClose) {
                check(signal === 'unmanaged', 'Only a confirmed close makes a window missing');
                this.closed = onClose;
            },
        };
        windows.push(window);
        for (const tag of tags)
            marks.toggle(window, tag);
        return window;
    }
    switcher.switchTo(a);
    const count = tag => windows.filter(window => marks.has(window, tag.key)).length;
    return {backend, switcher, marks, count, makeWindow, closes, opens, errors, reports};
}

{
    const {switcher, makeWindow, closes} = fixture();
    const events = [
        {id: 'paper', start: 540, end: 600, text: 'Work: Write'},
        {id: 'class', start: 600, end: 660, text: 'Study: Read'},
    ];
    const contexts = new ContextSelection(true);
    const work = makeWindow(a);
    makeWindow(a, b);
    makeWindow();
    await flush(); // Wait for the marked windows' first layout snapshots.
    contexts.update(events, 598);
    const plan = reminder(events, 598, contexts, {level: Level.PANEL, lead: 2, extension: 10});
    check(switcher.preview(plan.next).close === 1, 'Preview excludes shared and unmarked windows');
    contexts.temporary = plan.actions.find(action => action.id === 'both');
    contexts.update(events, 600);
    switcher.switchTo(contexts.target);
    await flush();
    check(!closes.length, 'Keep both retains the outgoing windows during the extension');
    contexts.update(events, 610);
    switcher.switchTo(contexts.target);
    await flush();
    check(closes.length === 1 && closes[0] === work, 'Only the exclusively outgoing window closes on expiry');
    switcher.destroy();
}

{
    const {backend, switcher, marks, count, makeWindow, closes, opens, errors} = fixture();
    const shared = makeWindow(a, b);
    const outgoing = makeWindow(a, c);
    const unmarked = makeWindow(a);
    marks.toggle(unmarked, a);
    makeWindow();
    const unsafe = makeWindow(a);
    unsafe.unsafe = true;
    const incoming = makeWindow(b);
    outgoing.workspace = 7;
    switcher.switchTo(null);
    await flush();
    check(!closes.length, 'Calendar gap does nothing');
    switcher.switchTo(b);
    await flush();
    check(closes.length === 1 && closes[0] === outgoing, 'Close only eligible marked windows');
    check(marks.has(shared, b.key) && marks.has(incoming, b.key), 'Keep all incoming windows');
    check(marks.choices(null, b, []).some(tag => tag.key === c.key), 'Keep missing tags selectable');
    const preview = (target, close, reopen) => {
        const counts = switcher.preview(target);
        check(counts.close === close && counts.reopen === reopen,
            `Expected ${close} closes and ${reopen} reopens, got ${JSON.stringify(counts)}`);
    };
    preview(a, 1, 1); // The shared window stays, the outgoing one returns.
    preview(b, 0, 0);
    preview(c, 2, 1); // The unmarked and unsafe windows stay open.
    preview(null, 0, 0);
    preview(NO_CONTEXT, 2, 0);
    backend.canClose = window => window !== incoming;
    preview(a, 0, 1);
    delete backend.canClose;
    check(closes.length === 1 && !opens.length && switcher.snapshot().target === b.key,
        'Preview has no side effects');
    backend.ready = false;
    preview(a, 0, 0);
    backend.ready = true;
    switcher.switchTo({...b});
    switcher.switchTo(c);
    check(!switcher.preview(a).reopen, 'Do not count a window already queued for launch');
    await flush();
    check(opens.length === 1 && opens[0].workspace === 7, 'Use the most recent snapshot');
    check(marks.has(opens[0], a.key) && marks.has(opens[0], c.key), 'Rebind all tags');
    switcher.switchTo(NO_CONTEXT);
    await flush();
    check(!count(b) && marks.has(unsafe, a.key), 'No context keeps unsafe windows');
    switcher.switchTo(a);
    switcher.switchTo(a);
    await flush();
    check(opens.length === 3 && count(a) === 3, 'Exactly one replacement per missing window');
    check(!closes.includes(unmarked) && !closes.includes(unsafe) && !errors.length, 'Untouched windows');
}

{
    const {switcher, makeWindow, marks, closes} = fixture();
    const requests = [];
    switcher.onManualClose = request => requests.push(request);
    switcher.switchTo(ab);
    const free = makeWindow();
    const shared = makeWindow(a, b, c);
    await flush();
    switcher.requestClose(free, () => closes.push(free));
    check(closes[0] === free && !requests.length, 'Unmarked windows close normally');
    const close = () => switcher.requestClose(shared, () => closes.push(shared));
    close();
    check(requests[0].window === shared && requests[0].tags.map(tag => tag.key).join() === 'work,study',
        'Ask before closing and offer only the active assignments');
    check(closes.length === 1 && marks.has(shared, a.key), 'Dismissing the question leaves the window intact');
    close();
    requests[1].remove([a.key]);
    check(closes[1] === shared && marks.has(shared, a.key), 'Wait for the app to accept the close');
    shared.closed();
    const {missing} = switcher.snapshot();
    check(requests.length === 2 && missing.length === 1 && !missing[0].tags.has(a.key) &&
        missing[0].tags.has(b.key) && missing[0].tags.has(c.key),
        'Remove only the chosen mark once, retaining other active and inactive assignments');
}
{
    const {backend, switcher, makeWindow, closes, opens} = fixture();
    const requests = [];
    switcher.onManualClose = request => requests.push(request);
    const window = makeWindow(a);
    await flush();
    switcher.requestClose(window, () => closes.push(window));
    // Like a Shell close, a context switch also goes through Meta.Window.delete.
    const close = backend.close;
    backend.close = win => switcher.requestClose(win, () => close(win));
    switcher.switchTo(NO_CONTEXT);
    await flush();
    requests[0].remove([a.key]);
    check(requests.length === 1 && closes.length === 1, 'No recursive prompt or stale close on context exit');
    let restored;
    switcher.onRestored = win => {
        if (switcher.canAskBeforeClose(win))
            restored = win;
    };
    switcher.switchTo(a);
    await flush();
    check(opens.length === 1 && restored === opens[0],
        'The close shortcut sees the restored assignment even without a new focus change');
}
{
    const {switcher, makeWindow, marks, opens} = fixture();
    const requests = [];
    switcher.onManualClose = request => requests.push(request);
    switcher.switchTo(ab);
    const first = makeWindow(a, b, c);
    const second = makeWindow(a);
    await flush();
    const id = switcher.snapshot().live.get(first.get_stable_sequence()).id;
    first.closed();
    second.closed();
    requests[0].reopen();
    await flush();
    const state = switcher.snapshot();
    check(opens.length === 1 && state.missing.length === 1 &&
        state.live.get(opens[0].get_stable_sequence()).id === id &&
        [a, b, c].every(tag => marks.has(opens[0], tag.key)),
        'Undo only the requested close, preserving its ID and all marks');
    switcher.switchTo(NO_CONTEXT);
    requests[1].reopen();
    await flush();
    check(opens.length === 1, 'A stale undo cannot reopen a window after switching away');
}
{
    const {switcher, makeWindow, marks, closes, opens} = fixture();
    const requests = [];
    switcher.onManualClose = request => requests.push(request);
    const first = makeWindow(a);
    const second = makeWindow(a);
    const free = makeWindow(a);
    marks.toggle(free, a);
    await flush();
    const firstId = switcher.snapshot().live.get(first.get_stable_sequence()).id;
    free.closed();
    first.closed();
    check(requests.length === 1 && requests[0].tags[0].key === a.key &&
        switcher.snapshot().missing[0].tags.has(a.key), 'Keep the state until a manual close is answered');
    const selection = new ContextSelection(true, a);
    selection.close(requests[0].tags.map(tag => tag.key));
    switcher.switchTo(selection.target);
    await flush();
    check(requests.length === 1 && closes.length === 1 && closes[0] === second,
        'Closing a context never prompts for its other windows');
    switcher.switchTo(a);
    await flush();
    check(opens.length === 2 && opens.every(win => marks.has(win, a.key)) &&
        [...switcher.snapshot().live.values()].some(record => record.id === firstId),
        'Close context brings back the original manually closed window with its mark');
    switcher.switchTo(NO_CONTEXT, true);
    opens[0].closed();
    check(requests.length === 1 && switcher.snapshot().missing.length === 1, 'No prompt during shutdown');
}
{
    const {switcher, makeWindow, marks, count, opens, closes} = fixture();
    const requests = [];
    switcher.onManualClose = request => requests.push(request);
    switcher.switchTo(ab);
    const shared = makeWindow(a, b, c);
    const keep = makeWindow(b);
    const leave = makeWindow(a);
    await flush();
    shared.closed();
    check(requests[0].tags.map(tag => tag.key).join() === 'work,study' &&
        requests[0].labels.join() === 'Work,Study,Sport' && switcher.snapshot().missing[0].tags.has(c.key),
        'Name all saved marks after app exit but only offer active contexts for removal');
    check(!switcher.preview(b).reopen, 'Do not promise a relaunch of a shared window just closed');
    switcher.switchTo(b);
    await flush();
    check(!opens.length && closes.length === 1 && closes[0] === leave && marks.has(keep, b.key),
        'Closing just Work leaves Study open without undoing the manual close');
    switcher.switchTo(ab);
    await flush();
    check(opens.length === 2 && count(b) === 2 && count(c) === 1,
        'Returning to Work restores the shared window once with all its tags');
    switcher.switchTo(null);
    keep.closed();
    check(requests.length === 1, 'A calendar gap has no context to close');
}
{
    const {backend, switcher, makeWindow, opens} = fixture();
    backend.restoreProfiles = profile => [profile, {...profile}];
    switcher.switchTo(ab);
    const requests = [];
    switcher.onManualClose = request => requests.push(request);
    const folders = makeWindow(a, b, c);
    const only = makeWindow(a);
    await flush();
    folders.closed();
    only.closed();
    const {missing} = switcher.snapshot();
    check(missing.length === 4 && missing.every(r => r.tags.has(a.key)) &&
        missing.filter(r => r.tags.has(b.key) && r.tags.has(c.key)).length === 2,
        'Keep all marks on every saved folder when the application quits');
    requests[0].remove([a.key]);
    const remaining = switcher.snapshot().missing;
    check(remaining.filter(r => r.tags.has(a.key)).length === 2 &&
        remaining.filter(r => !r.tags.has(a.key) && r.tags.has(b.key) && r.tags.has(c.key)).length === 2,
        'Explicit removal after an app quit applies to all saved folders of just that window');
    switcher.switchTo(a);
    await flush();
    check(!opens.length, 'A remaining shared tag does not immediately undo an app exit');
    switcher.switchTo(b);
    await flush();
    check(opens.length === 2, 'Preserved marks restore on the next activation');
}

{
    const {switcher, count, makeWindow, closes, opens} = fixture();
    makeWindow(a);
    makeWindow(b);
    makeWindow(a, b);
    makeWindow(c);
    switcher.switchTo(NO_CONTEXT);
    await flush();
    check(switcher.preview(ab).reopen === 3, 'Count a missing shared window only once');
    switcher.switchTo(ab);
    await flush();
    check(opens.length === 3 && count(a) === 2 && count(b) === 2,
        'Restore windows belonging to either active tag once');

    const ac = {...a, others: [c]};
    const counts = switcher.preview(ac);
    check(counts.close === 1 && counts.reopen === 1, 'Preview changes to the secondary context alone');
    switcher.switchTo(ac);
    await flush();
    check(closes.length === 5 && opens.length === 4 && count(a) === 2 && count(b) === 1 && count(c) === 1,
        'Changing the secondary context leaves the shared window open');
    switcher.switchTo(null);
    await flush();
    check(closes.length === 5 && opens.length === 4, 'A gap preserves both contexts’ windows');
}
{
    const before = fixture();
    before.switcher.switchTo(ab);
    const first = before.makeWindow(a);
    const second = before.makeWindow(b);
    const shared = before.makeWindow(a, b, c);
    await flush();
    const saved = before.switcher.snapshot();
    check(saved.target === a.key && saved.otherTargets?.join() === b.key, 'Save both applied contexts');
    before.switcher.destroy();

    const recovery = fixture();
    recovery.switcher.resume(inherited(saved), []);
    recovery.switcher.switchTo(ab);
    await flush();
    check(recovery.opens.length === 3 && recovery.count(b) === 2 &&
        !recovery.marks.has(second, b.key), 'Login restores secondary and shared windows once');

    const {switcher, opens, closes} = fixture();
    switcher.resume(saved, [first, shared]); // The second window went away during the reload.
    switcher.switchTo({...b, others: [a]});
    await flush();
    check(!opens.length && !closes.length && switcher.snapshot().target === b.key,
        'Reordering the same set after a reload updates the primary without replaying the switch');
    shared.closed();
    const parked = switcher.snapshot().missing.find(record => record.tags.has(c.key));
    check(parked?.tags.size === 3, 'Closing a shared window preserves all marks at every level');
}
{
    const {switcher, makeWindow, opens, closes, marks} = fixture();
    const window = makeWindow(b);
    window.decline = true;
    switcher.switchTo(ab);
    switcher.switchTo(a);
    switcher.switchTo(ab);
    await flush();
    check(!closes.length, 'Re-adding a secondary tag cancels an outstanding capture');
    switcher.switchTo(a);
    await flush();
    switcher.switchTo(ab);
    window.closed();
    await flush();
    check(closes.length === 1 && opens.length === 1 && marks.has(opens[0], b.key),
        'A delayed close is recovered when its secondary tag returns');
}
{
    const {backend, switcher, makeWindow, opens, reports, marks} = fixture();
    makeWindow(b);
    makeWindow(b);
    switcher.switchTo(NO_CONTEXT);
    await flush();
    const reopen = backend.reopen;
    let fail;
    backend.reopen = (profile, bind) => fail ? reopen(profile, bind) :
        new Promise((_resolve, reject) => { fail = reject; });
    switcher.switchTo(ab);
    await flush();
    const cb = {...c, others: [b]};
    check(!switcher.preview(cb).reopen, 'Queued secondary windows do not inflate preview counts');
    switcher.switchTo(cb);
    fail(new Error('launch failed'));
    await flush();
    check(reports.length === 1 && reports[0].missing === 1 && opens.length === 1 && marks.has(opens[0], b.key),
        'A change of primary preserves pending secondary launches and reports their failures once');
}
for (const keep of [false, true]) {
    const {backend, switcher, makeWindow, opens, closes, reports} = fixture();
    makeWindow(b);
    switcher.switchTo(NO_CONTEXT);
    await flush();
    const reopen = backend.reopen;
    let finish;
    backend.reopen = async (profile, bind) => {
        await reopen(profile, bind);
        return new Promise(resolve => { finish = resolve; });
    };
    switcher.switchTo(ab);
    await flush();
    switcher.switchTo(keep ? b : a);
    await flush();
    check(opens.length === 1 && closes.length === 1, 'Never close a window mid-placement');
    finish('partial');
    await flush();
    check(keep ? reports.length === 1 && !reports[0].missing && closes.length === 1 :
        !reports.length && closes[1] === opens[0], 'Finish placement against the latest selection');
}

{
    const {switcher, makeWindow, closes, opens, errors} = fixture();
    const declined = makeWindow(a);
    declined.decline = true;
    const failed = makeWindow(a);
    failed.fail = true;
    switcher.switchTo(b);
    await flush();
    check(errors.includes('capture failed') && !closes.includes(failed), 'Snapshot failure prevents close');
    switcher.switchTo(c);
    await flush();
    switcher.switchTo(a);
    await flush();
    check(closes.length === 1 && !opens.length, 'A declined or pending close never produces a duplicate');
    declined.closed();
    await flush();
    check(opens.length === 1, 'A delayed close after a fast return is recovered');
}

{
    const {switcher, marks, makeWindow, closes, opens} = fixture();
    const window = makeWindow(a);
    switcher.switchTo(b);
    switcher.switchTo(a);
    await flush();
    check(!closes.length, 'A stale capture cannot close a window after switching back');
    switcher.switchTo(b);
    marks.toggle(window, a);
    await flush();
    check(!closes.length, 'Removing the last mark cancels a queued close');
    marks.toggle(window, a);
    await flush();
    window.closed();
    await flush();
    check(!opens.length, 'A manual close is respected until a future switch');
    switcher.switchTo(b);
    switcher.switchTo(a);
    switcher.destroy();
    await flush();
    check(!opens.length, 'Disable cancels pending relaunches');
}

{
    const {backend, switcher, makeWindow, closes} = fixture();
    let refresh, prepared, finish;
    backend.watch = (_window, changed) => { refresh = changed; };
    backend.prepareClose = () => new Promise(resolve => { prepared = resolve; });
    makeWindow(a);
    switcher.switchTo(b);
    await flush();
    backend.capture = () => new Promise(resolve => { finish = resolve; });
    refresh();
    prepared(null);
    await flush();
    check(!closes.length, 'A pending document change invalidates a prepared close');
    finish(null);
    await flush();
}

for (const change of ['none', 'add unrelated', 'switch back', 'add outgoing', 'gap', 'logout',
    'remove mark', 'disable', 'already closed']) {
    const {backend, switcher, marks, makeWindow, closes, errors} = fixture();
    const outgoing = makeWindow(a);
    outgoing.decline = true;
    makeWindow(a, b);
    makeWindow();
    let authorize, stopped = false, confirmed = false;
    backend.prepareClose = async window => {
        check(window === outgoing && !closes.length, 'Only prepare the outgoing window, before close');
        return {
            confirm: valid => new Promise(resolve => {
                authorize = () => {
                    confirmed = valid();
                    resolve();
                };
            }),
            stop: () => { stopped = true; },
        };
    };
    switcher.switchTo(b);
    await flush();
    check(closes.length === 1 && closes[0] === outgoing && authorize, 'Wait for the requested close prompt');
    if (change === 'add unrelated')
        switcher.switchTo({...b, others: [c]});
    if (change === 'switch back')
        switcher.switchTo(a);
    if (change === 'add outgoing')
        switcher.switchTo({...b, others: [a]});
    if (change === 'gap')
        switcher.switchTo(null);
    if (change === 'logout')
        switcher.switchTo(NO_CONTEXT, true);
    if (change === 'remove mark')
        marks.toggle(outgoing, a);
    if (change === 'disable')
        switcher.destroy();
    if (change === 'already closed')
        outgoing.closed();
    authorize();
    await flush();
    const expected = change === 'none' || change === 'add unrelated';
    check(stopped && confirmed === expected && closes.length === 1 && !errors.length,
        `Prompt authorization: ${change}`);
}

{
    const {backend, switcher, makeWindow, closes, opens} = fixture();
    makeWindow(a);
    switcher.switchTo(b);
    await flush();
    let release;
    const original = backend.reopen;
    backend.reopen = (profile, bind) => new Promise(resolve => {
        release = () => resolve(original(profile, bind));
    });
    switcher.switchTo(a);
    await flush();
    switcher.switchTo(b);
    release();
    await flush();
    check(opens.length === 1 && closes[1] === opens[0], 'Late launches follow the latest context');
}

{
    const {backend, switcher, makeWindow, marks, opens, errors, reports} = fixture();
    makeWindow(a);
    makeWindow(a);
    switcher.switchTo(b);
    await flush();
    const reopen = backend.reopen;
    let attempts = 0;
    let fail;
    backend.reopen = (profile, bind) => {
        if (++attempts === 1) {
            return new Promise((_resolve, reject) => {
                fail = () => reject(new Error('launch failed'));
            });
        }
        return reopen(profile, bind);
    };
    switcher.switchTo(a);
    await flush();
    check(attempts === 1 && !opens.length, 'Same-app launches run one at a time');
    fail();
    await flush();
    check(errors.includes('launch failed') && opens.length === 1, 'A failed launch releases the queue');
    check(reports.length === 1 && reports[0].total === 2 && reports[0].missing === 1,
        'One report includes both attempted windows of the same app');
    switcher.switchTo(null);
    reports[0].retry();
    await flush();
    check(attempts === 2, 'An old notification cannot reopen windows after a switch');
    switcher.switchTo(a);
    await flush();
    check(attempts === 3 && opens.length === 2 && opens.every(win => marks.has(win, a.key)),
        'Only the missing window is retried');
}
{
    const {backend, switcher, makeWindow, opens, reports} = fixture();
    for (let i = 0; i < 4; i++)
        makeWindow(a);
    switcher.switchTo(b);
    await flush();
    let attempts = 0;
    const reopen = backend.reopen;
    backend.reopen = async (profile, bind) => {
        const attempt = ++attempts;
        if (attempt === 1)
            throw new Error('private document path');
        if (attempt === 2)
            return 'cancelled';
        await reopen(profile, bind);
        return attempt === 3 ? 'partial' : 'complete';
    };
    switcher.switchTo(a);
    await flush();
    const [report] = reports;
    check(reports.length === 1 && report.total === 3 && report.missing === 1 && opens.length === 2,
        'Skip cancellations and distinguish partial placement from a missing window');
    check(report.appIds.join(',') === 'same.desktop,same.desktop' &&
        !JSON.stringify(report).includes('private'), 'Report only application IDs and counts');
    report.retry();
    report.retry();
    await flush();
    check(attempts === 5 && opens.length === 3 && reports.length === 1,
        'Retry only missing windows once and stay silent on success');
}
{
    const {backend, switcher, makeWindow, reports} = fixture();
    makeWindow(a);
    switcher.switchTo(b);
    await flush();
    let fail;
    backend.reopen = () => new Promise((_resolve, reject) => { fail = reject; });
    switcher.switchTo(a);
    await flush();
    switcher.switchTo(b);
    fail(new Error('late launch failure'));
    await flush();
    check(!reports.length, 'A stale failure cannot interrupt a different context');
}
{
    const {backend, switcher, makeWindow, marks, opens, closes} = fixture();
    const skipped = [];
    backend.skipped = window => skipped.push(window);
    const changed = makeWindow(a, c);
    const shared = makeWindow(a, b);
    const unmarked = makeWindow();
    await flush();
    changed.unsafe = true; // The current state can no longer be restored.
    switcher.switchTo(b);
    await flush();
    check(!closes.length && skipped.length === 1 && skipped[0] === changed,
        'Only warn for outgoing windows without recoverable state');
    check(!switcher.snapshot().live.get(changed.get_stable_sequence()).profile,
        'A completed refresh with no safe launcher must not save the previous document for login');
    check(marks.has(shared, a.key) && !marks.has(unmarked, a.key), 'Other windows remain untouched');
    changed.closed();
    switcher.switchTo(c);
    await flush();
    check(!opens.length, 'A failed refresh discards a stale snapshot');
}
{
    const {backend, switcher, makeWindow, marks, opens, closes} = fixture();
    let onTitle;
    backend.watch = (_window, changed) => { onTitle = changed; };
    const window = makeWindow(a);
    window.decline = true;
    window.workspace = 2;
    switcher.switchTo(NO_CONTEXT);
    await flush();
    check(closes[0] === window, 'Request a normal close when leaving a context');
    window.unsafe = true;
    onTitle(); // Terminal drops the shell and clears its title during shutdown.
    await flush();
    window.closed();
    switcher.switchTo(a);
    await flush();
    check(opens.length === 1 && opens[0].workspace === 2 && marks.has(opens[0], a.key),
        'A shutdown notification cannot erase the verified snapshot');
}
{
    const {backend, switcher, makeWindow, marks, opens} = fixture();
    const changes = new Map();
    backend.watch = (window, changed) => {
        changes.set(window, changed);
        return () => changes.delete(window);
    };
    backend.capture = window => ({windows: [{appId: 'files.desktop'}], content: window.path});
    backend.reopen = (profile, bind) => {
        const window = makeWindow();
        window.path = profile.content;
        bind(window);
        opens.push(window);
    };
    const first = makeWindow(a, b);
    first.path = '/first/Work';
    changes.get(first)();
    await flush();
    first.path = '/second/Work';
    changes.get(first)();
    await flush();
    first.closed();
    check(!changes.size, 'Stop observing a closed window');
    check(switcher.snapshot().missing[0].tags.has(a.key), 'An app closing keeps the active mark');
    switcher.switchTo(c);
    switcher.switchTo(b);
    await flush();
    check(opens[0].path === '/second/Work' && changes.has(opens[0]), 'Track the latest folder across a manual close');
    marks.toggle(opens[0], b);
    check(changes.has(opens[0]), 'Keep observing the window while another mark remains');
    marks.toggle(opens[0], a);
    check(!changes.size, 'Removing the final mark releases the content watcher');
}
{
    const {backend, switcher, makeWindow, marks, opens, closes} = fixture();
    backend.restoreProfiles = profile => [profile, {...profile}];
    const folders = makeWindow(a, c);
    switcher.switchTo(b);
    await flush();
    check(closes.length === 1 && closes[0] === folders, 'Close a tab group only once');
    check(switcher.preview(a).reopen === 2, 'Preview the actual number of Files windows to reopen');
    switcher.switchTo(a);
    await flush();
    check(opens.length === 2 && opens.every(win => marks.has(win, c.key)), 'Each reopened folder keeps every tag');
    marks.toggle(opens[0], a);
    check(marks.has(opens[1], a.key), 'Changing one folder mark leaves the other folder alone');
    switcher.switchTo(b);
    await flush();
    check(closes.includes(opens[0]) && closes.includes(opens[1]), 'No extra folder left behind');
}
{
    const before = fixture();
    const shared = before.makeWindow(a, b);
    before.makeWindow(a);
    before.makeWindow(b);
    before.switcher.switchTo(b);
    await flush();
    const paused = before.switcher.snapshot();
    before.switcher.destroy();

    const {switcher, makeWindow, marks, closes, opens} = fixture();
    const replacement = makeWindow();
    switcher.resume(paused, [shared, replacement]);
    switcher.switchTo(b);
    await flush();
    check(marks.has(shared, a.key) && marks.has(shared, b.key), 'Resume all marks on the same live window');
    check(!marks.has(replacement, b.key) && !opens.length, 'Ignore windows replaced while disabled');
    switcher.switchTo(a);
    await flush();
    check(!closes.length && opens.length === 1 && marks.has(opens[0], a.key),
        'Resume closed windows only on returning to their context');
}

{
    const before = fixture();
    const shared = before.makeWindow(a, b);
    before.makeWindow(a);
    const manual = before.makeWindow(b);
    manual.get_pid = () => 55;
    await flush();
    before.switcher.switchTo(b);
    await flush();
    manual.closed();
    const snapshot = before.switcher.snapshot();
    check(snapshot.missing.length === 2, 'An app exit preserves even a single active mark');
    before.switcher.destroy();
    const {switcher, marks, closes, opens, makeWindow} = fixture();
    const replacement = makeWindow();
    switcher.resume(snapshot, [replacement, shared]);
    switcher.switchTo(b);
    await flush();
    check(marks.has(shared, a.key) && marks.has(shared, b.key), 'Restore multiple tags');
    check(!marks.has(replacement, a.key) && !closes.length && !opens.length,
        'Same-context reload never replays a manual close or grabs a replacement');
    switcher.switchTo(a);
    await flush();
    check(opens.length === 1 && marks.has(opens[0], a.key), 'Missing marked window returns once');
}

{
    const before = fixture();
    const live = before.makeWindow(a, b);
    live.get_pid = () => 55;
    before.makeWindow(c);
    await flush();
    const saved = before.switcher.snapshot();
    before.switcher.destroy();

    const reload = fixture();
    const impostor = reload.makeWindow();
    impostor.get_pid = () => 56;
    impostor.get_stable_sequence = live.get_stable_sequence;
    reload.switcher.resume(saved, [impostor]);
    check(!reload.marks.has(impostor, a.key), 'Sequence collision with a different process');

    const next = fixture();
    const existing = next.makeWindow();
    existing.get_stable_sequence = live.get_stable_sequence;
    existing.get_pid = live.get_pid;
    next.switcher.resume(inherited(saved), [existing]);
    next.switcher.switchTo(a);
    next.switcher.switchTo(a);
    check(next.switcher.snapshot().missing.length === 2, 'In-flight opens still have recoverable state');
    await flush();
    check(!next.marks.has(existing, a.key) && !next.closes.length && next.opens.length === 1,
        'An earlier session never supplies a live identity, even with matching PID and sequence');
    check(next.marks.has(next.opens[0], b.key), 'Recover all contexts of the new window');
    next.switcher.switchTo(c);
    await flush();
    check(next.opens.length === 2 && next.marks.has(next.opens[1], c.key), 'Recover inactive contexts on demand');
    check(next.switcher.snapshot().missing[0].id === saved.live.get(live.get_stable_sequence()).id,
        'Logical IDs survive closing and reopening');
}
{
    const {backend, switcher, makeWindow} = fixture();
    let refresh, finish;
    backend.watch = (_window, changed) => { refresh = changed; };
    const live = makeWindow(a, b);
    live.workspace = 2;
    refresh();
    await flush();
    backend.capture = () => new Promise(resolve => { finish = resolve; });
    refresh();
    check(switcher.snapshot().live.get(live.get_stable_sequence()).profile.workspace === 2,
        'Keep the last complete snapshot while its replacement is pending');
    live.closed();
    finish(null);
    await flush();
    check(switcher.snapshot().missing[0]?.profile.workspace === 2,
        'Closing during a refresh retains the last complete snapshot');
}
{
    const before = fixture();
    const work = before.makeWindow(a, c);
    work.workspace = 2;
    before.makeWindow(b);
    await flush();
    const saved = before.switcher.snapshot();
    const {switcher, backend, opens, closes, marks, makeWindow} = fixture();
    backend.ready = false;
    const unrelated = makeWindow();
    switcher.resume(inherited(saved), [unrelated]);
    const calendar = new ContextSelection();
    calendar.update([], 65);
    switcher.switchTo(calendar.target);
    await flush();
    check(!opens.length && !closes.length, 'A login in a calendar gap leaves all windows alone');
    calendar.update([{start: 60, end: 70, text: 'Work: write'}], 65);
    switcher.switchTo(calendar.target);
    switcher.backendReady();
    await flush();
    check(!opens.length && switcher.snapshot().target === null, 'Wait for WindowKeep before applying the event');
    backend.ready = true;
    switcher.backendReady();
    switcher.backendReady();
    await flush();
    check(opens.length === 1 && marks.has(opens[0], a.key) && marks.has(opens[0], c.key) &&
        !marks.has(unrelated, a.key) && !closes.length, 'Open only the active tag once after a late backend');
    switcher.switchTo(b);
    await flush();
    check(opens.length === 2 && marks.has(opens[1], b.key), 'Other contexts remain available on demand');
}
{
    const {switcher, makeWindow, closes, opens} = fixture();
    const chosen = new ContextSelection();
    chosen.manual = a;
    const first = makeWindow(a);
    const shared = makeWindow(a, b);
    await flush();
    const listeners = new Map();
    const bus = {
        get_unique_name: () => ':1.23',
        signal_subscribe(_sender, iface, signal, _path, _arg, _flags, callback) {
            const id = signal ?? iface;
            listeners.set(id, callback);
            return id;
        },
        signal_unsubscribe: id => listeners.delete(id),
    };
    const changes = [];
    const stop = watchSessionEnd(ending => {
        changes.push(ending);
        chosen.ending = ending;
        switcher.switchTo(chosen.target, ending);
    }, bus, bus);
    const dialog = signal => listeners.get('org.gnome.SessionManager.EndSessionDialog')(
        null, null, null, null, signal);
    const power = start => listeners.get('PrepareForShutdown')(
        null, null, null, null, null, new GLib.Variant('(b)', [start]));
    dialog('Closed');
    dialog('Canceled');
    check(!changes.length && chosen.current === a, 'Dismissing the logout dialog changes nothing');
    dialog('ConfirmedShutdown');
    power(true);
    check(changes.length === 1 && chosen.target === NO_CONTEXT && !chosen.current,
        'Use temporary No context once on confirmed power-off');
    power(false);
    check(chosen.current === a, 'A cancelled shutdown restores the selection');
    dialog('ConfirmedReboot');
    listeners.get('SessionOver')();
    first.closed();
    shared.closed();
    await flush();
    const saved = switcher.snapshot();
    check(!opens.length && !closes.length && saved.missing.length === 2 &&
        saved.missing.every(r => r.tags.has(a.key)) && saved.missing[1].tags.has(b.key),
        'GNOME closes windows on exit without erasing any mark or racing a Daycat close');
    stop();
    check(!listeners.size, 'Disconnect session watchers on extension disable');
}
print('Window switching tests passed');
