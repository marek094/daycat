import {browserFrame, correctFrame, rememberFrame} from '../extension/windowGeometry.js';

function check(value, message) {
    if (!value)
        throw new Error(message);
}

// The right edge of this window is on the other side of a monitor boundary.
const original = {x: 1180, y: 186, width: 934, height: 658};
const saved = {absolute: {dual: {x: 10, y: 20, width: 800, height: 500}}};
const profile = {layout: 'dual', windows: [saved]};
let frame = original;
let moves = 0;
const window = {
    get_frame_rect: () => frame,
    get_monitor: () => 0,
    get_workspace: () => ({
        index: () => 2,
        get_work_area_for_monitor: () => ({x: 0, y: 32, width: 1920, height: 1048}),
    }),
    get_maximize_flags: () => 0,
    is_fullscreen: () => false,
    move_frame(_user, x, y) {
        moves++;
        frame = {...frame, x, y};
    },
    move_resize_frame(_user, x, y, width, height) {
        moves++;
        frame = {x, y, width, height};
    },
};

rememberFrame(profile, window);
const target = browserFrame(profile, 'dual');
check(saved.workspace === 2 && target.x === 1180, 'Manual close saves the final position');
check(saved.relative.y === (186 - 32) / 1048, 'Relative coordinates use the work area');
frame = {...original, x: 986};
correctFrame(window, target);
check(frame.x === original.x, 'Undo single-monitor clamping when spanning screens');
frame = {x: 540, y: 84, width: 750, height: 610};
correctFrame(window, target);
check(JSON.stringify(frame) === JSON.stringify(original), 'Recover late resize and move');
correctFrame(window, target);
check(moves === 2, 'No request when already in place');
check(!browserFrame(profile, 'single'), 'Keep monitor fallback on a different layout');
saved.maximized = 3;
check(!browserFrame(profile, 'dual'), 'Let Mutter maximize the window');
saved.maximized = 0;
saved.fullscreen = true;
check(!browserFrame(profile, 'dual'), 'Leave fullscreen placement alone');
print('Brave geometry tests passed');
