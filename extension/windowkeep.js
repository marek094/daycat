import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {contextLabel} from './contexts.js';

export const WINDOWKEEP = 'windowkeep@rithakith.github.io';

// Mutter can emit notify::mapped halfway through showing a window. Moving it
// then updates its workspace but leaves it visible on the current desktop.
// Coalesce candidate signals and let WindowKeep cancel the idle on finish.
export function queueWindowMatch(op, advance) {
    if (op.advancing || op.daycatIdle)
        return;
    op.daycatIdle = GLib.idle_add(GLib.PRIORITY_HIGH_IDLE, () => {
        op.sources.delete(op.daycatIdle);
        op.daycatIdle = 0;
        advance();
        return GLib.SOURCE_REMOVE;
    });
    op.sources.add(op.daycatIdle);
}

// GNOME doesn't discover a local install until the next login. Only handle
// WindowKeep if the user has already enabled it. Never change extension settings.
export async function discoverWindowKeep(manager, active) {
    if (manager.lookup(WINDOWKEEP) || !global.settings.get_strv('enabled-extensions').includes(WINDOWKEEP) ||
        global.settings.get_strv('disabled-extensions').includes(WINDOWKEEP))
        return;
    const dir = Gio.File.new_for_path(global.userdatadir).resolve_relative_path(`extensions/${WINDOWKEEP}`);
    if (!dir.get_child('metadata.json').query_exists(null))
        return;
    const {ExtensionType} = await import('resource:///org/gnome/shell/misc/extensionUtils.js');
    if (active() && !manager.lookup(WINDOWKEEP))
        await manager.loadExtension(manager.createExtensionObject(WINDOWKEEP, dir, ExtensionType.PER_USER));
}

export function windowKeepAvailable(extension) {
    const app = extension?.stateObj;
    return !!app?._store?.cancellable && typeof app._commitSave === 'function';
}

// WindowKeep's D-Bus Save always takes the entire desktop. Use the enabled
// extension's own capture module so its session token and live bindings match.
export async function saveMarkedWindows(extension, marks, tag, cancellable) {
    const selected = marks.members(tag);
    if (!tag || !selected.size)
        throw new Error('Mark a window for this context first.');
    if (!windowKeepAvailable(extension))
        throw new Error('Enable a compatible version of WindowKeep first.');

    const app = extension.stateObj;
    const store = app._store;
    const ids = new Set([...selected].map(window => window.get_stable_sequence()));
    const {capture} = await import(extension.dir.get_child('capture.js').get_uri());
    const draft = await capture(contextLabel(tag), selected, cancellable);

    // Fail closed on an API change, a disappearing window or a changed mark.
    const current = marks.members(tag);
    if (cancellable.is_cancelled() || app._store !== store || store.cancellable.is_cancelled())
        throw new Error('WindowKeep save cancelled.');
    if (current.size !== selected.size || [...current].some(window => !selected.has(window)) ||
        draft.windows.length !== selected.size || draft.windows.some(w => !ids.delete(w.stableSequence)))
        throw new Error('The captured windows differ from the marked windows. Check the selection and retry.');

    return app._commitSave(draft);
}
