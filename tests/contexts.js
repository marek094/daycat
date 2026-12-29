import Gio from 'gi://Gio';

import {
    ContextClick, ContextSelection, currentContext, intervalContext, NO_CONTEXT, WindowMarks, withWindowCounts,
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

// Only a release on the original occurrence can commit a click. A repaint
// replaces the bar object, and the time cat can cover that same interval.
const click = new ContextClick(8);
const hit = (context, x = 100, y = 12) => ({x, y, bar: {event: {context}}});
const cat = {...hit(morning), resume: true};
equal(click.begin(hit(null)), false);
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
equal(hints.pinFor(intervalContext(day, later)), null);
equal(hints.pinFor(intervalContext(day, lesson)), intervalContext(day, lesson));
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
equal([...marks.members(work.key)].map(w => w.get_stable_sequence()), [1, 2]);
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
first.close();
equal(marks.choices(first, null, []), []);
equal(marks.members(study.key).size, 0);
print('Window context tests passed');
