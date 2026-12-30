import {contextKeys, contextLabel, contextTags, currentContext, group} from './contexts.js';
import {time} from './timeline.js';
import {Level} from './usage.js';

function sameTags(a, b) {
    const keys = new Set(contextKeys(a));
    const other = contextKeys(b);
    return keys.size === other.length && other.every(key => keys.has(key));
}

// Group simultaneous starts and ends into one decision. Only inspect actual
// boundaries within the lead time, including the end of an overlapping event.
function nextSwitch(events, minute, selection, lead) {
    const times = new Set();
    for (const {start, end} of events) {
        for (const at of [start, end]) {
            if (minute < at && at <= minute + lead && at < 1440)
                times.add(at);
        }
    }
    const targetAt = at => selection.targetFor(selection.manual, currentContext(events, at, selection.multiple));
    for (const at of [...times].sort((a, b) => a - b)) {
        const before = targetAt(at - 1);
        const next = targetAt(at);
        if (!next || sameTags(before, next))
            continue; // Calendar gaps leave the desktop alone.
        const incoming = new Set(contextKeys(next));
        const outgoing = contextTags(before).filter(tag => !incoming.has(tag.key));
        const event = events.find(e => e.end === at && outgoing.some(tag => tag.eventId === e.id));
        return {at, before, next, outgoing, event};
    }
    return null;
}

function switchActions(change, selection, options, sessions, minute) {
    const {at, before, next, outgoing} = change;
    const {extension, focus, level} = options;
    const actions = [];
    const until = Math.min(1440, at + extension);
    if (before) {
        const timer = focus && sessions.find(s => s.active && s.start < minute + 1 && s.end > at);
        if (timer)
            actions.push({id: 'finish', label: 'Finish Pomodoro', pin: before,
                until: Math.ceil(timer.end), timer: timer.start});
        actions.push({id: 'stay', label: `Stay ${until - at} min`, pin: before, until});
        if (level >= Level.MULTIPLE && outgoing.length &&
            contextKeys(next).some(key => !contextKeys(before).includes(key))) {
            // Only keep the departing tags. The live calendar supplies the
            // rest, including any additional events that start during the hold.
            const pin = group([...outgoing, ...contextTags(selection.manual)], true);
            actions.push({id: 'both', label: `Keep both ${until - at} min`, pin, until});
        }
    }
    actions.push({id: 'switch', label: 'Switch now', pin: next, until: at});
    return actions;
}

export function reminder(events, minute, selection, options, sessions = []) {
    const {level, lead, starts} = options;
    if (level === Level.INDICATOR) {
        const event = events.filter(e => !e.done && e.start <= minute && minute < e.end && e.end <= minute + lead)
            .sort((a, b) => a.end - b.end)[0];
        if (event)
            return {kind: 'end', at: event.end, event, actions: [],
                title: `${event.text} ends at ${time(event.end)}`};
    } else {
        if (!selection?.following || selection.ending || selection.temporary)
            return null;
        const change = nextSwitch(events, minute, selection, lead);
        if (change) {
            const from = contextLabel(change.before);
            const to = contextLabel(change.next);
            const title = from ? `${from} → ${to} at ${time(change.at)}` : `${to} starts at ${time(change.at)}`;
            return {...change, title, kind: 'switch', actions: switchActions(change, selection, options, sessions, minute)};
        }
    }
    const start = starts && events.find(e => e.start === minute && !e.done);
    return start ? {kind: 'start', at: minute, event: start, title: `${start.text} started`, actions: []} : null;
}

// A calendar edit always needs an explicit choice in the agenda. A version
// identifies a writable Daycat event with no recurrence or participants.
export function calendarChoices(event, events, minutes) {
    if (!event?.version || event.end + minutes > 1440)
        return [];
    const end = event.end + minutes;
    const conflicts = events.filter(e => e.id !== event.id && e.start < end && e.end > event.end);
    const extend = {...event, end};
    if (!conflicts.length)
        return [{label: `Extend ${minutes} min`, changes: [extend]}];
    const [next] = conflicts;
    if (conflicts.length !== 1 || next.start !== event.end || !next.version ||
        next.source !== event.source)
        return [];
    const choices = [];
    if (next.end > end)
        choices.push({label: `Borrow ${minutes} min`, changes: [extend, {...next, start: end}]});
    const later = next.end + minutes;
    if (later <= 1440 && !events.some(e => e.id !== next.id && e.start < later && e.end > next.end))
        choices.push({label: 'Extend and postpone', changes: [extend, {...next, start: end, end: later}]});
    return choices;
}
