import GLib from 'gi://GLib';

// Store the tile before gaps are applied. Fractions of the work area preserve
// a moved divider when the panel, scale or monitor changes.
export function relativeFrame(rect, area) {
    return {
        x: (rect.x - area.x) / area.width, y: (rect.y - area.y) / area.height,
        width: rect.width / area.width, height: rect.height / area.height,
    };
}

function validRect(rect) {
    return rect && [rect.x, rect.y, rect.width, rect.height].every(n => Number.isFinite(n) && Math.abs(n) < 100) &&
        rect.width > 0 && rect.height > 0;
}

function validTile(rect) {
    return validRect(rect) && rect.x >= 0 && rect.y >= 0 &&
        rect.x + rect.width <= 1.00001 && rect.y + rect.height <= 1.00001 &&
        (rect.width < 1 || rect.height < 1);
}

export function validTiling(state) {
    return state === undefined || (state?.version === 1 && validTile(state.rect) &&
        (state.untiled === null || validRect(state.untiled)) &&
        Array.isArray(state.partners) && state.partners.every(id =>
            typeof id === 'string' && GLib.uuid_string_is_valid(id)));
}

function side(rect) {
    if (!validTile(rect) || rect.height < 0.999)
        return 'normal';
    if (rect.x < 0.001)
        return 'left';
    return rect.x + rect.width > 0.999 ? 'right' : 'normal';
}

export function rememberTiling(saved, window, area, partners) {
    // A window can be dragged out of a tile between capture and close.
    delete saved.tiling;
    saved.tile = 'normal';
    if (saved.fullscreen || saved.maximized === 3)
        return;

    const assisted = window.isTiled && window.tiledRect;
    const rect = assisted ? relativeFrame(window.tiledRect, area) : saved.relative;
    if (!validTile(rect))
        return;
    // A floating window can have exactly half the screen's width.
    if (!assisted && !(saved.maximized === 2 && side(rect) !== 'normal'))
        return;
    const untiled = assisted && window.untiledRect ? relativeFrame(window.untiledRect, area) : null;
    saved.tile = side(rect);
    saved.tiling = {version: 1, rect, untiled: validRect(untiled) ? untiled : null, partners};
}

export function tileBounds(rect, area) {
    // Round shared edges once, including on monitors with an odd width.
    const x = Math.round(rect.x * area.width);
    const y = Math.round(rect.y * area.height);
    return {
        x: area.x + x, y: area.y + y,
        width: Math.round((rect.x + rect.width) * area.width) - x,
        height: Math.round((rect.y + rect.height) * area.height) - y,
    };
}

// WindowKeep calls maximize() after setting the requested axes. On Mutter 50
// that can turn either single-axis flag into full maximization. Feed it a
// placement copy, then let the tiler restore the window's actual constraints.
export function placementProfile(profile) {
    const [saved] = profile.windows;
    if (saved.fullscreen || ![1, 2].includes(saved.maximized))
        return profile;
    const placed = {...saved, maximized: 0};
    // Older Daycat checkpoints only recorded the flags and visible bounds.
    if (!saved.tiling && saved.maximized === 2 && side(saved.relative) !== 'normal')
        placed.tiling = {version: 1, rect: saved.relative, untiled: null, partners: []};
    return {...profile, windows: [placed]};
}

// Only use a running Tiling Assistant. Never change its settings or dispatch
// a global shortcut that could tile another window if focus changed.
function assistant(manager) {
    for (const uuid of ['tiling-assistant@ubuntu.com', 'tiling-assistant@leleat-on-github']) {
        const ext = manager.lookup(uuid);
        if (ext?.stateObj?._twm)
            return ext;
    }
    return null;
}

export function tilePartners(manager, marked, window) {
    try {
        const group = window.isTiled
            ? assistant(manager)?.stateObj._twm.getTileGroupFor(window) ?? []
            : [window.get_tile_match?.()];
        return group.filter(w => w !== window && marked.has(w)).map(w => marked.get(w));
    } catch {
        return [];
    }
}

export async function loadAssistant(manager) {
    const ext = assistant(manager);
    const twm = ext?.stateObj?._twm;
    if (!twm || !['tile', 'getTileGroupFor', 'updateTileGroup', 'saveTileState'].every(
        name => typeof twm[name] === 'function'))
        return null;
    try {
        const {Rect} = await import(ext.dir.resolve_relative_path('src/extension/utility.js').get_uri());
        if (Rect?.prototype?.addGaps)
            return {ext, twm, Rect};
    } catch {
        // The helper is optional. WindowKeep can still restore the split.
    }
    return null;
}

export function linkTiles(twm, marked, window, partners) {
    const group = [window];
    for (const [peer, id] of marked) {
        if (peer === window || !partners.includes(id) || !peer.isTiled || !peer.tiledRect ||
            peer.get_workspace() !== window.get_workspace() || peer.get_monitor() !== window.get_monitor())
            continue;
        // A shared window may have been retiled while this context was away.
        if (group.some(w => w.tiledRect.overlap(peer.tiledRect)) ||
            twm.getTileGroupFor(peer).some(w => w !== window && w !== peer && !partners.includes(marked.get(w))))
            continue;
        group.push(peer);
    }
    if (group.length > 1)
        twm.updateTileGroup(group);
}

export function planTile(state, area, monitor, assistant) {
    const bounds = tileBounds(state.rect, area);
    if (bounds.width <= 0 || bounds.height <= 0 ||
        (bounds.width === area.width && bounds.height === area.height))
        return null;
    const fallback = {frame: bounds};
    if (!assistant)
        return fallback;
    try {
        const {ext, twm, Rect} = assistant;
        if (ext.stateObj?._twm !== twm)
            return fallback;
        const tile = new Rect(bounds);
        const frame = tile.addGaps(new Rect(area), monitor);
        if (frame.width <= 0 || frame.height <= 0)
            return fallback;
        return {
            frame: {x: frame.x, y: frame.y, width: frame.width, height: frame.height},
            async apply(window, marked, original) {
                if (ext.stateObj?._twm !== twm || !marked.has(window))
                    return;
                // Let the extension own the tile, but suppress its popup and
                // automatic grouping with arbitrary visible windows.
                await twm.tile(window, tile, {monitorNr: monitor, openTilingPopup: false,
                    skipAnim: true, ignoreTA: true});
                if (ext.stateObj?._twm !== twm || !marked.has(window) || !window.isTiled)
                    return;
                const prior = state.untiled ? tileBounds(state.untiled, area) : original;
                if (prior.width > 0 && prior.height > 0)
                    window.untiledRect = new Rect(prior);
                twm.saveTileState(window);
                if (state.partners.length && !ext.stateObj.settings.getBoolean('disable-tile-groups'))
                    linkTiles(twm, marked, window, state.partners);
            },
        };
    } catch {
        return fallback;
    }
}
