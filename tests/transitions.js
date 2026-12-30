import {ContextSelection, NO_CONTEXT, contextKeys, contextTags, intervalContext} from '../extension/contexts.js';
import {calendarChoices, reminder} from '../extension/transitions.js';
import {Level} from '../extension/usage.js';

function equal(actual, expected) {
    if (JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const work = {id: 'a', text: 'Work: Write', start: 540, end: 600, source: 'local', version: 'v1'};
const study = {id: 'b', text: 'Study: Read', start: 600, end: 660, source: 'local', version: 'v2'};
const events = [work, study];
const options = {lead: 2, extension: 10, focus: true, level: Level.MULTIPLE};
const actionIds = plan => plan.actions.map(a => a.id);
const tagsAt = (selection, minute, schedule = events) => {
    selection.update(schedule, minute);
    return contextKeys(selection.current);
};

for (const level of Object.values(Level)) {
    const selection = level ? new ContextSelection(level >= Level.MULTIPLE) : null;
    const plan = (minute, extra = {}) => reminder(events, minute, selection, {...options, level, ...extra});
    equal(plan(597), null);
    equal(plan(598).kind, level ? 'switch' : 'end');
    equal(actionIds(plan(599)), level === 0 ? [] :
        level < 3 ? ['stay', 'switch'] : ['stay', 'both', 'switch']);
    equal(plan(600), null);
    equal(plan(600, {starts: true}).kind, 'start');
    if (selection) {
        selection.choose(NO_CONTEXT);
        equal(plan(598), null);
        selection.choose({key: 'work', label: 'Work'});
        equal(plan(598), null);
        equal(plan(600, {starts: true}), null);
    }
}

const selection = new ContextSelection(true);
const plan = (schedule = events, minute = 598, sessions = []) =>
    reminder(schedule, minute, selection, options, sessions);
equal(plan([work]), null);
equal(plan([work, {...study, text: 'Work: Continue'}]), null);
equal(plan([work, {...study, text: 'Untitled'}]), null);
equal(plan([work, {...study, text: 'Study+Music: Practice'}]).title, 'Work → Study + Music at 10:00');
const overlap = [{...work, end: 620}, study];
equal(actionIds(plan(overlap)), ['stay', 'switch']);
equal(plan(overlap, 618).title, 'Study + Work → Study at 10:20');
equal(actionIds(plan(events, 598, [{active: true, start: 598.5, end: 605.5}])),
    ['finish', 'stay', 'both', 'switch']);
equal(actionIds(plan(events, 598, [{active: true, start: 580, end: 600}, {start: 590, end: 640}])),
    ['stay', 'both', 'switch']);

const choice = id => plan().actions.find(action => action.id === id);
selection.temporary = choice('switch');
equal(tagsAt(selection, 598), ['study']);
equal(tagsAt(selection, 600), ['study']);
equal(selection.temporary, null);
selection.temporary = choice('stay');
equal(tagsAt(selection, 609), ['work']);
equal(plan(), null);
equal(tagsAt(selection, 610, [work, {...study, text: 'Music: Practice'}]), ['music']);
equal(selection.manual, null);
const extra = {key: 'mail', label: 'Mail', follow: true};
selection.choose(extra);
selection.temporary = choice('both');
equal(tagsAt(selection, 600), ['work', 'mail', 'study']);
equal(tagsAt(selection, 610), ['mail', 'study']);
equal(selection.manual, extra);
selection.temporary = choice('stay');
const bars = [work, {...work, id: 'later', start: 610, end: 630}].map(event =>
    ({...event, context: intervalContext('today', event, true)}));
selection.alignPin(bars, 609);
equal(contextTags(selection.pin).find(pin => pin.key === 'work').marker, bars[0].context.marker);
selection.choose(bars[0].context, 'pin');
equal(selection.temporary, null);
equal(selection.manual, extra);

const times = (first, ...others) => calendarChoices(first, [first, ...others], 10)
    .map(edit => edit.changes.map(e => [e.start, e.end]));
equal(times(work), [[[540, 610]]]);
equal(times(work, study), [[[540, 610], [610, 660]], [[540, 610], [610, 670]]]);
equal(times(work, study, {...study, id: 'c', start: 663, end: 703}), [[[540, 610], [610, 660]]]);
equal(times(work, {...study, end: 605}), [[[540, 610], [610, 615]]]);
equal(times(work, {...study, start: 605}), []);
equal(times(work, {...study, version: null}), []);
equal(times(work, {...study, source: 'other'}), []);
equal(times({...work, version: null}), []);
equal(times({...work, end: 1431}), []);
print('Daycat notification and calendar choice tests passed');
