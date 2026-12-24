export const FIRST = 7;
export const LAST = 21;
export const HOURS = Array.from({length: LAST - FIRST + 1}, (_, i) => FIRST + i);
export const digits = hour => String(hour).padStart(2, '0');
export const dayKey = date => date.format('%Y-%m-%d');

export function position(hour, minute, second = 0) {
    // All positions use the same scale, including the instant an hour changes.
    const elapsed = ((hour - FIRST) * 60 + minute) * 60 + second;
    const duration = HOURS.length * 3600;
    return {
        hour: Math.max(FIRST, Math.min(LAST, hour)),
        progress: Math.max(0, Math.min(1, elapsed / duration)),
        resting: elapsed < 0 || elapsed >= duration,
    };
}

export function hourAt(x, length) {
    if (x < 0 || x > length || length <= 0)
        return null;
    return Math.min(LAST, FIRST + Math.floor(x * HOURS.length / length));
}

export function hourWidth(monitorWidth) {
    // Use whole pixels for each quarter and leave the sides of the panel free.
    return Math.max(28, Math.min(84, 4 * (Math.round(monitorWidth / 192) - 1)));
}

export function hourStatus(tasks, hour) {
    const items = tasks.filter(task => task.hour === hour);
    if (!items.length)
        return '';
    return items.every(task => task.done) ? 'done' : 'pending';
}
