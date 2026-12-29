import GLib from 'gi://GLib';

import {eventTagLabel} from './colors.js';
import {time} from './timeline.js';

// Window membership uses the tag alone. The extra marker only locates the
// pinned bar, even when today's calendar repeats the same tag. Keep the
// calendar UID and title out of the window checkpoint.
export function intervalContext(day, event) {
    const label = eventTagLabel(event);
    if (!event.id || !label)
        return null;
    const key = label.toLowerCase();
    const marker = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256,
        JSON.stringify([day, event.id, key]), -1);
    return {key, label, marker};
}

// Bars are rebuilt on repaint. Match the occurrence, even when two adjacent
// intervals share a tag. The time cat takes priority over the bar below it.
function clickTarget(hit) {
    return hit?.resume ? 'resume' : hit?.bar?.event.context?.marker;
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
export function currentContext(events, minute) {
    let active = null;
    let label;
    for (const event of events) {
        if (minute < event.start || minute >= event.end)
            continue;
        if (active && (event.start < active.start ||
            (event.start === active.start && event.end >= active.end)))
            continue;
        const name = eventTagLabel(event);
        if (name) {
            active = event;
            label = name;
        }
    }
    if (!active)
        return null;
    // The same tag can occur several times today. Only one bar is active.
    return {key: label.toLowerCase(), label, eventId: active.id};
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

export class ContextSelection {
    calendar = null;
    manual = null;
    ending = false;

    get current() {
        return this.target === NO_CONTEXT ? null : this.target;
    }

    get target() {
        return this.ending ? NO_CONTEXT : this.manual ?? this.calendar;
    }

    // Both hovering and clicking the pinned occurrence mean resuming the calendar.
    pinFor(tag) {
        return tag?.marker && tag.marker === this.manual?.marker ? null : tag;
    }

    choose(tag) {
        this.manual = this.pinFor(tag);
    }

    // A pick from the overview has a tag but no occurrence. Once attached,
    // keep the same bar through clock ticks, calendar edits and restarts.
    alignPin(intervals, minute) {
        const pin = this.manual;
        if (!pin?.key)
            return false;
        let nearest = null;
        let distance = Infinity;
        for (const event of intervals) {
            if (event.context?.key !== pin.key)
                continue;
            if (event.context.marker === pin.marker)
                return false;
            // Inside an interval beats an event that just ended. In a gap,
            // prefer the upcoming event when both edges are equally close.
            const gap = minute < event.start ? event.start - minute :
                minute >= event.end ? minute - event.end : -1;
            if (!nearest || gap < distance || (gap === distance && event.start > nearest.start)) {
                nearest = event;
                distance = gap;
            }
        }
        if (!nearest)
            return false;
        this.manual = {...pin, marker: nearest.context.marker};
        return true;
    }

    update(events, minute) {
        this.calendar = currentContext(events, minute);
    }

    get resumeLabel() {
        return this.calendar ? `${this.calendar.label} · Resume calendar` : 'Resume calendar';
    }

    intervalLabel(context, event) {
        const {key, label, marker} = context;
        const pinned = this.manual?.marker ? marker === this.manual.marker : key === this.manual?.key;
        if (pinned)
            return `${label} · Pinned`;
        if (!this.manual && this.calendar && this.calendar.eventId === event.id)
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

    members(key) {
        const windows = new Set();
        for (const [window, tags] of this._windows) {
            if (tags.has(key))
                windows.add(window);
        }
        return windows;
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

    choices(window, current, recent) {
        const choices = new Map();
        if (current)
            choices.set(current.key, current.label);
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
            const label = eventTagLabel(event);
            const key = label.toLowerCase();
            if (label && !choices.has(key))
                choices.set(key, label);
        }
        return Array.from(choices, ([key, label]) => ({key, label}));
    }
}
