import GLib from 'gi://GLib';

import {HOURS, dayKey, digits, hourAt, hourStatus, hourWidth, position} from '../extension/timeline.js';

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

// The last second of an hour has exactly the same spacing as every other second.
const duration = HOURS.length * 3600;
for (let t = 0; t < duration; t++) {
    const hour = 7 + Math.floor(t / 3600);
    const cat = position(hour, Math.floor(t / 60) % 60, t % 60);
    equal(cat.hour, hour);
    equal(cat.progress, t / duration);
}

equal(hourWidth(2880), 56);
equal(hourWidth(3840), 76);
for (const monitor of [1280, 2880, 3840]) {
    const width = hourWidth(monitor);
    const length = HOURS.length * width;
    for (let q = 0; q < HOURS.length * 4; q++) {
        const hour = 7 + Math.floor(q / 4);
        const x = width * q / 4;
        equal(hourAt(x, length), hour);
        equal(hourAt(x + width / 4 - 0.01, length), hour);
        const cat = position(hour, 15 * (q % 4));
        equal(Math.round(cat.progress * length), x);
    }
    equal(hourAt(length, length), 21);
    equal(hourAt(-1, length), null);
    equal(hourAt(length + 1, length), null);
}
const tasks = [{hour: 7, done: true}, {hour: 9, done: true}, {hour: 9, done: false}];
equal(hourStatus(tasks, 7), 'done');
equal(hourStatus(tasks, 8), '');
equal(hourStatus(tasks, 9), 'pending');

const local = GLib.TimeZone.new_identifier('Europe/Brussels');
const evening = GLib.DateTime.new(local, 2026, 12, 31, 23, 59, 0);
equal(dayKey(evening.add_minutes(1)), '2027-01-01');
const spring = GLib.DateTime.new(local, 2026, 3, 28, 23, 30, 0);
equal(dayKey(spring.add_days(1)), '2026-03-29');
print('Timeline tests passed');
