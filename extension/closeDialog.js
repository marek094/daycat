import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import {ensureActorVisibleInScrollView} from 'resource:///org/gnome/shell/misc/animationUtils.js';
import {CheckBox} from 'resource:///org/gnome/shell/ui/checkBox.js';
import {MessageDialogContent} from 'resource:///org/gnome/shell/ui/dialog.js';
import {ModalDialog} from 'resource:///org/gnome/shell/ui/modalDialog.js';

import {closeChoice, rememberCloseChoice} from './usage.js';
import {column} from './widgets.js';

// Shared windows always need an explicit target. Never infer permission
// to close several contexts from a preference saved for a single window.
function contextChecks(dialog, tags, update) {
    const rows = column('daycat-close-options');
    const scroll = new St.ScrollView({
        child: rows, style: 'max-height: 9em;',
        hscrollbar_policy: St.PolicyType.NEVER, overlay_scrollbars: true,
    });
    dialog.contentLayout.add_child(scroll);
    const checks = tags.map(({label}) => {
        const check = new CheckBox(label);
        const text = check.getLabelActor().clutter_text;
        text.line_wrap = false;
        text.ellipsize = Pango.EllipsizeMode.END;
        check.connect('key-focus-in', () => ensureActorVisibleInScrollView(scroll, check));
        check.connect('clicked', update);
        rows.add_child(check);
        return check;
    });
    dialog.setInitialKeyFocus(checks[0]);
    return () => tags.filter((_, i) => checks[i].checked).map(tag => tag.key);
}

function rememberChecks(dialog) {
    const options = column('daycat-close-options');
    const here = new CheckBox('Don’t ask again for this context');
    const all = new CheckBox('Don’t ask again for any context');
    here.connect('clicked', () => all.checked = false);
    all.connect('clicked', () => here.checked = false);
    options.add_child(here);
    options.add_child(all);
    dialog.contentLayout.add_child(options);
    return () => here.checked ? 'here' : all.checked ? 'all' : null;
}

function question({tags, window, appId, reopen}, reply) {
    const dialog = new ModalDialog();
    const shared = tags.length > 1;
    const app = window ? Shell.WindowTracker.get_default().get_window_app(window) :
        appId && Shell.AppSystem.get_default().lookup_app(appId);
    const name = app ? `${app.get_name()} window` : 'window';
    const title = window ? `Close ${name}?` : app ? `${name} closed` : 'Window closed';
    const label = tags[0].label.replace(/^(.{45}).{4,}$/u, '$1…');
    const choices = shared
        ? 'Choose which contexts to update.'
        : `Remove this window from “${label}” or close the context?`;
    const detail = window || appId ? 'Closing a context keeps this window marked for next time.' :
        'Daycat has no saved layout to reopen this window.';
    dialog.contentLayout.add_child(new MessageDialogContent({
        title, description: `${choices}\n${detail}`,
    }));

    const remember = window && !shared ? rememberChecks(dialog) : () => null;
    let selected = () => [tags[0].key];
    const answer = action => {
        const keys = selected();
        if (keys.length)
            reply(action, keys, remember());
    };
    // Cancel and undo are one-time actions, even with a remember box checked.
    dialog.addButton({
        label: window ? 'Don’t close' : reopen ? 'Reopen window' : 'Dismiss',
        action: () => reply(reopen ? 'reopen' : null),
    });
    const remove = dialog.addButton({label: 'Remove window', action: () => answer('remove')});
    const close = dialog.addButton({label: 'Close context', action: () => answer('close')});
    if (shared) {
        const update = () => {
            const count = selected().length;
            remove.reactive = close.reactive = count > 0;
            close.label = count > 1 ? 'Close contexts' : 'Close context';
        };
        selected = contextChecks(dialog, tags, update);
        update();
    }
    // Escape dismisses the question without closing or launching anything.
    dialog.connect('key-press-event', (_actor, event) => {
        if (event.get_key_symbol() !== Clutter.KEY_Escape)
            return Clutter.EVENT_PROPAGATE;
        reply(null);
        return Clutter.EVENT_STOP;
    });
    return dialog;
}

function closeFocusedWindow(_display, window, event) {
    if (window?.can_close())
        window.delete(event.get_time());
}

// An app can quit several windows in one go. Leave the compositor's
// unmanaged signal before taking a modal grab and show one question at a time.
export class CloseDialogs {
    constructor(settings, switcher, closeContexts) {
        this._settings = settings;
        this._switcher = switcher;
        this._closeContexts = closeContexts;
        this._queue = [];

        // The overview, window menu and Dash to Panel use Meta.Window.delete.
        // Leave unmarked windows, shutdown and Daycat's own requests alone.
        this._hooks = new InjectionManager();
        this._hooks.overrideMethod(Meta.Window.prototype, 'delete', original => function (timestamp) {
            return switcher.requestClose(this, () => original.call(this, timestamp));
        });
        this._focus = global.display.connect('notify::focus-window', () => this.syncShortcut());
        this.syncShortcut();
    }

    // Mutter handles the close shortcut outside of Shell JS. Follow its
    // configured binding only while an eligible marked window has focus.
    syncShortcut() {
        const needed = this._switcher.canAskBeforeClose(global.display.focus_window);
        if (needed === !!this._shortcut)
            return;
        this._shortcut = Meta.keybindings_set_custom_handler('close', needed ? closeFocusedWindow : null) && needed;
    }

    enqueue(request) {
        // Keep the visible request at the front so key repeat can't queue it again.
        if (request.window && this._queue.some(item => item.window === request.window))
            return;
        this._queue.push(request);
        this._next();
    }

    _next() {
        if (this._dialog || this._idle || !this._queue.length)
            return;
        this._idle = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._idle = 0;
            this._ask(this._queue[0]);
            return GLib.SOURCE_REMOVE;
        });
    }

    _ask(request) {
        const {tags, window} = request;
        const reply = (action, keys, remember) => {
            if (this._queue[0] !== request)
                return; // Already answered or canceled by a context change.
            this._queue.shift();
            this._dialog?.close();
            this._dialog = null;
            if (remember)
                rememberCloseChoice(this._settings, remember === 'here' ? keys[0] : null, action);
            if (action === 'remove')
                request.remove(keys);
            else if (action === 'close')
                this._closeContexts(keys);
            else if (action === 'reopen')
                request.reopen();
            this._next();
        };
        if (window && !window.get_compositor_private())
            return reply();
        // Only a deferred close with a single target may use a saved choice.
        const saved = window && tags.length === 1 && closeChoice(this._settings, tags[0].key);
        if (saved)
            return reply(saved, [tags[0].key]);

        const dialog = this._dialog = question(request, reply);
        window?.connectObject('unmanaged', () => reply(), dialog);
        if (!dialog.open()) {
            this._dialog = null;
            dialog.destroy();
            reply();
        }
    }

    cancel() {
        this._queue.length = 0;
        if (this._idle)
            GLib.Source.remove(this._idle);
        this._idle = 0;
        this._dialog?.close();
        this._dialog = null;
    }

    destroy() {
        this.cancel();
        global.display.disconnect(this._focus);
        if (this._shortcut)
            Meta.keybindings_set_custom_handler('close', null);
        this._hooks.clear();
    }
}
