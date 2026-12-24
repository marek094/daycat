export const FIRST = 7;
export const LAST = 21;
export const HOURS = Array.from({length: LAST - FIRST + 1}, (_, i) => FIRST + i);
export const digits = hour => String(hour).padStart(2, '0');
export const dayKey = date => date.format('%Y-%m-%d');

export function position(hour, minute) {
    // Keep the cat at the nearest end of the strip overnight.
    return {
        hour: Math.max(FIRST, Math.min(LAST, hour)),
        fraction: hour < FIRST ? 0 : hour > LAST ? 1 : minute / 60,
        resting: hour < FIRST || hour > LAST,
    };
}

export function cellWidth(monitorWidth) {
    // Leave room for app launchers, workspaces and the system tray on both sides.
    return Math.max(24, Math.min(72, Math.floor(monitorWidth / 48) - 12));
}

export function hourStatus(tasks, hour) {
    const items = tasks.filter(task => task.hour === hour);
    if (!items.length)
        return '';
    return items.every(task => task.done) ? 'done' : 'pending';
}
