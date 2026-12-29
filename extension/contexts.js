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

// Both a gap and an explicit "No context" have a plain overview. Only the
// latter is a request to put away all marked windows.
export const NO_CONTEXT = Object.freeze({key: '', label: 'No context'});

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

    update(events, minute) {
        this.calendar = currentContext(events, minute);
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
