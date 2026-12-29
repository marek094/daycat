import GLib from 'gi://GLib';

import {browserFrame, correctFrame, rememberFrame} from '../extension/windowGeometry.js';
import {linkTiles, placementProfile, planTile, tileBounds, tilePartners} from '../extension/tiling.js';
import {queueWindowMatch} from '../extension/windowkeep.js';

function check(value, message) {
    if (!value)
        throw new Error(message);
}

// Mutter finishes showing a newly mapped window after emitting its signals.
// A synchronous change_workspace here would leave it on the wrong desktop.
const op = {sources: new Set()};
let shown = false;
let placements = 0;
const place = () => {
    placements++;
    shown = false;
};
queueWindowMatch(op, place);
queueWindowMatch(op, place);
shown = true;
check(!placements && op.sources.size === 1, 'Wait for mapping and coalesce the candidate signals');
const cancelled = {sources: new Set()};
queueWindowMatch(cancelled, place);
for (const source of cancelled.sources)
    GLib.Source.remove(source); // WindowKeep finish()
await new Promise(resolve => GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
    resolve();
    return GLib.SOURCE_REMOVE;
}));
check(placements === 1 && !shown && !op.sources.size, 'Only the live restore places its window after mapping');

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
for (const flags of [1, 2]) {
    saved.maximized = flags;
    const layout = placementProfile(profile);
    check(layout.windows[0].maximized === 0 && browserFrame(layout, 'dual') === target,
        'Use exact bounds for a window maximized on one axis');
    check(saved.maximized === flags, 'Preserve the original snapshot');
}
saved.maximized = 3;
check(placementProfile(profile) === profile, 'Preserve full maximization');
check(!browserFrame(profile, 'dual'), 'Let Mutter maximize the window');
saved.maximized = 0;
saved.fullscreen = true;
check(placementProfile(profile) === profile, 'Preserve fullscreen');
check(!browserFrame(profile, 'dual'), 'Leave fullscreen placement alone');

// A 60/40 pair in Tiling Assistant has logical bounds before visual gaps.
const area = {x: 1920, y: 32, width: 1600, height: 968};
const workspace = {index: () => 1, get_work_area_for_monitor: () => area};
const left = {...window, isTiled: true, get_workspace: () => workspace,
    tiledRect: {...area, width: 960}, untiledRect: {x: 2240, y: 280, width: 640, height: 480},
    get_maximize_flags: () => 2};
frame = {x: 1924, y: 36, width: 952, height: 960};
rememberFrame(profile, left, ['sibling']);
check(saved.tile === 'left' && saved.tiling.rect.width === 0.6 && saved.tiling.partners[0] === 'sibling',
    'Save the actual split independently of gaps');
check(tileBounds(saved.tiling.untiled, area).width === 640, 'Remember the pre-tile dimensions');
const odd = {x: -1201, y: 25, width: 1201, height: 900};
const a = planTile(saved.tiling, odd, 1, null).frame;
const b = tileBounds({x: 0.6, y: 0, width: 0.4, height: 1}, odd);
check(a.x === -1201 && a.x + a.width === b.x && b.x + b.width === 0,
    'Preserve a shared edge when changing monitors without Tiling Assistant');
const legacy = {windows: [{tile: 'normal', maximized: 2, relative: saved.tiling.rect}]};
check(placementProfile(legacy).windows[0].tiling.rect.width === 0.6, 'Recover old vertical split records');

let linked = [];
const right = {...left, tiledRect: {x: 2880, y: 32, width: 640, height: 968}};
left.tiledRect.overlap = () => false;
const unrelated = {...right};
const marked = new Map([[left, 'one'], [right, 'two']]);
const twm = {getTileGroupFor: () => [left, right, unrelated], updateTileGroup: group => { linked = group; }};
const manager = {lookup: () => ({stateObj: {_twm: twm}})};
const partners = tilePartners(manager, marked, left);
check(partners.length === 1 && partners[0] === 'two', 'Ignore unmarked group members');
linkTiles(twm, marked, left, partners);
check(!linked.length, 'Leave a partner alone if it joined another group');
twm.getTileGroupFor = w => [w];
linkTiles(twm, marked, left, partners);
check(linked.length === 2 && linked.includes(right), 'Relink only the saved partner');

frame = {...area, width: 800};
rememberFrame(profile, {...window, get_workspace: () => workspace});
check(!saved.tiling && saved.tile === 'normal', 'A floating half-screen window clears stale tile state');
print('Window geometry and tiling tests passed');
