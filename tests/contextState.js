import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {decodeSession, encodeSession} from '../extension/contextState.js';
import {ContextStore, shellSession} from '../extension/contextStore.js';
import {intervalContext, NO_CONTEXT} from '../extension/contexts.js';
import {decodeApplication, encodeApplication} from '../extension/windowProtocols.js';

function check(value, message) {
    if (!value)
        throw new Error(message);
}

function rejects(operation, message) {
    try {
        operation();
    } catch {
        return;
    }
    throw new Error(message);
}

const session = shellSession({get_guid: () => 'abcdef', get_unique_name: () => ':1.23'});
const other = 'abcdef-1.42';
// Keep this independent of today's encoder. Older releases cannot rewrite
// their files when we change the format.
const fixture = Gio.File.new_for_uri(import.meta.url).get_parent().resolve_relative_path('fixtures/context-v1.json');
const original = decodeSession(session, new TextDecoder().decode(fixture.load_contents(null)[1]));
check(original.windows.live.get(12).tags.size === 2 && original.manual.key === 'work', 'Version 1 live marks');
const parked = original.windows.missing[0].profile;
check(parked.content.urls[1] === 'file:///tmp/notes.pdf' && parked.windows[0].workspace === 1,
    'Version 1 Brave contents and layout');
const folder = 'file:///home/test/Research';
const brave = {kind: 'brave', profile: 'Default', id: 33, session: 'Session_321',
    urls: ['https://example.org/doc', 'file:///home/test/paper.pdf']};
const cases = [
    ['brave-browser.desktop', brave],
    ['org.gnome.Nautilus.desktop', {kind: 'files', uri: folder, tabs: [folder]}],
    ['org.gnome.Papers.desktop', {kind: 'viewer', uri: folder + '/example.pdf'}],
    ['org.gnome.Evince.desktop', {kind: 'viewer', uri: folder + '/draft.pdf'}],
    ['com.github.xournalpp.xournalpp.desktop', {kind: 'notes', uri: folder + '/notes.xopp'}],
    ['code.desktop', {kind: 'code', uri: folder}],
    ['org.gnome.Ptyxis.desktop', {kind: 'terminal', uri: folder, tabs: [folder]}],
    ['gnome-terminal.desktop', {kind: 'terminal', uri: folder}],
    ['org.example.Generic.desktop', null],
    ['google-chrome.desktop', {...brave, kind: 'chrome'}],
    ['firefox_firefox.desktop', {kind: 'firefox', profile: 'default-release', urls: brave.urls}],
];
for (const [appId, state] of cases) {
    const encoded = encodeApplication(appId, state);
    check(encoded.version === 1 && decodeApplication(appId, encoded) === state, appId);
    rejects(() => decodeApplication(appId, {...encoded, version: 2}), 'Reject newer protocol for ' + appId);
    rejects(() => decodeApplication('other.desktop', encoded), 'Do not change launcher');
}
for (const url of ['--private', 'file://host/a', 'https://secret@example.org', 'javascript:alert(1)'])
    rejects(() => encodeApplication(cases[0][0], {...brave, urls: [url]}), 'Invalid Brave URL');
rejects(() => encodeApplication(cases[0][0], {...brave, profile: '../../other'}), 'Profile traversal');
rejects(() => encodeApplication('code.desktop', {...brave}), 'Mismatched kind');
rejects(() => encodeApplication('org.gnome.Papers.desktop', {kind: 'viewer', uri: folder}), 'Invalid PDF');

function record([appId, content]) {
    const profile = {schemaVersion: 1, provider: 'shell-heuristic-v1', content,
        windows: [{appId, command: null, title: 'Private title'}]};
    return {id: GLib.uuid_string_random(), tags: new Map([['work', 'Work'], ['study', 'Study']]), profile};
}

const manual = intervalContext('2026-12-29', {id: 'private-uid', text: 'Work: Secret meeting'});
const snapshot = {
    manual,
    windows: {
        live: new Map([[19, {...record(cases[0]), pid: 44}], [20, {...record(cases[1]), pid: 45, profile: null}]]),
        missing: cases.slice(1).map(record), target: 'work',
    },
};
const split = {
    version: 1, rect: {x: 0.6, y: 0, width: 0.4, height: 1},
    untiled: {x: 0.1, y: 0.2, width: 0.5, height: 0.5},
    partners: [snapshot.windows.live.get(19).id],
};
snapshot.windows.missing[0].profile.windows[0].tiling = split;
const raw = encodeSession(session, snapshot);
check(!raw.includes('Private title'), 'Omit titles');
const decoded = decodeSession(session, raw);
check(decoded.manual.marker === manual.marker && !raw.includes('private-uid') && !raw.includes('Secret meeting'),
    'Save the clicked occurrence without its title or calendar ID');
check(!('otherTargets' in JSON.parse(raw)) && !decoded.manual.others && !('follow' in decoded.manual),
    'Single pins keep the original version 1 shape');
const study = intervalContext('2026-12-29', {id: 'study-uid', text: 'Study: Private lesson'});
const shared = {
    manual: {...manual, eventId: 'private-uid', others: [{...study, eventId: 'study-uid', text: 'Private lesson'}]},
    windows: {...snapshot.windows, otherTargets: ['study']},
};
const sharedText = encodeSession(session, shared);
const sharedData = JSON.parse(sharedText);
check(sharedData.version === 1 && sharedData.target === 'work' && sharedData.manual.key === 'work' &&
    !sharedText.includes('private-uid') && !sharedText.includes('study-uid') && !sharedText.includes('Private lesson'),
    'Keep v1 primary fields and strip calendar details from all pins');
const sharedRead = decodeSession(session, sharedText);
check(sharedRead.manual.others.length === 1 && sharedRead.manual.others[0].marker === study.marker &&
    sharedRead.windows.otherTargets.join() === 'study',
    'Extra pins and applied targets round-trip with separate calendar intervals');
const combined = {
    manual: {...manual, others: [{...study, marker: manual.marker}, {key: 'teaching', label: 'Teaching'}]},
    windows: {...snapshot.windows, otherTargets: ['study', 'teaching']},
};
const calendar = decodeSession(session, encodeSession(session, {...combined, manual: null}));
check(calendar.manual === null && calendar.windows.otherTargets.join() === 'study,teaching',
    'Reloading a combined calendar event does not pin it');
const withCalendar = {
    manual: {...shared.manual, follow: true, others: [{...shared.manual.others[0], follow: true}]},
    windows: combined.windows,
};
const mixedText = encodeSession(session, withCalendar);
const mixed = decodeSession(session, mixedText);
check(mixed.manual.follow === true && !('follow' in mixed.manual.others[0]) &&
    mixed.manual.others.length === 1 && mixed.manual.others[0].key === 'study' &&
    mixed.windows.otherTargets.join() === 'study,teaching' && !mixedText.includes('private-uid') &&
    !mixedText.includes('study-uid') && !mixedText.includes('Private lesson'),
    'Keep calendar following on the selection without pinning the currently scheduled tag');
for (const follow of [false, 'true', 1]) {
    const choice = decodeSession(session, encodeSession(session, {...snapshot, manual: {...manual, follow}}));
    check(!('follow' in choice.manual), 'Only an explicit true enables calendar following alongside pins');
}
sharedData.manual.others = [null, manual, {key: 'study', label: 'Wrong'}, NO_CONTEXT,
    {...study, marker: 'broken'}, study];
sharedData.otherTargets = ['work', null, '', 'study', 'study', 'Bad', 'a\0b', {}];
const repaired = decodeSession(session, JSON.stringify(sharedData));
check(repaired.manual.others.length === 1 && repaired.manual.others[0].key === 'study' &&
    !repaired.manual.others[0].marker && repaired.windows.otherTargets.join() === 'study' &&
    repaired.windows.live.get(19).tags.size === 2 && !repaired.deferred.length,
    'Ignore duplicate and damaged extras without losing window marks');
for (const target of [null, '']) {
    const choice = target === null ? null : NO_CONTEXT;
    const saved = encodeSession(session, {manual: choice, windows: {...combined.windows, target}});
    check(!('otherTargets' in JSON.parse(saved)), 'Gaps and No context clear previous targets');
}
const invalidMarker = JSON.parse(raw);
invalidMarker.manual.marker = 'invalid';
check(!decodeSession(session, JSON.stringify(invalidMarker)).manual.marker,
    'A damaged marker cannot prevent recovery of a pinned tag');
check(JSON.stringify(decoded.windows.missing[0].profile.windows[0].tiling) === JSON.stringify(split),
    'Tiling and the logical ID of its partner survive persistence');
for (const bad of [{version: 2}, {rect: {...split.rect, width: 4}}, {partners: [55]}]) {
    const invalid = JSON.parse(raw);
    Object.assign(invalid.records[2].layout.windows[0].tiling, bad);
    const read = decodeSession(session, JSON.stringify(invalid));
    check(read.protectedSource && read.deferred.length === 1 &&
        JSON.stringify(read.deferred[0]) === JSON.stringify(invalid.records[2]),
        'Preserve an unsupported tile without launching it');
}
check(decoded.windows.live.get(19).profile.content.urls.length === 2, 'Live Brave state');
check(decoded.windows.live.get(20).tags.has('work'), 'Marks independent of layout availability');
check(decoded.windows.missing.length === cases.length - 1 && !decoded.deferred.length, 'All apps decoded');
for (const choice of [NO_CONTEXT, null]) {
    const result = decodeSession(session, encodeSession(session, {...snapshot, manual: choice}));
    check(result.manual === choice, 'No context and Follow calendar stay distinct');
}
rejects(() => decodeSession(other, raw), 'No cross-session binding');
rejects(() => decodeSession(session, '{"version":2}'), 'Future envelope');

const newer = JSON.parse(raw);
newer.records[0].application.version++;
newer.records[0].application.data.future = ['new field'];
newer.records[2].layout.windows[0].command = ['untrusted'];
newer.records[3].layout.schemaVersion++;
const partial = decodeSession(session, JSON.stringify(newer));
check(partial.deferred.length === 3 && partial.windows.missing.length === cases.length - 3,
    'Isolate bad records');
const again = JSON.parse(encodeSession(session, partial));
check(JSON.stringify(again.deferred) === JSON.stringify(partial.deferred),
    'Keep unreadable records unchanged across a subsequent save');

const tmp = GLib.dir_make_tmp('daycat-state-XXXXXX');
const root = Gio.File.new_for_path(tmp);
const dir = root.resolve_relative_path('daycat/contexts/v1/' + session);
const report = [];
const store = id => new ContextStore(message => report.push(message), id, tmp);
function remove(file) {
    if (file.query_file_type(Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null) === Gio.FileType.DIRECTORY) {
        const children = file.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
        for (let child = children.next_file(null); child; child = children.next_file(null))
            remove(file.get_child(child.get_name()));
        children.close(null);
    }
    file.delete(null);
}
function permissions(file) {
    return file.query_info('unix::mode', Gio.FileQueryInfoFlags.NONE, null).get_attribute_uint32('unix::mode') & 0o777;
}
try {
    const first = store(session);
    check(!await first.startup(), 'First start');
    first.schedule(() => snapshot);
    check(first.flush() && first.flush(), 'A completed save stays durable while paused');
    const file = n => dir.get_child(String(n).padStart(16, '0') + '.json');
    check(permissions(dir) === 0o700 && permissions(file(1)) === 0o600, 'Private folder and checkpoint');
    const next = store(session);
    check((await next.startup()).manual.key === 'work', 'Read after immediate disable');
    const login = await store(other).startup();
    check(login.inherited && login.manual.key === 'work' && login.manual.label === 'Work' &&
        login.manual.marker === manual.marker &&
        login.windows.target === null && !login.windows.live.size,
        'Restore the chosen tag on a new login without stale live window identities');
    check(login.windows.missing.length === snapshot.windows.missing.length + 1 &&
        login.windows.missing[0].id === snapshot.windows.live.get(19).id &&
        login.windows.missing[0].tags.has('study') && login.windows.missing[0].profile.content.urls.length === 2 &&
        JSON.stringify(login.windows.missing[1].profile.windows[0].tiling) === JSON.stringify(split),
        'Keep live and parked layouts, tabs, shared marks and tiling, skipping marks without launchers');
    next.schedule(() => ({...snapshot, manual: NO_CONTEXT}));
    next.flush();
    check((await store(session).load()).manual === NO_CONTEXT, 'New choice wins');
    GLib.file_set_contents(file(2).get_path(), 'damaged');
    const repair = store(session);
    check((await repair.load()).manual.key === 'work' && report.length === 1, 'Fall back to backup');
    repair.schedule(() => partial);
    repair.flush();
    check((await store(session).load()).deferred.length === 3, 'Forward-compatible resave');
    check(new TextDecoder().decode(file(2).load_contents(null)[1]) === 'damaged', 'Keep original damaged data');
    const fresh = store(other);
    check(!await fresh.load(), 'Reading a new session directory alone never binds old windows');
    const history = await fresh.history();
    check(history.length === 1 && history[0].name === session && history[0].date, 'Explicit recovery list');
    check((await fresh.previous(session)).manual.key === 'work', 'Read earlier login on request');
    const inherited = await fresh.startup();
    check(inherited.windows.missing.length === partial.windows.missing.length &&
        !inherited.windows.live.size, 'Skip incompatible records at login and preserve the original');

    // Keep an unreadable original even after more than two later commits.
    const future = JSON.stringify(newer);
    GLib.file_set_contents(file(4).get_path(), future);
    const olderReader = store(session);
    const recovered = await olderReader.load();
    for (let i = 0; i < 5; i++) {
        olderReader.schedule(() => recovered);
        olderReader.flush();
    }
    check(new TextDecoder().decode(file(4).load_contents(null)[1]) === future,
        'Incompatible original kept byte-for-byte');
    check(!file(7).query_exists(null) && file(8).query_exists(null) && file(9).query_exists(null),
        'Rotate our own writes while preserving unreadable records');
    const fromBackup = await store(session).load();
    check(fromBackup.deferred.length === 3 && fromBackup.windows.missing.length === partial.windows.missing.length,
        'Supported records remain usable after repeated saves');
    const failing = store(session);
    await failing.load();
    file(10).make_directory(null); // Block the next write, even when tests run as root.
    const notices = report.length;
    failing.schedule(() => ({...snapshot, manual: null}));
    check(!failing.flush() && !failing.flush(), 'Pausing after a failed write needs an in-memory copy');
    check(report.length === notices + 1 && (await store(session).load()).manual.key === 'work',
        'A failed write reports the problem and never deletes the last good copy');
    failing.schedule(() => fromBackup);
    check(failing.flush(), 'A later successful save clears the failure');

    // Keep an asynchronous write in flight when the loader disables Daycat.
    fresh.schedule(() => snapshot);
    const wait = ms => new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    }));
    await wait(600);
    check((await store(other).load()).manual.key === 'work', 'Background checkpoint');
    fresh.schedule(() => ({...snapshot, manual: null}));
    GLib.Source.remove(fresh._timer);
    fresh._timer = 0;
    const pending = fresh._write();
    fresh.schedule(() => ({...snapshot, manual: NO_CONTEXT}));
    fresh.flush();
    await pending;
    check((await store(other).load()).manual === NO_CONTEXT, 'Late write never replaces final flush');

    const third = store('f00d-1.10');
    const waiting = await third.startup();
    check(waiting.inherited && waiting.manual === NO_CONTEXT && waiting.windows.target === null &&
        waiting.windows.missing.length > 0, 'An explicit No context keeps windows parked on login');
    const empty = {manual: null, windows: {target: null, live: new Map(), missing: []}};
    third.schedule(() => empty);
    third.flush();
    const cleared = await store('f00d-1.10').startup();
    check(cleared && !cleared.inherited && !cleared.windows.missing.length,
        'Remember removing the last window even before the first delayed save');
    check(!await store('fade-1.11').startup(),
        'Never resurrect marks from an older nonempty session');

    // GNOME exit temporarily switches the applied target to No context in
    // every mode. The choice is independent of both that target and the marks.
    const loginAfterExit = async (choice, windows) => {
        third.schedule(() => ({manual: choice, windows: {...windows, target: ''}}));
        third.flush();
        return store('fade-1.11').startup();
    };
    const follow = await loginAfterExit(null, snapshot.windows);
    check(follow.manual === null && follow.windows.target === null && follow.windows.missing.length,
        'Follow calendar resolves the active event afresh after shutdown');
    third.schedule(() => combined);
    third.flush();
    const reloaded = await store('f00d-1.10').startup();
    check(reloaded.manual.others[0].marker === manual.marker && reloaded.manual.others[1].key === 'teaching' &&
        reloaded.windows.target === 'work' && reloaded.windows.otherTargets.join() === 'study,teaching',
        'Same-login reload keeps pins sharing one calendar marker and the complete applied target');
    const newLogin = await store('fade-1.11').startup();
    check(newLogin.manual.key === 'work' && newLogin.manual.others[0].key === 'study' &&
        newLogin.manual.others[1].key === 'teaching' &&
        newLogin.windows.target === null && !newLogin.windows.otherTargets && newLogin.windows.missing.length,
        'A new login keeps combined pins but recalculates all applied targets');
    const mixedLogin = await loginAfterExit(withCalendar.manual, withCalendar.windows);
    check(mixedLogin.manual.follow && mixedLogin.manual.others.length === 1 &&
        mixedLogin.manual.others[0].key === 'study' && mixedLogin.windows.target === null &&
        !mixedLogin.windows.otherTargets,
        'Returning after shutdown keeps explicit pins and follows the new calendar');
    const pinned = await loginAfterExit(manual, empty.windows);
    check(pinned.manual.key === 'work' && !pinned.windows.missing.length,
        'Keep a pinned tag even without any recoverable windows');
    const none = await loginAfterExit(NO_CONTEXT, empty.windows);
    check(none.manual === NO_CONTEXT && !none.windows.missing.length,
        'Keep an explicit No context with no windows');
    const fourth = store('fade-1.11');
    await fourth.startup();
    fourth.schedule(() => empty);
    fourth.flush();
    check((await store('fade-1.11').load()).manual === null,
        'Switching back to Follow calendar persists even before the first delayed save');
} finally {
    remove(root);
}
print('Daycat context persistence tests passed');
