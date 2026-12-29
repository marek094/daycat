export const STEP = 15;
export const digits = n => String(n).padStart(2, '0');
export const time = minutes => `${digits(Math.floor(minutes / 60))}:${digits(minutes % 60)}`;
export const dayKey = date => date.format('%Y-%m-%d');

export function parseTime(text, allowMidnight = false) {
    const match = /^(\d{1,2}):?(\d{2})$/.exec(text.trim());
    if (!match)
        return null;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (allowMidnight && hour === 24 && minute === 0)
        return 1440;
    return hour < 24 && minute < 60 ? hour * 60 + minute : null;
}

export function panelPadding(panelWidth, gap, scale) {
    // At 4K the middle 80% of the free space is the ruler. Taper both
    // margins down to 8 logical pixels at 3K, then sacrifice them on tight panels.
    const fraction = Math.max(0, Math.min(1, (panelWidth / scale - 2880) / 960));
    const desired = 8 * scale + fraction * (0.1 * gap - 8 * scale);
    const spare = Math.max(0, Math.floor((gap - 360 * scale) / 2));
    return Math.min(spare, Math.round(desired));
}

export function overlaps(event, start) {
    return event.start < start + STEP && event.end > start;
}

// Bars and their kittens share the same center, including fractional lanes.
export function intervalLane(index, count, height, unit, ticksAtTop, singleScale = 1) {
    const pitch = Math.min(6.5 * unit, (height * 0.38 + unit) / count);
    const base = Math.max(1, pitch - Math.min(unit, pitch / 3));
    const thickness = count === 1 ? base * singleScale : base;
    const middle = Math.round(height * 0.44) + index * pitch + base / 2;
    const center = ticksAtTop ? height - middle : middle;
    return {y: center - thickness / 2, thickness, center};
}

// Hit the actual painted lane, including on mirrored or scaled panels. Give
// thin bars a little vertical tolerance, never extending into the next time.
export function intervalAt(bars, x, y, unit) {
    let hit = null;
    let best = 2 * unit;
    for (const bar of bars) {
        if (x < bar.x || x >= bar.x + bar.width)
            continue;
        const distance = Math.max(bar.y - y, y - (bar.y + bar.height));
        if (distance <= best) {
            hit = bar;
            best = distance;
        }
    }
    return hit;
}

// Bars are ordered by midpoint. Average left-to-right and right-to-left
// packing to separate coincident cats, then keep each center on its bar
// and the whole glyph inside the panel. All coordinates are in pixels.
export function ghostPositions(bars, width) {
    let edge = 0;
    const positions = bars.map(({left, right, size}) => {
        const center = Math.max((left + right) / 2, edge);
        edge = center + size;
        return center;
    });
    edge = width;
    for (let i = bars.length - 1; i >= 0; i--) {
        const {left, right, size} = bars[i];
        const back = Math.min((left + right) / 2, edge);
        edge = back - size;
        const center = Math.max(left, Math.min(right, (positions[i] + back) / 2));
        positions[i] = Math.max(0, Math.min(width - size, center - size / 2));
    }
    return positions;
}

export class TimeRange {
    constructor(first, until) {
        // Settings can be changed independently outside the preferences window.
        until = Math.max(first + 1, until);
        this.hours = Array.from({length: until - first}, (_, i) => first + i);
        this.start = first * 60;
        this.end = until * 60;
        this.span = this.end - this.start;
    }

    position(hour, minute, second = 0) {
        const elapsed = (hour * 60 + minute - this.start) * 60 + second;
        const duration = this.span * 60;
        return {
            hour: Math.max(this.hours[0], Math.min(this.hours.at(-1), hour)),
            progress: Math.max(0, Math.min(1, elapsed / duration)),
            resting: elapsed < 0 || elapsed >= duration,
        };
    }

    quarter(minutes) {
        return Math.max(this.start, Math.min(this.end - STEP, Math.floor(minutes / STEP) * STEP));
    }

    slotAt(x, length) {
        if (x < 0 || x > length || length <= 0)
            return null;
        // Use the same rounded pixel boundaries as the painted ticks.
        const index = Math.ceil((Math.floor(x) + 0.5) * this.span / (length * STEP)) - 1;
        return this.quarter(this.start + index * STEP);
    }

    // Clip only for display. Give each connected group of overlapping events
    // its own lane count so a busy period doesn't shrink the rest of the day.
    layout(events) {
        const placed = [];
        const laneEnds = [];
        let groupStart = 0;
        let groupEnd = this.start;
        const finishGroup = () => {
            for (let i = groupStart; i < placed.length; i++)
                placed[i].laneCount = laneEnds.length;
            groupStart = placed.length;
            laneEnds.length = 0;
        };
        for (const event of [...events].sort((a, b) => a.start - b.start || a.end - b.end)) {
            const start = Math.max(this.start, event.start);
            const end = Math.min(this.end, event.end);
            if (start >= end)
                continue;
            if (start >= groupEnd)
                finishGroup();
            groupEnd = Math.max(groupEnd, end);
            const free = laneEnds.findIndex(until => until <= start);
            const lane = free < 0 ? laneEnds.length : free;
            laneEnds[lane] = end;
            placed.push({...event, start, end, lane});
        }
        finishGroup();
        return placed;
    }
}

export const FULL_DAY = new TimeRange(0, 24);
