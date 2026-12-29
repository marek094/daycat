import Gio from 'gi://Gio';

import {
    contextKeys as keys, contextLabel, ContextClick, ContextSelection, currentContext, intervalContext, NO_CONTEXT,
    WindowMarks, withWindowCounts,
} from '../extension/contexts.js';
import {saveMarkedWindows, windowKeepAvailable} from '../extension/windowkeep.js';

function equal(actual, expected) {
    if (JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const events = [
    {start: 547, end: 590, text: 'Work: Outline'},
    {start: 555, end: 565, text: 'Personal: Call', category: '  Study  Group '},
    {start: 555, end: 570, text: 'Sport: Run'},
    {start: 560, end: 600, text: 'Meeting at 10:30'},
];
const work = {key: 'work', label: 'Work'};
const study = {key: 'study group', label: 'Study Group'};
const sport = {key: 'sport', label: 'Sport'};
equal(currentContext(events, 546), null);
equal(currentContext(events, 547), work);
equal(currentContext(events, 560), study);
equal(currentContext([...events].reverse(), 560), study);
equal(currentContext(events, 565), sport);
equal(currentContext(events, 570), work);
equal(currentContext(events, 590), null);

const selection = new ContextSelection();
selection.update(events, 546);
equal(selection.current, null);
selection.manual = sport;
selection.update(events, 560);
equal(selection.current, sport);
selection.manual = null;
equal(selection.current, study);
selection.update(events, 590);
equal(selection.current, null);

const day = '2026-12-29';
const research = {id: 'first', text: 'HomInd: Deep Research'};
const morning = intervalContext(day, research);
const evening = intervalContext(day, {id: 'second', text: 'Planning', category: 'HOMIND'});
equal(morning.key, 'homind');
equal(evening.key, morning.key);
equal(evening.marker === morning.marker, false);
equal(intervalContext(day, {...research, start: 850, text: 'HomInd: Revised'}), morning);
equal(intervalContext(day, {...research, category: 'Other'}).marker === morning.marker, false);
equal(intervalContext('2026-12-30', research).marker === morning.marker, false);
equal(intervalContext(day, {start: 540, end: 600}), null); // Startup preview
equal(intervalContext(day, {id: 'plain', text: 'Untitled'}), null);
equal(intervalContext(day, {...research, category: 'x'.repeat(4097)}), null);
equal(intervalContext(day, {...research, category: 'broken\0tag'}), null);

// Only a release on the original occurrence can commit a click. A repaint
// replaces the bar object, and the time cat can cover that same interval.
const click = new ContextClick(8);
const hit = (context, x = 100, y = 12) => ({x, y, action: 'pin', bar: {event: {context}}});
const cat = {...hit(morning), resume: true};
equal(click.begin(hit(null)), false);
equal(click.begin({...hit(morning), action: undefined}), false); // Level 1 is hover only.
equal(click.release(hit(morning)), false);
equal(click.begin(hit(morning)), true);
equal(click.release(hit({...morning}, 102, 13)), true);
equal(click.release(hit(morning)), false);
click.begin(hit(morning));
equal(click.release(hit(evening, 101)), false);
click.begin(cat);
equal(click.release(hit(morning)), false);
click.begin(cat);
equal(click.release(cat), true);
for (const target of [null, hit(evening), hit(morning, 109), hit(morning, 100, 21)]) {
    click.begin(hit(morning));
    click.move(target);
    equal(click.release(hit(morning)), false); // Returning cannot rearm a cancelled click.
}
click.begin(cat, 0);
equal(click.release(cat, 1), false);
click.cancel();
equal(click.release(cat, 0), false);
click.begin({...hit(morning), action: 'toggle'});
equal(click.release(hit(morning)), false); // Releasing Ctrl cannot switch exclusively.

selection.choose(morning);
selection.update(events, 560);
equal(selection.current, morning);
selection.choose(evening);
equal(selection.current, evening);
selection.choose(evening);
equal(selection.current, study); // Follow the current event, not the one at click time.
// The time cat resumes the live calendar even when the pinned tag came
// from the overview or the calendar has reached a gap.
selection.choose(work);
selection.update(events, 565);
selection.choose(null);
equal(selection.current, sport);
selection.choose(evening);
selection.update(events, 590);
selection.choose(null);
equal(selection.manual, null);
equal(selection.current, null);
selection.choose(morning);
selection.choose(work);
equal(selection.current, work);
selection.choose(NO_CONTEXT);
equal(selection.target, NO_CONTEXT);

// Labels follow the selected occurrence, including overlapping events and
// repeated tags. The time cat names the destination even while pinned.
const hints = new ContextSelection();
const lesson = {id: 'lesson', text: 'Teaching: Review', start: 840, end: 930};
const call = {id: 'call', text: 'Team: Call', start: 855, end: 870};
const later = {...lesson, id: 'later', start: 990, end: 1020};
const schedule = [lesson, call, later];
const hint = event => hints.intervalLabel(intervalContext(day, event), event);
hints.update(schedule, 847);
equal(hint(lesson), 'Teaching · Active');
equal(hint(later), 'Teaching · 16:30–17:00');
hints.update(schedule, 855);
equal(hint(call), 'Team · Active');
equal(hint(lesson), 'Teaching · 14:00–15:30');
equal(withWindowCounts(hint(lesson), {close: 0, reopen: 0}), hint(lesson));
equal(withWindowCounts(hint(lesson), {close: 1, reopen: 0}), 'Teaching · 14:00–15:30 · Close 1 window');
equal(withWindowCounts(hint(lesson), {close: 0, reopen: 3}), 'Teaching · 14:00–15:30 · Reopen 3 windows');
equal(withWindowCounts(hint(lesson), {close: 2, reopen: 3}), 'Teaching · 14:00–15:30 · Close 2 · Reopen 3');
hints.choose(intervalContext(day, later));
equal(hints.plan(intervalContext(day, later)).manual, null);
equal(hints.plan(intervalContext(day, lesson)).manual, intervalContext(day, lesson));
equal(hint(later), 'Teaching · Pinned');
equal(withWindowCounts(hint(later), {close: 1, reopen: 2}, hints.calendar.label),
    'Teaching · Pinned → Team · Close 1 · Reopen 2');
equal(hint(lesson), 'Teaching · 14:00–15:30');
equal(hint(call), 'Team · 14:15–14:30');
equal(hints.resumeLabel, 'Team · Resume calendar');
equal(withWindowCounts(hints.resumeLabel, {close: 0, reopen: 1}), 'Team · Resume calendar · Reopen 1 window');
hints.update(schedule, 930);
equal(hints.resumeLabel, 'Resume calendar');
hints.choose({key: 'team', label: 'Team'});
equal(hint(call), 'Team · Pinned');
hints.choose(NO_CONTEXT);
equal(hint(call), 'Team · 14:15–14:30');
// No context keeps the resume action through gaps and event changes.
equal(hints.pin, NO_CONTEXT);
equal(keys(hints.pin), []);
equal(hints.resumeLabel, 'Resume calendar');
hints.update(schedule, 855);
equal(hints.resumeLabel, 'Team · Resume calendar');
equal(hints.pin, NO_CONTEXT);
hints.choose(null);
equal(hints.pin, null);
equal(hints.current, hints.calendar);
equal(hints.current.key, 'team');

// Overview pins select one visible occurrence. Switching to another bar of
// the same tag still pins that particular event, even if it is farther away.
const teaching = {key: 'teaching', label: 'Teaching'};
const visible = schedule.map(event => ({...event, context: intervalContext(day, event)}));
const [firstLesson, , lastLesson] = visible;
const pin = new ContextSelection();
for (const [minute, expected] of [
    [810, firstLesson], [855, firstLesson], [951, firstLesson],
    [960, lastLesson], [1000, lastLesson], [1140, lastLesson],
]) {
    pin.choose(teaching);
    pin.alignPin([...visible].reverse(), minute);
    equal(pin.manual, expected.context);
}
pin.alignPin(visible, 850);
equal(pin.manual, lastLesson.context);
equal(pin.intervalLabel(firstLesson.context, lesson), 'Teaching · 14:00–15:30');
equal(pin.intervalLabel(lastLesson.context, later), 'Teaching · Pinned');
pin.choose(lastLesson.context);
equal(pin.manual, null);
pin.alignPin(visible, 850);
equal(pin.manual, null);
pin.choose(lastLesson.context);
pin.alignPin(visible, 850);
equal(pin.manual, lastLesson.context);
pin.alignPin([firstLesson], 850);
equal(pin.manual, firstLesson.context);
pin.choose(teaching);
pin.alignPin([{start: 840, end: 930, context: null}, visible[1]], 850);
equal(pin.manual, teaching);
pin.alignPin(visible, 850);
equal(pin.manual, firstLesson.context);
pin.choose(NO_CONTEXT);
pin.alignPin(visible, 850);
equal(pin.target, NO_CONTEXT);

// Overlaps, repeated tags and compound prefixes all select individual contexts.
const dev = {id: 'dev', text: 'DaycatDev: Test', start: 540, end: 620};
const paper = {...research, start: 500, end: 610};
const review = {id: 'review', text: 'HomInd + DaycatDev + homind: Review', start: 620, end: 645};
const pair = intervalContext(day, review, true);
const devPin = intervalContext(day, dev, true);
const multi = new ContextSelection(true);
equal(keys(intervalContext(day, review)), ['homind + daycatdev + homind']);
equal(keys(pair), ['homind', 'daycatdev']);
equal(pair.marker, pair.others[0].marker);
equal(contextLabel(pair), 'HomInd + DaycatDev');
equal(keys(intervalContext(day, {...review, text: 'C++: Meeting'}, true)), ['c++']);
equal(keys(intervalContext(day, {...review, category: 'A+B'}, true)), ['a+b']);
equal(keys(currentContext(events, 560, true)), ['study group', 'sport', 'work']);
const busy = [paper, dev, review, {...paper, id: 'early', start: 470, end: 590}];
multi.update(busy, 540);
equal(keys(multi.current), ['daycatdev', 'homind']);
equal(multi.intervalLabel(morning, paper), 'HomInd · Active');
equal(multi.intervalLabel(devPin, dev), 'DaycatDev · Active');
equal(multi.resumeLabel, 'DaycatDev + HomInd · Resume calendar');
equal(keys(multi.plan(devPin, 'check').manual), ['homind']);
const addition = multi.plan(devPin, 'toggle');
equal(addition.label, 'DaycatDev · Add');
equal(keys(multi.targetFor(addition.manual)), ['daycatdev', 'homind']);
equal(multi.manual, null); // Previewing a toggle keeps the calendar in control.
multi.choose(morning);
multi.choose(devPin, 'toggle');
equal(keys(multi.current), ['daycatdev', 'homind']);
multi.update(busy, 610);
equal(keys(multi.calendar), ['daycatdev']);
equal(keys(multi.current), ['daycatdev', 'homind']);
equal(new ContextSelection(false, multi.manual).manual, devPin);
equal(multi.plan(devPin).manual, devPin); // Ordinary interval click is exclusive.
multi.choose(devPin, 'unpin');
equal(multi.manual, morning);
multi.choose(morning, 'unpin');
equal(multi.manual, null);
equal(keys(multi.current), ['daycatdev']);
multi.update(busy, 620);
equal(keys(multi.current), ['homind', 'daycatdev']);
multi.choose(pair);
equal(multi.manual, pair);
multi.choose(pair);
equal(multi.manual, null);
multi.choose(pair, 'toggle');
equal(multi.manual.follow, true);
multi.choose(pair, 'toggle');
equal(multi.manual, null);
multi.choose({key: 'homind', label: 'HomInd'}, 'check');
equal(keys(multi.current), ['daycatdev']);
multi.choose({key: 'daycatdev', label: 'DaycatDev'}, 'check');
equal(multi.manual, NO_CONTEXT);
equal(multi.pin, NO_CONTEXT);
multi.choose({key: 'daycatdev', label: 'DaycatDev'}, 'toggle');
multi.choose({key: 'homind', label: 'HomInd'}, 'toggle');
multi.alignPin([{...review, context: pair}], 622);
equal(multi.manual, pair);
multi.choose(null);
multi.update(busy, 645);
equal(multi.target, null);

// Checking just one tag from a two-tag event never pins the whole interval.
const partial = new ContextSelection(true);
partial.choose({key: 'homind', label: 'HomInd'}, 'check');
partial.alignPin([{...review, context: pair}], 622);
equal(partial.intervalLabel(pair, review), 'HomInd + DaycatDev · 10:20–10:45');
equal(partial.plan(pair, 'unpin'), {manual: null, label: 'HomInd · Remove'});
equal(keys(partial.manual), ['homind']);
partial.choose(pair, 'unpin');
equal(partial.manual, null);

// Ctrl-click extends the live schedule without freezing its current events.
const extra = new ContextSelection(true);
extra.update(busy, 510);
extra.choose(devPin, 'toggle');
equal(extra.manual, {...devPin, follow: true});
equal(extra.following, true);
equal(keys(extra.current), ['daycatdev', 'homind']);
equal(extra.intervalLabel(morning, paper), 'HomInd · Active');
equal(extra.resumeLabel, 'HomInd · Calendar only');
extra.choose(study, 'check');
equal(keys(extra.current), ['study group', 'daycatdev', 'homind']);
equal(keys(extra.manual), ['study group', 'daycatdev']);
extra.update(busy, 540);
equal(keys(extra.current), ['study group', 'daycatdev', 'homind']);
extra.update(busy, 610);
equal(keys(extra.current), ['study group', 'daycatdev']);
extra.choose(devPin, 'unpin');
equal(keys(extra.manual), ['study group']);
equal(keys(extra.current), ['study group', 'daycatdev']); // Calendar still supplies DaycatDev.
extra.update(busy, 645);
equal(keys(extra.current), ['study group']);
equal(new ContextSelection(false, extra.manual).manual, null);
extra.choose(study, 'check');
equal(extra.manual, null);
extra.choose(study, 'toggle');
extra.alignPin([{start: 610, end: 620, context: {...study, marker: 'm'}}], 645);
equal(extra.manual.follow, true);
extra.choose({...study, marker: 'm'}, 'unpin');
equal(extra.manual, null);
extra.update(busy, 510);
extra.choose(devPin, 'toggle');
extra.choose(morning); // A regular interval click replaces additions.
equal(extra.following, false);
equal(extra.manual, morning);

function document(sequence) {
    return {
        title: 'Paper.pdf',
        get_stable_sequence: () => sequence,
        connectObject(signal, onClose) {
            equal(signal, 'unmanaged');
            this.close = onClose;
        },
    };
}
const first = document(1);
const second = document(2);
const marks = new WindowMarks();
marks.toggle(first, work);
marks.toggle(first, study);
equal(marks.has(first, work.key), true);
equal(marks.has(first, study.key), true);
equal(marks.has(second, work.key), false);
const recent = [{text: 'Sport: Yoga'}, {category: 'sport'}, {text: 'WORK: Paper'},
    {text: 'https://example.com'}, {text: 'Meet at 10:30'}];
equal(marks.choices(first, work, recent), [work, study, sport]);
equal(marks.choices(second, null, recent), [sport, {key: 'work', label: 'WORK'}]);
marks.toggle(second, work);
equal(marks.choices(null, sport, recent), [sport, work, study]);
equal([...marks.members(work)].map(w => w.get_stable_sequence()), [1, 2]);
marks.toggle(first, work);
equal(marks.has(first, work.key), false);
equal(marks.has(first, study.key), true);
equal(marks.choices(first, null, []), [study]);

const saved = [];
const cancel = new Gio.Cancellable();
const keep = {
    dir: Gio.File.new_for_uri(import.meta.url).get_parent().get_child('windowkeep'),
    stateObj: {
        _store: {cancellable: new Gio.Cancellable()},
        _commitSave: draft => saved.push(draft),
    },
};
equal(windowKeepAvailable(null), false);
equal(windowKeepAvailable({stateObj: {}}), false);
equal(windowKeepAvailable(keep), true);
await saveMarkedWindows(keep, marks, work, cancel);
equal(saved, [{name: 'Work', windows: [{stableSequence: 2}]}]);

async function mustReject(tag, message) {
    try {
        await saveMarkedWindows(keep, marks, tag, cancel);
    } catch (error) {
        if (error.message.includes(message))
            return;
        throw error;
    }
    throw new Error('Unexpected WindowKeep save');
}
await mustReject(null, 'Mark a window');
await mustReject(sport, 'Mark a window');
second.extraWindow = first;
await mustReject(work, 'differ');
delete second.extraWindow;
const pending = mustReject(work, 'differ');
marks.toggle(second, work);
await pending;
cancel.cancel();
await mustReject(study, 'cancelled');
equal(saved.length, 1);
const both = {...study, others: [work]};
marks.toggle(second, work);
marks.toggle(first, work);
equal(marks.members(both).size, 2);
equal(marks.choices(null, null, [review], true).slice(-2).map(tag => tag.key), ['homind', 'daycatdev']);
await saveMarkedWindows(keep, marks, both, new Gio.Cancellable());
equal(saved[1], {name: 'Study Group + Work', windows: [{stableSequence: 1}, {stableSequence: 2}]});
first.close();
equal(marks.choices(first, null, []), []);
equal(marks.members(study).size, 0);
print('Window context tests passed');
