import GLib from 'gi://GLib';

import {colorEvents} from '../extension/colors.js';
import {HOURS, dayKey, digits, lanes, overlaps, panelPadding, position, quarter, slotAt, time} from '../extension/timeline.js';

function equal(actual, expected) {
    if (JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

equal(HOURS.map(digits).join(' '), '07 08 09 10 11 12 13 14 15 16 17 18 19 20 21');
equal(position(6, 59, 59), {hour: 7, progress: 0, resting: true});
equal(position(7, 0), {hour: 7, progress: 0, resting: false});
equal(position(16, 22), {hour: 16, progress: 562 / 900, resting: false});
equal(position(21, 59, 59), {hour: 21, progress: 53999 / 54000, resting: false});
equal(position(22, 0), {hour: 21, progress: 1, resting: true});
equal(position(23, 59), {hour: 21, progress: 1, resting: true});
equal(position(0, 0), {hour: 7, progress: 0, resting: true});

equal(panelPadding(3840, 2000, 1), 200);
equal(panelPadding(3840, 3107, 1), 311);
equal(panelPadding(3360, 2000, 1), 104);
equal(panelPadding(2880, 2000, 1), 8);
equal(panelPadding(1280, 366, 1), 3);
equal(panelPadding(3840, 250, 1), 0);
equal(panelPadding(3840, 2000, 2), 16);

// The last second of an hour has exactly the same spacing as every other second.
const duration = HOURS.length * 3600;
for (let t = 0; t < duration; t++) {
    const hour = 7 + Math.floor(t / 3600);
    const cat = position(hour, Math.floor(t / 60) % 60, t % 60);
    equal(cat.hour, hour);
    equal(cat.progress, t / duration);
}

// Dash to Panel gives us arbitrary pixel widths, including half-pixel ticks.
for (const length of [315, 420, 577, 1496, 2047, 3090]) {
    for (let q = 0; q < 60; q++) {
        const slot = 420 + 15 * q;
        const x = Math.round(length * q / 60);
        const next = Math.round(length * (q + 1) / 60);
        equal(slotAt(x, length), slot);
        equal(slotAt(next - 0.01, length), slot);
        const cat = position(Math.floor(slot / 60), slot % 60);
        if (Math.abs(cat.progress * length - x) > 0.50001)
            throw new Error('Cat and ruler disagree');
    }
    equal(slotAt(length, length), 1305);
    equal(slotAt(-1, length), null);
    equal(slotAt(length + 1, length), null);
}
equal(slotAt(0, 0), null);
equal(quarter(419), 420);
equal(quarter(982), 975);
equal(quarter(1439), 1305);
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
equal(lanes(events), [
    [{start: 420, end: 435, done: false}, events[0], {start: 1315, end: 1320, done: true}],
    [events[2]],
]);
equal(lanes([]), []);

// Exercise neighboring events whose IDs initially select the same gradient.
const meetings = ['a', 'g', 'm', 's'].map((id, i) => ({
    id, start: 410 + i * 15, end: 500, done: false,
}));
const colored = colorEvents(meetings);
equal(new Set(colored.map(event => event.gradient)).size, meetings.length);
equal(colorEvents(meetings), colored);
equal(lanes(colored)[0][0].gradient, colored[0].gradient);
equal(meetings[0].gradient, undefined);
equal(colorEvents(Array.from({length: 12}, (_, id) => ({
    id: String(id), start: 600, end: 620,
}))).length, 12);

const local = GLib.TimeZone.new_identifier('Europe/Brussels');
const evening = GLib.DateTime.new(local, 2026, 12, 31, 23, 59, 0);
equal(dayKey(evening.add_minutes(1)), '2027-01-01');
const spring = GLib.DateTime.new(local, 2026, 3, 28, 23, 30, 0);
equal(dayKey(spring.add_days(1)), '2026-03-29');
print('Timeline tests passed');
