export const FIRST = 7;
export const LAST = 21;
export const HOURS = Array.from({length: LAST - FIRST + 1}, (_, i) => FIRST + i);
export const START = FIRST * 60;
export const END = (LAST + 1) * 60;
export const STEP = 15;
export const SPAN = END - START;
export const digits = n => String(n).padStart(2, '0');
export const time = minutes => `${digits(Math.floor(minutes / 60))}:${digits(minutes % 60)}`;
export const dayKey = date => date.format('%Y-%m-%d');

export function panelPadding(panelWidth, gap, scale) {
    // At 4K the middle 80% of the free space is the ruler. Taper both
    // margins down to 8 logical pixels at 3K, then sacrifice them on tight panels.
    const fraction = Math.max(0, Math.min(1, (panelWidth / scale - 2880) / 960));
    const desired = 8 * scale + fraction * (0.1 * gap - 8 * scale);
    const spare = Math.max(0, Math.floor((gap - 360 * scale) / 2));
    return Math.min(spare, Math.round(desired));
}

export function position(hour, minute, second = 0) {
    const elapsed = (hour * 60 + minute - START) * 60 + second;
    const duration = SPAN * 60;
    return {
        hour: Math.max(FIRST, Math.min(LAST, hour)),
        progress: Math.max(0, Math.min(1, elapsed / duration)),
        resting: elapsed < 0 || elapsed >= duration,
    };
}

export function quarter(minutes) {
    return Math.max(START, Math.min(END - STEP, Math.floor(minutes / STEP) * STEP));
}

export function slotAt(x, length) {
    if (x < 0 || x > length || length <= 0)
        return null;
    // Use the same rounded pixel boundaries as the painted ticks.
    const index = Math.ceil((Math.floor(x) + 0.5) * SPAN / (length * STEP)) - 1;
    return quarter(START + index * STEP);
}

export function overlaps(event, start) {
    return event.start < start + STEP && event.end > start;
}

// A lane can be reused as soon as the preceding event ends. Clip for display
// only, so the agenda still shows each event's actual time.
export function lanes(events) {
    const rows = [];
    for (const event of [...events].sort((a, b) => a.start - b.start || a.end - b.end)) {
        const start = Math.max(START, event.start);
        const end = Math.min(END, event.end);
        if (start >= end)
            continue;
        let row = rows.find(items => items.at(-1).end <= start);
        if (!row) {
            row = [];
            rows.push(row);
        }
        row.push({...event, start, end});
    }
    return rows;
}
