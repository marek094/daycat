import GLib from 'gi://GLib';

import {HOURS, cellWidth, dayKey, digits, hourStatus, position} from '../extension/timeline.js';

function equal(actual, expected) {
    if (JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

equal(HOURS.map(digits).join(' '), '07 08 09 10 11 12 13 14 15 16 17 18 19 20 21');
equal(position(6, 59), {hour: 7, fraction: 0, resting: true});
equal(position(7, 0), {hour: 7, fraction: 0, resting: false});
equal(position(16, 22), {hour: 16, fraction: 22 / 60, resting: false});
equal(position(21, 59), {hour: 21, fraction: 59 / 60, resting: false});
equal(position(22, 0), {hour: 21, fraction: 1, resting: true});
equal(position(23, 59), {hour: 21, fraction: 1, resting: true});
equal(position(0, 0), {hour: 7, fraction: 0, resting: true});

let last = -1;
for (let minute = 0; minute < 1440; minute++) {
    const cat = position(Math.floor(minute / 60), minute % 60);
    equal(HOURS.includes(cat.hour), true);
    equal(cat.hour + cat.fraction >= last, true);
    last = cat.hour + cat.fraction;
}

equal(cellWidth(2880), 48);
equal(cellWidth(3840), 68);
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
