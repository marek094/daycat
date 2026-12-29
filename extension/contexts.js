import GLib from 'gi://GLib';

import {eventTagLabel} from './colors.js';
import {time} from './timeline.js';

// The first tag remains the quick-add target. Flatten groups before combining
// them so an old primary never carries a nested or stale selection.
export function contextTags(target) {
    if (!target?.key)
        return [];
    if (!target.others && !target.follow)
        return [target];
    const {others = [], follow, ...primary} = target;
    return [primary, ...others];
}

export function contextKeys(target) {
    return contextTags(target).map(tag => tag.key);
}

// Only offer calendar tags that can be saved in a window checkpoint.
export function validTag(key, label) {
    return typeof label === 'string' && label.trim() && label.length <= 4096 &&
        !label.includes('\0') && key === label.toLowerCase();
}

export function group(tags, follow = false) {
    const [primary, ...others] = tags;
    if (!primary)
        return null;
    const choice = others.length ? {...primary, others} : primary;
    return follow ? {...choice, follow: true} : choice;
}

export function contextLabel(target) {
    return target?.others ? contextTags(target).map(tag => tag.label).join(' + ') : target?.label;
}

function eventTags(event, multiple) {
    const label = eventTagLabel(event);
    if (!label)
        return [];
    // Only split title prefixes. A category or a name like C++ stays literal.
    const parts = multiple && !event.category?.trim() ? label.split(/\s*\+\s*/u) : [label];
    const tags = new Map();
    for (const name of parts.every(Boolean) ? parts : [label]) {
        const key = name.toLowerCase();
        if (!validTag(key, name))
            return [];
        if (!tags.has(key))
            tags.set(key, {key, label: name});
    }
    return [...tags.values()];
}

// Window membership uses the tag alone. The extra marker only locates the
// pinned bar, even when today's calendar repeats the same tag. Keep the
// calendar UID and title out of the window checkpoint.
export function intervalContext(day, event, multiple = false) {
    const tags = eventTags(event, multiple);
    if (!event.id || !tags.length)
        return null;
    const key = tags.length === 1 ? tags[0].key : tags.map(tag => tag.key);
    const marker = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256,
        JSON.stringify([day, event.id, key]), -1);
    return group(tags.map(tag => ({...tag, marker})));
}

// Bars are rebuilt on repaint. Match the occurrence, even when two adjacent
// intervals share a tag. The time cat takes priority over the bar below it.
function clickTarget(hit) {
    const marker = hit?.bar?.event.context?.marker;
    return hit?.resume ? 'resume' : marker && hit.action && `${hit.action}:${marker}`;
}

export class ContextClick {
    constructor(dragThreshold) {
        this._dragThreshold = dragThreshold;
    }

    begin(hit, sequence = null) {
        const target = clickTarget(hit);
        this._press = target ? {target, x: hit.x, y: hit.y, sequence} : null;
        return !!this._press;
    }

    cancel() {
        this._press = null;
    }

    move(hit, sequence = null) {
        const press = this._press;
        if (!press || press.sequence !== sequence)
            return;
        if (clickTarget(hit) !== press.target ||
            Math.abs(hit.x - press.x) > this._dragThreshold ||
            Math.abs(hit.y - press.y) > this._dragThreshold)
            this.cancel();
    }

    release(hit, sequence = null) {
        this.move(hit, sequence);
        if (!this._press || this._press.sequence !== sequence)
            return false;
        this.cancel();
        return true;
    }
}

// Contexts follow the actual event times, including minutes between ruler stops.
// Prefer the most recent start, then the shorter event for simultaneous starts.
export function currentContext(events, minute, multiple = false) {
    const active = events.filter(event => minute >= event.start && minute < event.end)
        .sort((a, b) => b.start - a.start || a.end - b.end);
    const tags = new Map();
    for (const event of active) {
        for (const tag of eventTags(event, multiple)) {
            if (!tags.has(tag.key))
                tags.set(tag.key, {...tag, eventId: event.id});
        }
        if (!multiple && tags.size)
            break;
    }
    return group(tags.values());
}

// Both a gap and an explicit "No context" have a plain overview. Only the
// latter is a request to put away all marked windows.
export const NO_CONTEXT = Object.freeze({key: '', label: 'No context'});

export function withWindowCounts(label, {close, reopen}, destination = null) {
    if (!close && !reopen)
        return label;
    if (destination)
        label += ` → ${destination}`;
    if (close && reopen)
        return `${label} · Close ${close} · Reopen ${reopen}`;
    const count = close || reopen;
    return `${label} · ${close ? 'Close' : 'Reopen'} ${count} ${count === 1 ? 'window' : 'windows'}`;
}

// manual stores the user's choice across restarts. null follows the calendar,
// NO_CONTEXT opts out, and a tag group pins just those tags unless follow is
// set. Only target combines pins with today's schedule for window switching.
export class ContextSelection {
    calendar = null;
    manual = null;
    // A timed choice overlays the user's saved selection. Only manual is
    // checkpointed, so a temporary delay can never become a permanent pin.
    temporary = null;
    ending = false;

    constructor(multiple = false, manual = null) {
        this.multiple = multiple;
        this.restore(manual);
    }

    restore(manual) {
        this.temporary = null;
        if (!this.multiple && manual?.follow)
            manual = null;
        this.manual = !this.multiple && manual?.others ? contextTags(manual)[0] : manual;
    }

    get following() {
        const choice = this.temporary?.pin ?? this.manual;
        return !choice || !!choice.follow;
    }

    get pin() {
        // No context pauses the calendar too. Its empty tag list leaves the
        // time cat available for resuming without placing a ghost.
        return this.ending ? null : this.temporary?.pin ?? this.manual;
    }

    get current() {
        const target = this.target;
        return target === NO_CONTEXT ? null : target;
    }

    get target() {
        return this.ending ? NO_CONTEXT : this.targetFor(this.pin);
    }

    // Keep only explicit pins in the checkpoint. Recompute the calendar part
    // on every change so an event can end while the kitties stay in place.
    targetFor(manual, calendar = this.calendar) {
        if (!manual?.follow)
            return manual ?? calendar;
        const pins = contextTags(manual);
        const pinned = new Set(pins.map(tag => tag.key));
        return group([...pins, ...contextTags(calendar).filter(tag => !pinned.has(tag.key))]);
    }

    // Both the hover preview and the click use this plan. Only choose commits it.
    plan(tag, action) {
        const pins = contextTags(this.manual);
        const following = !this.manual || !!this.manual.follow;
        if (this.temporary && (!tag || (tag.marker && action !== 'toggle' &&
            contextTags(this.pin).some(pin => pin.marker === tag.marker) &&
            !pins.some(pin => pin.marker === tag.marker))))
            return {manual: this.manual, label: 'End temporary change'};
        if (this.multiple && action === 'check')
            return {manual: this._checkTag(tag, pins, following)};
        if (this.multiple && action === 'unpin') {
            // A ghost on a compound event can represent just one of its tags.
            const removed = pins.filter(pin => pin.marker === tag.marker);
            const manual = group(pins.filter(pin => pin.marker !== tag.marker), following);
            return {manual, label: `${contextLabel(group(removed))} · Remove`};
        }
        if (this.multiple && action === 'toggle') {
            const clicked = contextTags(tag);
            const keys = new Set(clicked.map(item => item.key));
            const keep = pins.filter(pin => !keys.has(pin.key));
            const remove = pins.length - keep.length === clicked.length;
            const manual = group(remove ? keep : [...clicked, ...keep], following);
            return {manual, label: `${contextLabel(tag)} · ${remove ? 'Remove' : 'Add'}`};
        }
        // A normal click selects only this event. Clicking it again resumes.
        const repeat = !following && tag?.marker && contextTags(tag).length === pins.length &&
            pins.every(pin => pin.marker === tag.marker);
        return {manual: repeat ? null : tag};
    }

    _checkTag(tag, pins, following) {
        if (!contextKeys(this.current).includes(tag.key))
            return group([tag, ...pins], following);
        return this._without([tag.key], following);
    }

    _without(keys, following = this.following) {
        // Removing an extra pin leaves the calendar running. Unchecking a
        // scheduled tag explicitly picks the rest, even if the set is empty.
        const keep = item => !keys.includes(item.key);
        if (following && contextTags(this.calendar).every(keep))
            return group(contextTags(this.manual).filter(keep), true);
        return group(contextTags(this.current).filter(keep).map(({eventId, ...pin}) => pin)) ?? NO_CONTEXT;
    }

    close(keys) {
        // A calendar gap leaves windows alone. Closing the last context
        // explicitly puts its windows away, even if it was an extra pin.
        const manual = this._without(keys);
        this.temporary = null;
        this.manual = this.targetFor(manual) ? manual : NO_CONTEXT;
    }

    choose(tag, action) {
        this.manual = this.plan(tag, action).manual;
        this.temporary = null;
    }

    // A menu choice has a tag but no occurrence. Once attached,
    // keep the same bar through clock ticks, calendar edits and restarts.
    alignPin(intervals, minute) {
        const pins = contextTags(this.pin);
        const aligned = pins.map(pin => this._nearest(pin, intervals, minute));
        if (aligned.every((pin, index) => pin === pins[index]))
            return false;
        if (this.temporary) {
            this.temporary.pin = group(aligned, this.following);
            return false;
        }
        this.manual = group(aligned, this.following);
        return true;
    }

    _nearest(pin, intervals, minute) {
        let nearest = null;
        let distance = Infinity;
        for (const event of intervals) {
            if (!contextKeys(event.context).includes(pin.key))
                continue;
            if (event.context.marker === pin.marker)
                return pin;
            if (pin.eventId && pin.eventId === event.id)
                return {...pin, marker: event.context.marker};
            // Inside an interval beats an event that just ended. In a gap,
            // prefer the upcoming event when both edges are equally close.
            const gap = minute < event.start ? event.start - minute :
                minute >= event.end ? minute - event.end : -1;
            if (!nearest || gap < distance || (gap === distance && event.start > nearest.start)) {
                nearest = event;
                distance = gap;
            }
        }
        return nearest ? {...pin, marker: nearest.context.marker} : pin;
    }

    update(events, minute) {
        if (this.temporary && minute >= this.temporary.until)
            this.temporary = null;
        this.calendar = currentContext(events, minute, this.multiple);
    }

    get resumeLabel() {
        if (this.temporary)
            return 'End temporary change';
        const action = this.manual?.follow ? 'Calendar only' : 'Resume calendar';
        return this.calendar ? `${contextLabel(this.calendar)} · ${action}` : action;
    }

    intervalLabel(context, event) {
        const label = contextLabel(context);
        const pins = contextTags(this.pin);
        const pinned = contextKeys(context).every(key => pins.some(pin =>
            pin.key === key && (!pin.marker || pin.marker === context.marker)));
        if (pinned)
            return `${label} · Pinned`;
        if (this.following && contextTags(this.calendar).some(tag => tag.eventId === event.id))
            return `${label} · Active`;

        return `${label} · ${time(event.start)}–${time(event.end)}`;
    }
}

// A Meta.Window outlives its overview previews. Two documents from the same
// application must never share marks just because they share an app or title.
export class WindowMarks {
    constructor(owner, switcher = null) {
        this._owner = owner;
        this._switcher = switcher;
        this._windows = new Map();
    }

    has(window, key) {
        return this._windows.get(window)?.has(key) ?? false;
    }

    bind(window, tags) {
        if (this._windows.has(window))
            return false;
        this._windows.set(window, tags);
        window.connectObject('unmanaged', () => {
            this._windows.delete(window);
            this._switcher?.closed(window);
        }, this._owner);
        return true;
    }

    toggle(window, {key, label}) {
        let tags = this._windows.get(window);
        if (!tags) {
            tags = new Map();
            this.bind(window, tags);
        }
        if (!tags.delete(key))
            tags.set(key, label);
        this._switcher?.changed(window, tags);
    }

    choices(window, current, recent, multiple = false) {
        const choices = new Map();
        for (const tag of contextTags(current))
            choices.set(tag.key, tag.label);
        // The global picker includes older marks from every workspace. Each
        // window's checkboxes only need that window's older marks.
        const marked = window ? [this._windows.get(window)] :
            [...this._windows.values(), ...(this._switcher?.missingTags() ?? [])];
        for (const tags of marked) {
            for (const [key, label] of tags ?? []) {
                if (!choices.has(key))
                    choices.set(key, label);
            }
        }
        for (const event of recent) {
            for (const {key, label} of eventTags(event, multiple)) {
                if (!choices.has(key))
                    choices.set(key, label);
            }
        }
        return Array.from(choices, ([key, label]) => ({key, label}));
    }
}
