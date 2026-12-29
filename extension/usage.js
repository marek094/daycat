import GLib from 'gi://GLib';

import {fingerprint} from './colors.js';

// Each level includes the controls of the previous level.
export const Level = Object.freeze({INDICATOR: 0, CONTEXTS: 1, CONTROLS: 2, MULTIPLE: 3, PANEL: 4});

export function contextOptions(level) {
    return {
        controls: level >= Level.CONTROLS,
        multiple: level >= Level.MULTIPLE,
        panel: level >= Level.PANEL,
    };
}

// Only remember explicit close requests intercepted before the window exits.
export function closeChoice(settings, key) {
    const choices = settings.get_value('window-close-choices').deepUnpack();
    const action = choices[fingerprint(key)] ?? choices['*'];
    return action === 'remove' || action === 'close' ? action : null;
}

export function rememberCloseChoice(settings, key, action) {
    const choices = settings.get_value('window-close-choices').deepUnpack();
    choices[key === null ? '*' : fingerprint(key)] = action;
    settings.set_value('window-close-choices', new GLib.Variant('a{ss}', choices));
}

export function migrateUsageLevel(settings) {
    if (settings.get_boolean('usage-level-migrated'))
        return;
    const legacy = ['enable-contexts', 'click-contexts', 'multiple-contexts'];
    if (legacy.every(key => settings.get_user_value(key) === null))
        return;

    // Keep an existing multi-context session together even if ruler clicks
    // were disabled separately. Dropping active tags could close windows.
    let level = Level.INDICATOR;
    if (settings.get_boolean('enable-contexts')) {
        level = settings.get_boolean('click-contexts') ? Level.CONTROLS : Level.CONTEXTS;
        if (settings.get_boolean('multiple-contexts'))
            level = Level.MULTIPLE;
    }
    // A settings reset must restore the default on the next launch too.
    // Preserve the old switches for users who downgrade.
    if (settings.get_user_value('usage-level') !== null || settings.set_int('usage-level', level))
        settings.set_boolean('usage-level-migrated', true);
}
