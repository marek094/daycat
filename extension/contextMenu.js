import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {ensureActorVisibleInScrollView} from 'resource:///org/gnome/shell/misc/animationUtils.js';
import {CheckBox} from 'resource:///org/gnome/shell/ui/checkBox.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {swatch, tagGradient} from './colors.js';
import {contextKeys, contextLabel, NO_CONTEXT} from './contexts.js';
import {column} from './widgets.js';
import {WINDOWKEEP, saveMarkedWindows, windowKeepAvailable} from './windowkeep.js';

const {CENTER} = Clutter.ActorAlign;
export const color = (key, palette) => '#' + swatch(tagGradient(key, palette)).toString(16).padStart(6, '0');

function popup(button) {
    const menu = new PopupMenu.PopupMenu(button, 0.5, St.Side.TOP);
    Main.uiGroup.add_child(menu.actor);
    menu.actor.hide();
    new PopupMenu.PopupMenuManager(button).addMenu(menu);
    Main.overview.connectObject('hiding', () => menu.close(), menu.actor);
    return menu;
}

function dot(tag, agenda) {
    return new St.Widget({
        style_class: 'daycat-context-dot', y_align: CENTER,
        style: `background-color: ${color(tag.key, agenda.palette)};`,
    });
}

// Render already known tags immediately. A response for a closed menu must
// never replace a newer list or move keyboard focus away from an existing row.
function tagList(menu, agenda, choices, makeRow) {
    const status = new St.Label({style_class: 'daycat-context-status'});
    const rows = column();
    const scroll = new St.ScrollView({
        style_class: 'daycat-context-list', child: rows,
        hscrollbar_policy: St.PolicyType.NEVER, overlay_scrollbars: true,
    });
    menu.box.add_child(status);
    menu.box.add_child(scroll);
    let request = 0;
    menu.connect('open-state-changed', (_menu, open) => {
        const id = ++request;
        if (!open)
            return;
        rows.destroy_all_children();
        const seen = new Set();
        const append = tags => {
            for (const tag of tags) {
                if (seen.has(tag.key))
                    continue;
                seen.add(tag.key);
                const row = makeRow(tag);
                row.add_style_class_name('daycat-context-choice');
                row.connect('key-focus-in', () => ensureActorVisibleInScrollView(scroll, row));
                rows.add_child(row);
            }
        };
        append(choices([]));
        scroll.vadjustment.value = 0;
        status.text = 'Loading calendar tags…';
        agenda.recentContexts(({contexts = [], partial, error}) => {
            if (!menu.isOpen || id !== request)
                return;
            append(choices(contexts));
            status.text = error || partial ? 'Some calendars are unavailable' :
                seen.size ? 'Last 30 days' : 'No tags in the last 30 days';
        });
    });
}

function tagCheck(tag, agenda, checked, now = false) {
    const check = new CheckBox(tag.label);
    check.checked = checked;
    const label = check.getLabelActor();
    label.x_expand = true;
    label.clutter_text.line_wrap = false;
    label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    if (now)
        check.child.add_child(new St.Label({text: 'Now', y_align: CENTER, opacity: 175}));
    check.child.add_child(dot(tag, agenda));
    return check;
}

export function contextMenu(button, window, current, marks, agenda, refresh, multiple) {
    const menu = popup(button);
    menu.box.add_child(new St.Label({text: 'Window contexts', style_class: 'daycat-context-heading'}));
    tagList(menu, agenda, recent => marks.choices(window, current, recent, multiple), tag => {
        const now = contextKeys(current).includes(tag.key);
        const check = tagCheck(tag, agenda, marks.has(window, tag.key), now);
        check.connect('clicked', () => {
            marks.toggle(window, tag);
            refresh();
        });
        return check;
    });
    menu.connect('open-state-changed', refresh);
    // Release the pointer while Shell can still deliver leave events.
    window.connectObject('unmanaging', () => menu.close(), menu.actor);
    return menu;
}

// List dates only. Read the actual saved windows after an explicit choice.
function recoveryMenu(menu, store, recover, cancel) {
    const item = new PopupMenu.PopupSubMenuMenuItem('Recover earlier session', false);
    menu.addMenuItem(item);
    item.visible = false;
    store.history().then(sessions => {
        if (cancel.is_cancelled() || !sessions.length)
            return;
        item.visible = true;
        for (const {name, date} of sessions) {
            const label = date.to_local().format('Restore · %x %X');
            item.menu.addAction(label, async () => {
                menu.close();
                if (!windowKeepAvailable(Main.extensionManager.lookup(WINDOWKEEP))) {
                    Main.notify('Daycat window recovery', 'Enable WindowKeep to reopen saved windows.');
                    return;
                }
                try {
                    await recover(name);
                } catch (error) {
                    if (!cancel.is_cancelled())
                        Main.notifyError('Daycat could not recover windows', error.message);
                }
            });
        }
    }).catch(() => {
        if (!cancel.is_cancelled())
            Main.notifyError('Daycat window recovery', 'Could not list earlier sessions.');
    });
}

export class ContextPicker {
    constructor(owner, selection, marks, agenda, select, store, recover) {
        this._selection = selection;
        this._marks = marks;
        this._cancel = new Gio.Cancellable();
        const content = new St.BoxLayout({style_class: 'daycat-context-content'});
        content.add_child(new St.Label({text: '🐈', style_class: 'daycat-context-emoji', y_align: CENTER}));
        this._title = new St.Label({y_align: CENTER});
        content.add_child(this._title);
        this._calendar = new St.Icon({icon_name: 'x-office-calendar-symbolic', y_align: CENTER});
        content.add_child(this._calendar);
        content.add_child(new St.Icon({icon_name: 'pan-down-symbolic', y_align: CENTER}));
        const button = new St.Button({
            can_focus: true, child: content, style_class: 'daycat-context daycat-context-picker',
        });
        this._button = button;
        Main.layoutManager.overviewGroup.add_child(button);
        const menu = popup(button);
        this._menu = menu;
        const choose = tag => {
            menu.close();
            select(tag);
        };
        this._follow = menu.addAction('Follow calendar', () => choose(null), 'x-office-calendar-symbolic');
        this._none = menu.addAction(NO_CONTEXT.label, () => choose(NO_CONTEXT), 'view-reveal-symbolic');
        this._checks = new Map();
        const choices = recent => marks.choices(null, selection.current, [...agenda.events, ...recent], selection.multiple);
        tagList(menu, agenda, choices, tag => {
            if (selection.multiple) {
                const active = contextKeys(selection.current).includes(tag.key);
                const check = tagCheck(tag, agenda, active);
                this._checks.set(tag.key, check);
                check.connect('clicked', () => select(tag, 'check'));
                return check;
            }
            const row = new PopupMenu.PopupMenuItem(tag.label);
            row.label.x_expand = true;
            row.label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            const swatch = dot(tag, agenda);
            row.insert_child_at_index(swatch, 0);
            row.set_child_above_sibling(row.label, swatch);
            if (tag.key === selection.manual?.key)
                row.setOrnament(PopupMenu.Ornament.CHECK);
            row.connect('activate', () => choose(tag));
            return row;
        });
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._save = menu.addAction('Save marked windows', () => this._saveLayout(), 'document-save-symbolic');
        if (store)
            recoveryMenu(menu, store, recover, this._cancel);
        menu.connect('open-state-changed', (_menu, open) => {
            if (open)
                this.update();
            else
                this._checks.clear();
        });
        button.connect('clicked', () => menu.toggle());
        button.connect('destroy', () => {
            this._cancel.cancel();
            menu.destroy();
        });
        owner.connectObject('destroy', () => button.destroy(), button);
        const place = () => this._place();
        button.connect('notify::allocation', place);
        Main.overview.searchEntry.connectObject('notify::allocation', place, button);
        Main.overview.searchEntry.get_parent().connectObject('notify::allocation', place, button);
        Main.overview.connectObject('shown', place, button);
        this.update();
    }

    _place() {
        const entry = Main.overview.searchEntry;
        if (!entry.mapped)
            return;
        const [x, y] = entry.get_transformed_position();
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const room = (x - Main.layoutManager.primaryMonitor.x) / scale;
        this._title.visible = room >= 160;
        const style = `max-width: ${Math.max(40, Math.min(196, Math.floor(room) - 120))}px;`;
        if (this._title.style !== style)
            this._title.style = style;
        this._button.translation_x = Math.round(x - 12 * scale - this._button.width);
        this._button.translation_y = Math.round(y + (entry.height - this._button.height) / 2);
    }

    close() {
        this._menu.close();
    }

    update() {
        const {current, manual, following} = this._selection;
        this._title.text = contextLabel(this._selection.target) ?? 'Contexts';
        this._calendar.visible = following && !!current;
        this._button.accessible_name = `Daycat context, ${contextLabel(current) ?? 'none'}, ${following ? 'follow calendar' : 'manual'}`;
        if (this._menu.isOpen) {
            this._follow.setOrnament(following ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
            this._none.setOrnament(manual === NO_CONTEXT ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
            const active = new Set(contextKeys(current));
            for (const [key, check] of this._checks)
                check.checked = active.has(key);
            this._updateSave();
        }
    }

    _updateSave() {
        const count = this._marks.members(this._selection.current).size;
        const available = windowKeepAvailable(Main.extensionManager.lookup(WINDOWKEEP));
        this._save.label.text = available ? `Save marked windows (${count})` : 'Enable WindowKeep to save';
        this._save.setSensitive(available && count > 0 && !this._saving);
    }

    async _saveLayout() {
        if (this._saving)
            return;
        this._saving = true;
        try {
            await saveMarkedWindows(Main.extensionManager.lookup(WINDOWKEEP),
                this._marks, this._selection.current, this._cancel);
        } catch (error) {
            if (!this._cancel.is_cancelled())
                Main.notifyError('Daycat could not save the layout', error.message);
        } finally {
            this._saving = false;
            if (!this._cancel.is_cancelled() && this._menu.isOpen)
                this._updateSave();
        }
    }
}
