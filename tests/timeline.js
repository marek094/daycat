import GLib from 'gi://GLib';

import {PALETTES, colorEvents, createPalettes, eventTag, swatch, tagGradient} from '../extension/colors.js';
import {
    FULL_DAY, STEP, TimeRange, dayKey, digits, ghostPositions, intervalAt, intervalLane,
    overlaps, panelPadding, parseTime, time,
} from '../extension/timeline.js';

const ruler = new TimeRange(7, 22);

function equal(actual, expected) {
    if (JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

equal(ruler.hours.map(digits).join(' '), '07 08 09 10 11 12 13 14 15 16 17 18 19 20 21');
equal(ruler.position(6, 59, 59), {hour: 7, progress: 0, resting: true});
equal(ruler.position(7, 0), {hour: 7, progress: 0, resting: false});
equal(ruler.position(16, 22), {hour: 16, progress: 562 / 900, resting: false});
equal(ruler.position(21, 59, 59), {hour: 21, progress: 53999 / 54000, resting: false});
equal(ruler.position(22, 0), {hour: 21, progress: 1, resting: true});
equal(ruler.position(23, 59), {hour: 21, progress: 1, resting: true});
equal(ruler.position(0, 0), {hour: 7, progress: 0, resting: true});

equal(panelPadding(3840, 2000, 1), 200);
equal(panelPadding(3840, 3107, 1), 311);
equal(panelPadding(3360, 2000, 1), 104);
equal(panelPadding(2880, 2000, 1), 8);
equal(panelPadding(1280, 366, 1), 3);
equal(panelPadding(3840, 250, 1), 0);
equal(panelPadding(3840, 2000, 2), 16);

// The last second of an hour has exactly the same spacing as every other second.
const duration = ruler.hours.length * 3600;
for (let t = 0; t < duration; t++) {
    const hour = 7 + Math.floor(t / 3600);
    const cat = ruler.position(hour, Math.floor(t / 60) % 60, t % 60);
    equal(cat.hour, hour);
    equal(cat.progress, t / duration);
}

// Dash to Panel gives us arbitrary pixel widths, including half-pixel ticks.
for (const length of [315, 420, 577, 1496, 2047, 3090]) {
    for (let q = 0; q < 60; q++) {
        const slot = 420 + 15 * q;
        const x = Math.round(length * q / 60);
        const next = Math.round(length * (q + 1) / 60);
        equal(ruler.slotAt(x, length), slot);
        equal(ruler.slotAt(next - 0.01, length), slot);
        const cat = ruler.position(Math.floor(slot / 60), slot % 60);
        if (Math.abs(cat.progress * length - x) > 0.50001)
            throw new Error('Cat and ruler disagree');
    }
    equal(ruler.slotAt(length, length), 1305);
    equal(ruler.slotAt(-1, length), null);
    equal(ruler.slotAt(length + 1, length), null);
}
equal(ruler.slotAt(0, 0), null);
equal(ruler.quarter(419), 420);
equal(ruler.quarter(982), 975);
equal(ruler.quarter(1439), 1305);
for (const range of [FULL_DAY, new TimeRange(9, 17), new TimeRange(23, 24), new TimeRange(0, 1)]) {
    equal(range.slotAt(0, 1729), range.start);
    equal(range.slotAt(1729, 1729), range.end - STEP);
    equal(range.position(range.hours[0], 0).progress, 0);
    equal(range.position(range.hours.at(-1), 59, 59).resting, false);
    equal(range.position(range.end / 60, 0).progress, 1);
    for (let minute = range.start; minute < range.end; minute += STEP) {
        const x = Math.round((minute - range.start) * 1729 / range.span);
        equal(range.slotAt(x, 1729), minute);
    }
}
equal(new TimeRange(20, 7).hours, [20]);
equal(new TimeRange(9, 17).position(13, 0).progress, 0.5);
equal(new TimeRange(9, 17).layout([
    {start: 460, end: 540}, {start: 510, end: 555}, {start: 915, end: 1100},
    {start: 1020, end: 1200},
]), [
    {start: 540, end: 555, lane: 0, laneCount: 1},
    {start: 915, end: 1020, lane: 0, laneCount: 1},
]);
equal(time(0), '00:00');
equal(time(1440), '24:00');
equal(time(435), '07:15');
equal(time(1305), '21:45');
equal(time(1320), '22:00');
const events = [
    {start: 435, end: 475, done: true},
    {start: 400, end: 435, done: false},
    {start: 450, end: 465, done: false},
    {start: 1315, end: 1440, done: true},
    {start: 1320, end: 1400, done: false},
    {start: 0, end: 420, done: false},
];
equal(overlaps(events[0], 420), false);
equal(overlaps(events[0], 465), true);
equal(overlaps(events[0], 480), false);
equal(ruler.layout(events), [
    {start: 420, end: 435, done: false, lane: 0, laneCount: 1},
    {...events[0], lane: 0, laneCount: 2},
    {...events[2], lane: 1, laneCount: 2},
    {start: 1315, end: 1320, done: true, lane: 0, laneCount: 1},
]);
equal(ruler.layout([]), []);
equal(events[0].lane, undefined);

// A chain of overlaps reuses lanes. A touching endpoint starts a fresh
// group, even after three simultaneous events earlier on the ruler.
const mixed = ruler.layout([
    {start: 420, end: 480},
    {start: 480, end: 540}, {start: 500, end: 570}, {start: 510, end: 525},
    {start: 570, end: 600},
    {start: 660, end: 700}, {start: 680, end: 720}, {start: 700, end: 730},
    {start: 750, end: 780},
]);
equal(mixed.map(event => event.laneCount), [1, 3, 3, 3, 1, 2, 2, 2, 1]);
equal(mixed.map(event => event.lane), [0, 0, 1, 2, 0, 0, 1, 0, 0]);

// A kitten follows its own bar when lanes stack or the ticks flip.
equal(intervalLane(0, 2, 32, 1, false).center, 16.75);
equal(intervalLane(1, 2, 32, 1, false).center, 23.25);
for (const unit of [1, 2]) {
    const height = 32 * unit;
    for (const flip of [false, true]) {
        for (const {lane, laneCount} of mixed) {
            const original = intervalLane(lane, laneCount, height, unit, flip);
            equal(original.thickness < 5.5 * unit, laneCount === 3);
            for (const scale of [0.5, 0.87, 1, 1.23, 1.5]) {
                const scaled = intervalLane(lane, laneCount, height, unit, flip, scale);
                if (laneCount === 1) {
                    equal(scaled.thickness, 5.5 * unit * scale);
                    equal(scaled.center, original.center);
                    equal(scaled.y, original.center - scaled.thickness / 2);
                } else {
                    equal(scaled, original);
                }
            }
        }
    }
    for (let i = 0; i < 3; i++) {
        const bottom = intervalLane(i, 3, height, unit, false);
        const top = intervalLane(i, 3, height, unit, true);
        equal(bottom.center + top.center, height);
        equal(bottom.center, bottom.y + bottom.thickness / 2);
    }
}

// Coincident cats spread evenly when there is room. For very short bars
// they may overlap, but must stay anchored to their own intervals.
const bar = {left: 20, right: 80, size: 16};
equal(ghostPositions([bar, bar, bar], 100), [26, 42, 58]);
const tiny = {left: 49, right: 51, size: 16};
equal(ghostPositions([tiny, tiny], 100), [41, 43]);
equal(ghostPositions([{left: 0, right: 2, size: 16}, bar, {left: 98, right: 100, size: 16}], 100),
    [0, 42, 84]);

// Hit the painted strip in both tick orientations, even when an untagged
// appointment sits directly above a launcher. Never spill into its neighbor.
for (const unit of [1, 2]) {
    for (const flip of [false, true]) {
        const row = i => (flip ? 12 - i * 6 : 14 + i * 6) * unit;
        const bars = [
            {event: 'first', x: 0, y: row(0), width: 40, height: 5 * unit},
            {event: 'next', x: 40, y: row(0), width: 1, height: 5 * unit},
            {event: 'untagged', x: 12, y: row(1), width: 20, height: 5 * unit},
        ];
        equal(intervalAt(bars, 20, row(0) + 2 * unit, unit), bars[0]);
        equal(intervalAt(bars, 20, row(1) + 2 * unit, unit), bars[2]);
        equal(intervalAt(bars, 0, row(0) - unit, unit), bars[0]);
        equal(intervalAt(bars, 39.9, row(0), unit), bars[0]);
        equal(intervalAt(bars, 40, row(0), unit), bars[1]);
        equal(intervalAt(bars, 41, row(0), unit), null);
        equal(intervalAt(bars, 20, 0, unit), null);
    }
}

// Overlapping events without tags get distinct colors while space permits.
const meetings = ['a', 'g', 'm', 's'].map((id, i) => ({
    id, start: 410 + i * 15, end: 500, done: false,
}));
const colored = colorEvents(meetings);
equal(new Set(colored.map(event => event.gradient)).size, meetings.length);
equal(colorEvents(meetings), colored);
equal(ruler.layout(colored)[0].gradient, colored[0].gradient);
equal(meetings[0].gradient, undefined);
equal(colorEvents(Array.from({length: 12}, (_, id) => ({
    id: String(id), start: 600, end: 620,
}))).length, 12);

equal(eventTag({text: '  Sport : Tennis'}), 'sport');
equal(eventTag({text: 'Work: Standup', category: '  Sport  '}), 'sport');
equal(eventTag({text: 'SPORT:Run at 09:00', category: ' '}), 'sport');
equal(eventTag({text: 'École  du soir: Leçon'}), 'école du soir');
for (const text of ['https://example.com', 'Dentist at 10:30', '12:30 lunch', 'Untitled', ':'])
    equal(eventTag({text}), '');
const tagged = [
    {id: 'one', start: 540, end: 600, text: 'Sport: Tennis'},
    {id: 'two', start: 555, end: 585, text: 'work: meeting'},
    {id: 'three', start: 560, end: 565, text: 'SPORT: Run', done: true},
    {id: 'four', start: 560, end: 590, text: 'Other'},
];
equal(Object.keys(PALETTES), ['neon', 'pastel', 'monochrome', 'adwaita']);
const sportColors = new Set();
for (const palette of Object.values(PALETTES)) {
    const [tennis, work, run, other] = colorEvents(tagged, palette);
    const [later] = colorEvents([{id: 'another day', text: 'Team: Walk', category: 'sport'}], palette);
    equal(tennis.gradient, run.gradient);
    equal(tennis.gradient, tagGradient('sport', palette));
    equal(tennis.gradient, later.gradient);
    equal(tennis.gradient === work.gradient, false);
    equal(other.gradient === work.gradient || other.gradient === tennis.gradient, false);
    const apart = colorEvents([tagged[0], ...Array.from({length: 16}, (_, id) => ({
        id: String(id), start: 600 + id * 20, end: 615 + id * 20,
    }))], palette);
    equal(apart.slice(1).some(item => item.gradient === tennis.gradient), false);
    sportColors.add(tennis.gradient);
}
equal(sportColors.size, 4);

// Exercise the actual RGB values on a full day, including completed events,
// unrelated events far apart on the ruler and similar-looking category names.
for (const name of Object.keys(PALETTES)) {
    const palette = createPalettes()[name];
    equal(palette.gradients.length, 16);
    equal(new Set(palette.gradients.map(swatch)).size, 16);
    // Touching bars need a visible change, even if they share a tag.
    for (const gradient of palette.gradients) {
        const end = gradient.at(-1);
        for (const [start] of palette.gradients) {
            const differs = [0, 8, 16].some(shift =>
                Math.abs(((start >> shift) & 255) - ((end >> shift) & 255)) >= 25);
            if (!differs)
                throw new Error(`${name} ends too close to a start: ${end.toString(16)} → ${start.toString(16)}`);
        }
    }
    const tags = Array.from({length: 8}, (_, i) => ({category: `Tag ${i}`}));
    const singles = tags.map(tag => colorEvents([tag], palette)[0]);
    equal(new Set(singles.map(event => event.gradient)).size, 8);
    equal(singles.every(event => palette.gradients.slice(0, 8).includes(event.gradient)), true);
    equal(colorEvents(tags, palette), singles);

    for (const tagCount of [0, 4, 8, 16]) {
        const palette = createPalettes()[name];
        const day = Array.from({length: 16}, (_, i) => ({
            id: `day-${i}`, start: i * 60, end: i * 60 + 15, done: i % 2 === 0,
            text: i < tagCount ? `Project ${i}: Review` : 'Meeting',
        }));
        const bars = colorEvents(day, palette);
        equal(new Set(bars.map(event => event.gradient.join(','))).size, day.length);
        const families = bars.slice(0, 8).map(bar => palette.gradients.indexOf(bar.gradient) % 8);
        if (tagCount <= 8)
            equal(new Set(families).size, 8);
        equal(colorEvents(day, palette), bars);
        const reversed = day.slice(0, tagCount).reverse();
        equal(colorEvents(reversed, palette), bars.slice(0, tagCount).reverse());
    }
}
const busyDay = Array.from({length: 40}, (_, i) => ({category: `Busy ${i}`}));
const busy = colorEvents(busyDay);
equal(new Set(busy.map(bar => bar.gradient)).size, 16);
equal(colorEvents(busyDay), busy);
for (const bar of busy)
    equal(bar.gradient, tagGradient(eventTag(bar), PALETTES.neon));
for (const rgb of PALETTES.monochrome.gradients.flat()) {
    equal(rgb >> 16, rgb & 255);
    equal((rgb >> 8) & 255, rgb & 255);
}

const local = GLib.TimeZone.new_identifier('Europe/Brussels');
const evening = GLib.DateTime.new(local, 2026, 12, 31, 23, 59, 0);
equal(dayKey(evening.add_minutes(1)), '2027-01-01');
const spring = GLib.DateTime.new(local, 2026, 3, 28, 23, 30, 0);
equal(dayKey(spring.add_days(1)), '2026-03-29');
equal(parseTime('9:07'), 547);
equal(parseTime('0907'), 547);
equal(parseTime('907'), 547);
equal(parseTime('00:00'), 0);
equal(parseTime('23:59'), 1439);
equal(parseTime('24:00', true), 1440);
for (const value of ['24:00', '12:60', '9:7', 'abc', '28:10', ''])
    equal(parseTime(value), null);
print('Timeline tests passed');
