import {eventTagLabel} from './colors.js';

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
    return {key: label.toLowerCase(), label};
}

// A Meta.Window outlives its overview previews. Two documents from the same
// application must never share marks just because they share an app or title.
export class WindowMarks {
    constructor(owner) {
        this._owner = owner;
        this._windows = new Map();
    }

    has(window, key) {
        return this._windows.get(window)?.has(key) ?? false;
    }

    toggle(window, {key, label}) {
        let tags = this._windows.get(window);
        if (!tags) {
            tags = new Map();
            this._windows.set(window, tags);
            window.connectObject('unmanaged', () => this._windows.delete(window), this._owner);
        }
        if (!tags.delete(key))
            tags.set(key, label);
    }

    choices(window, current, recent) {
        const choices = new Map();
        if (current)
            choices.set(current.key, current.label);
        // Keep older marks available for removal even after the event ages out.
        for (const [key, label] of this._windows.get(window) ?? []) {
            if (!choices.has(key))
                choices.set(key, label);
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
