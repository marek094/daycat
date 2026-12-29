import {relativeFrame, rememberTiling} from './tiling.js';

// A manual close has no asynchronous capture step. Read the final frame
// while Mutter still has the window, workspace and monitor.
export function rememberFrame(profile, window, partners = []) {
    const [saved] = profile.windows;
    const {x, y, width, height} = window.get_frame_rect();
    const monitor = window.get_monitor();
    const workspace = window.get_workspace();
    if (!workspace || monitor < 0 || width <= 0 || height <= 0)
        return;
    const area = workspace.get_work_area_for_monitor(monitor);
    if (area.width <= 0 || area.height <= 0)
        return;
    saved.absolute[profile.layout] = {x, y, width, height};
    saved.relative = relativeFrame(saved.absolute[profile.layout], area);
    saved.monitor = monitor;
    saved.workspace = workspace.index();
    saved.maximized = window.get_maximize_flags?.() ?? window.get_maximized?.() ?? 0;
    saved.fullscreen = window.is_fullscreen();
    saved.minimized = !!window.minimized;
    rememberTiling(saved, window, area, partners);
}

// WindowKeep fits the destination inside a single work area. A browser can
// span monitors, so retain its actual frame when the same displays are present.
export function browserFrame(profile, signature) {
    const [saved] = profile.windows;
    if (saved.maximized || saved.fullscreen || signature !== profile.layout)
        return null;
    return saved.absolute[signature] ?? null;
}

export function correctFrame(window, target) {
    const current = window.get_frame_rect();
    const {x, y, width, height} = target;
    if (current.x === x && current.y === y && current.width === width && current.height === height)
        return;
    if (current.width === width && current.height === height)
        window.move_frame(true, x, y);
    else
        window.move_resize_frame(true, x, y, width, height);
}
