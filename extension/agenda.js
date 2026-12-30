import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {ensureActorVisibleInScrollView} from 'resource:///org/gnome/shell/misc/animationUtils.js';
import {CheckBox} from 'resource:///org/gnome/shell/ui/checkBox.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as ShellEntry from 'resource:///org/gnome/shell/ui/shellEntry.js';

import {Calendar} from './calendar.js';
import {colorEvents, paintInterval} from './colors.js';
import {MAX_LENGTH, TaskStore} from './tasks.js';
import {FULL_DAY, STEP, dayKey, overlaps, parseTime, time} from './timeline.js';
import {column} from './widgets.js';

const {CENTER} = Clutter.ActorAlign;

function action(icon, name, onClick) {
    const button = new St.Button({
        child: new St.Icon({icon_name: `${icon}-symbolic`, icon_size: 16}),
        style_class: 'daycat-action',
        accessible_name: name,
        can_focus: true,
        y_align: CENTER,
    });
    button.connect('clicked', onClick);
    return button;
}

function enable(button, enabled) {
    button.reactive = button.can_focus = enabled;
    button.opacity = enabled ? 255 : 70;
}

export class Agenda {
    constructor(menu, dir, onChange, uuid) {
        this._store = new TaskStore(dir);
        this._calendar = new Calendar(dir, response => this._receive(response));
        this._menu = menu;
        this._onChange = onChange;
        this.events = [];
        this.pomodoros = [];
        const body = column('daycat-agenda');
        menu.box.add_child(body);
        body.add_child(this._header(uuid));
        this.reminderBox = column('daycat-reminder');
        this.reminderBox.hide();
        body.add_child(this.reminderBox);
        body.add_child(this._times());
        this._timeError = new St.Label({visible: false, style_class: 'daycat-time-error'});
        body.add_child(this._timeError);
        body.add_child(this._composer());

        this._rows = column('daycat-rows');
        this._scroll = new St.ScrollView({
            style_class: 'daycat-scroll',
            child: this._rows,
            hscrollbar_policy: St.PolicyType.NEVER,
            overlay_scrollbars: true,
        });
        body.add_child(this._scroll);
        this._notice = new St.BoxLayout({style_class: 'daycat-notice', visible: false});
        this._message = new St.Label({x_expand: true, y_align: CENTER});
        this._undo = new St.Button({label: 'Undo', can_focus: true, style_class: 'daycat-action'});
        this._undo.connect('clicked', () => this._restore());
        this._notice.add_child(this._message);
        this._notice.add_child(this._undo);
        body.add_child(this._notice);
    }

    destroy() {
        this._calendar.stop();
        if (this._revealId)
            global.stage.disconnect(this._revealId);
    }

    _header(uuid) {
        const bar = new St.BoxLayout({style_class: 'daycat-header'});
        const labels = column('daycat-heading');
        labels.x_expand = true;
        this._title = new St.Label({style_class: 'daycat-title'});
        this._summary = new St.Label({style_class: 'daycat-summary', opacity: 185});
        labels.add_child(this._title);
        labels.add_child(this._summary);
        bar.add_child(labels);
        this._todayButton = new St.Button({
            label: 'Today', can_focus: true, style_class: 'daycat-action', y_align: CENTER,
        });
        this._todayButton.connect('clicked', () => this._showDate(this._today));
        bar.add_child(this._todayButton);
        bar.add_child(action('go-previous', 'Previous day', () => this._showDate(this._date.add_days(-1))));
        bar.add_child(action('go-next', 'Next day', () => this._showDate(this._date.add_days(1))));
        bar.add_child(action('x-office-calendar', 'Open GNOME Calendar', () => this._openCalendar()));
        bar.add_child(action('emblem-system', 'Daycat preferences', () => this._openPreferences(uuid)));
        return bar;
    }

    _openPreferences(uuid) {
        // Shell caches hasPrefs at discovery. Ask the preferences service
        // directly so the gear also works after upgrading a running copy.
        Gio.DBus.session.call(
            'org.gnome.Shell.Extensions', '/org/gnome/Shell/Extensions',
            'org.gnome.Shell.Extensions', 'OpenExtensionPrefs',
            new GLib.Variant('(ssa{sv})', [uuid, '', {}]),
            null, Gio.DBusCallFlags.NONE, -1, null, (bus, result) => {
                try {
                    bus.call_finish(result);
                } catch (error) {
                    // GNOME 46 shares one preferences dialog across all extensions.
                    if (error.message.includes('Already showing a prefs dialog')) {
                        this._showExistingPreferences();
                        return;
                    }
                    console.error('Could not open Daycat preferences', error);
                    this._notify('Could not open Daycat preferences.');
                    return;
                }
                this._menu.close();
            });
    }

    _showExistingPreferences() {
        const window = global.get_window_actors()
            .map(actor => actor.meta_window)
            .find(win => win?.get_wm_class() === 'org.gnome.Shell.Extensions');
        if (!window) {
            this._notify('Close the open extension preferences window and try again.');
            return;
        }

        this._menu.close();
        Main.activateWindow(window);
        if (window.title !== 'Daycat')
            Main.notify('Daycat', 'Close the other extension’s preferences, then click the gear again.');
    }

    _openCalendar(event = null) {
        const args = event
            ? ['--uuid', JSON.parse(event.id).filter(Boolean).join(':')]
            : ['--date', this.day];
        try {
            Gio.Subprocess.new(['gnome-calendar', ...args], Gio.SubprocessFlags.NONE);
            this._menu.close();
        } catch {
            this._notify('Could not open GNOME Calendar.');
        }
    }

    _times() {
        const row = new St.BoxLayout({style_class: 'daycat-times'});
        const picker = (name, adjust) => {
            row.add_child(new St.Label({text: name, y_align: CENTER, opacity: 190}));
            const box = new St.BoxLayout({style_class: 'daycat-picker', x_expand: true});
            const shift = delta => {
                if (this._commitTimes())
                    adjust(delta);
            };
            const prev = action('go-previous', `${name} 15 minutes earlier`, () => shift(-STEP));
            const field = new St.Entry({
                style_class: 'daycat-time', x_expand: true, can_focus: true,
                y_align: CENTER, accessible_name: `${name} time, HH:MM`,
            });
            ShellEntry.addContextMenu(field);
            const input = field.clutter_text;
            input.set_line_alignment(Pango.Alignment.CENTER);
            input.connect('key-focus-in', () => input.set_selection(0, -1));
            input.connect('key-focus-out', () => this._commitTimes());
            input.connect('activate', () => {
                if (this._commitTimes())
                    (field === this._from.field ? this._until.field : this._entry).grab_key_focus();
            });
            const next = action('go-next', `${name} 15 minutes later`, () => shift(STEP));
            box.add_child(prev);
            box.add_child(field);
            box.add_child(next);
            row.add_child(box);
            return {prev, field, next};
        };
        this._from = picker('Start', delta => this.select(this.start + delta));
        this._until = picker('End', delta => this.select(this.start, false, this.end + delta));
        return row;
    }

    _commitTimes() {
        const start = parseTime(this._from.field.text);
        let end = parseTime(this._until.field.text, true);
        if (start !== null && start !== this.start && end === this.end)
            end = Math.min(FULL_DAY.end, start + this.end - this.start);
        if (start === null || end === null || end <= start) {
            this._timeError.text = start === null || end === null
                ? 'Enter a time like 09:30 or 0930.'
                : 'End time must be later than start time.';
            this._timeError.show();
            return false;
        }
        if (this._timeError.visible || this._from.field.text !== time(this.start) ||
            this._until.field.text !== time(this.end))
            this.select(start, false, end, false);
        return true;
    }

    _composer() {
        const row = new St.BoxLayout({style_class: 'daycat-composer'});
        this._entry = new St.Entry({
            style_class: 'daycat-entry', x_expand: true, can_focus: true, hint_text: 'Add an event…',
        });
        ShellEntry.addContextMenu(this._entry);
        this._entry.clutter_text.max_length = MAX_LENGTH;
        this._entry.clutter_text.connect('activate', () => this._submit());
        row.add_child(this._entry);
        this._submitButton = action('list-add', 'Add event', () => this._submit());
        this._submitButton.add_style_class_name('daycat-submit');
        row.add_child(this._submitButton);
        this._cancel = action('window-close', 'Cancel edit', () => this._edit(null));
        row.add_child(this._cancel);
        return row;
    }

    configure(range, palette) {
        this.range = range;
        if (!this.day) {
            this.start = range.start;
            this.end = this.start + STEP;
        }
        if (palette !== this.palette) {
            this.palette = palette;
            this.events = colorEvents(this.events, palette);
            if (this.day)
                this._render();
        } else if (this.day) {
            this._onChange();
        }
        if (this._menu.isOpen)
            this._anchor();
    }

    newDay(date) {
        const follow = !this._menu.isOpen || (this.day === dayKey(this._today) &&
            !this._entry.text && !this._editing);
        this._today = date;
        if (follow)
            this._showDate(date);
        else
            this._updateHeader();
    }

    recentContexts(callback) {
        this._calendar.send({op: 'contexts', day: dayKey(this._today)}, callback);
    }

    open(start, focusTitle = true) {
        this.start = start;
        this._anchor();
        this._showDate(this._today, focusTitle);
    }

    close() {
        if (this.day !== dayKey(this._today))
            this._showDate(this._today);
        else
            this._onChange();
    }

    _anchor() {
        const slot = this.range.quarter(this.start);
        this._menu.setSourceAlignment((slot - this.range.start + STEP / 2) / this.range.span);
    }

    _showDate(date, focusTitle = true) {
        const day = dayKey(date);
        const zone = date.get_timezone().get_identifier();
        this._date = date;
        if (this.day !== day || this._zone !== zone) {
            this.day = day;
            this._zone = zone;
            this.eventsLoaded = false;
            this.events = [];
            this.pomodoros = [];
            this._target = null;
            this._name = 'Loading calendars…';
            this._partial = false;
        }
        this._local = this._store.read(day).map(task => ({
            ...task, start: task.hour * 60, end: (task.hour + 1) * 60,
        }));
        this._notice.hide();
        this._render();
        this._scroll.vadjustment.value = 0;
        this._edit(null, focusTitle);
        this._calendar.send({op: 'watch', day});
    }

    _receive(data) {
        if (!data.day && data.error) {
            this._target = null;
            this._name = 'Calendar unavailable';
            this._partial = true;
            this._render();
            this._notify(data.error);
            return;
        }
        if (data.day !== this.day)
            return;
        if (data.pomodoros) {
            this.pomodoros = data.pomodoros;
            if (!data.events) {
                this._onChange();
                return;
            }
        }
        this._target = data.target;
        this._name = data.name ?? 'No writable default calendar';
        this._partial = data.partial;
        const done = this._store.completed(this.day);
        this.events = colorEvents(data.events, this.palette);
        this.eventsLoaded = true;
        for (const event of this.events)
            event.done = done.has(event.id);
        this._render();
        if (this._menu.isOpen && data.request)
            this._reveal(this.tasks.find(task => overlaps(task, this.start)));
    }

    select(start, fromPanel = false, end = start + this.end - this.start, focusTitle = true) {
        // The agenda can edit the full day, including events crossing a ruler edge.
        if (start < FULL_DAY.start || start >= FULL_DAY.end || end <= start)
            return;
        this.start = start;
        this.end = Math.min(end, FULL_DAY.end);
        this._timeError.hide();
        this._from.field.text = time(this.start);
        this._until.field.text = time(this.end);
        this._entry.accessible_name = `Event from ${time(start)} to ${time(this.end)}`;
        enable(this._from.prev, start >= FULL_DAY.start + STEP);
        enable(this._from.next, start < FULL_DAY.end - STEP);
        enable(this._until.prev, this.end > start + STEP);
        enable(this._until.next, this.end < FULL_DAY.end);
        if (fromPanel)
            this._anchor();
        this._highlight();
        if (this._menu.isOpen) {
            this._reveal(this.tasks.find(task => overlaps(task, start)));
            if (focusTitle)
                this._entry.grab_key_focus();
        }
        this._onChange();
    }

    _highlight() {
        this._rows.get_children().forEach((row, i) => {
            const label = row.get_first_child();
            if (overlaps(this.tasks[i], this.start))
                label.add_style_pseudo_class('selected');
            else
                label.remove_style_pseudo_class('selected');
        });
    }

    _reveal(task) {
        if (this._revealId)
            global.stage.disconnect(this._revealId);
        this._revealId = 0;
        if (!task)
            return;
        this._revealId = global.stage.connect('before-paint', () => {
            global.stage.disconnect(this._revealId);
            this._revealId = 0;
            const index = this.tasks.indexOf(task);
            if (index >= 0 && this._scroll.mapped)
                ensureActorVisibleInScrollView(this._scroll, this._rows.get_child_at_index(index));
        });
    }

    _edit(task, focusTitle = true) {
        this._editing = task;
        this._cancel.visible = !!task;
        this._submitButton.child.icon_name = task ? 'object-select-symbolic' : 'list-add-symbolic';
        this._submitButton.accessible_name = task ? 'Save changes' : 'Add event';
        this._entry.text = task?.text ?? '';
        this.select(task?.start ?? this.start, false, task?.end ?? this.start + STEP, focusTitle);
        this._entry.clutter_text.set_cursor_position(-1);
        this._updateHeader();
    }

    _submit() {
        if (!this._commitTimes()) {
            const invalidStart = parseTime(this._from.field.text) === null;
            (invalidStart ? this._from.field : this._until.field).grab_key_focus();
            return;
        }
        const text = this._entry.text.trim();
        if (!text || this._busy || !this._submitButton.reactive) {
            this._entry.grab_key_focus();
            return;
        }
        const task = this._editing;
        const command = {
            op: task?.id ? 'edit' : 'create', id: task?.id, version: task?.version,
            target: this._target, start: this.start, end: this.end, text,
        };
        this._change(command, saved => {
            this._notice.hide();
            if (task && !task.id) {
                try {
                    if (task.done) {
                        this._store.setDone(this.day, saved, true);
                        const event = this.events.find(item => item.id === saved);
                        if (event)
                            event.done = true;
                    }
                    this._saveLocal(this._local.filter(t => t !== task));
                } catch {
                    this._notify('Event saved. The local task was kept.');
                }
            }
            this._edit(null);
            this._reveal(this.tasks.find(t => t.id === saved));
        });
    }

    _change(command, success) {
        if (this._busy)
            return;
        this._busy = true;
        this._entry.clutter_text.editable = false;
        this._updateHeader();
        const day = this.day;
        this._calendar.send({...command, day}, response => {
            this._busy = false;
            this._entry.clutter_text.editable = true;
            this._updateHeader();
            if (day !== this.day)
                return;
            if (response.error)
                this._notify(response.error);
            else
                success(response.saved);
        });
    }

    get scheduleReady() {
        return this.eventsLoaded && !this._partial;
    }

    reschedule(changes, success) {
        if (this.scheduleReady)
            this._change({op: 'reschedule', changes}, success);
    }

    _saveLocal(tasks) {
        this._store.write(this.day, tasks);
        this._local = tasks;
        this._render();
    }

    _check(task) {
        try {
            if (task.id)
                this._store.setDone(this.day, task.id, !task.done);
            else
                this._store.write(this.day, this._local.map(item =>
                    item === task ? {...task, done: !task.done} : item));
            task.done = !task.done;
        } catch {
            this._notify('Could not save your checkmark.');
        }
        this._render();
    }

    _delete(task) {
        const deleted = () => {
            this._deleted = task;
            if (this._editing === task || (task.id && this._editing?.id === task.id))
                this._edit(null);
            this._notify(task.id ? 'Event deleted from Calendar' : 'Local task deleted', true);
        };
        if (task.id) {
            this._change({op: 'delete', id: task.id, version: task.version}, deleted);
        } else {
            try {
                this._saveLocal(this._local.filter(t => t !== task));
                deleted();
            } catch {
                this._notify('Could not delete the local task.');
            }
        }
    }

    _restore() {
        if (this._deleted.id)
            this._change({op: 'undo'}, () => this._notice.hide());
        else if (this._deleted) {
            try {
                this._saveLocal([...this._local, this._deleted]);
                this._notice.hide();
            } catch {
                this._notify('Could not restore the local task.', true);
            }
        }
    }

    _notify(text, undo = false) {
        this._message.text = text;
        this._undo.visible = undo;
        this._notice.show();
    }

    _updateHeader() {
        const today = this.day === dayKey(this._today);
        this._title.text = this._date.format(today ? 'Today, %b %-d' : '%a, %b %-d');
        if (this._date.get_year() !== this._today.get_year())
            this._title.text += this._date.format(', %Y');
        this._todayButton.visible = !today;
        const done = this.tasks.filter(task => task.done).length;
        const count = this.tasks.length ? `${done} of ${this.tasks.length} done` : 'No events';
        const calendar = this._editing && !this._editing.id ? `Move to ${this._name}` : this._name;
        this._summary.text = this._partial ? `${calendar} · Some calendars unavailable` : `${calendar} · ${count}`;
        enable(this._submitButton, !this._busy && !!(this._editing?.id || this._target));
    }

    _render() {
        this.intervals = this.events;
        if (!this._partial && this.day === dayKey(this._today)) {
            if (this.eventsLoaded)
                this._store.savePreview(this.day, this._zone, this.events, this.palette);
            else
                this.intervals = this._store.preview(this.day, this._zone, this.palette);
        }
        this.tasks = [...this.events, ...this._local].sort((a, b) => a.start - b.start);
        this._updateHeader();
        const focus = global.stage.get_key_focus();
        if (focus && this._rows.contains(focus))
            this._entry.grab_key_focus();
        this._rows.destroy_all_children();
        this._scroll.visible = this.tasks.length > 0;
        if (this._menu.isOpen) {
            for (const task of this.tasks)
                this._rows.add_child(this._taskRow(task));
            this._highlight();
        }
        this._onChange();
    }

    _taskRow(task) {
        const row = new St.BoxLayout({style_class: 'daycat-row'});
        const range = `${time(task.start)}–${time(task.end)}`;
        const content = column('daycat-range');
        content.add_child(new St.Label({text: range, x_align: CENTER}));
        if (task.id) {
            const strip = new St.DrawingArea({style_class: 'daycat-strip'});
            strip.connect('repaint', area => {
                const cr = area.get_context();
                try {
                    const [width, height] = area.get_surface_size();
                    const unit = St.ThemeContext.get_for_stage(global.stage).scale_factor;
                    paintInterval(cr, task, 0, 0, width, height, unit);
                } finally {
                    cr.$dispose();
                }
            });
            content.add_child(strip);
        }
        const when = new St.Button({
            child: content, accessible_name: range, style_class: 'daycat-action daycat-when',
            can_focus: true, y_align: CENTER,
        });
        when.connect('clicked', () => this.select(FULL_DAY.quarter(task.start)));
        row.add_child(when);

        const check = new CheckBox(task.id ? task.text : `Local · ${task.text}`);
        check.x_expand = true;
        check.y_align = CENTER;
        check.checked = task.done;
        check.getLabelActor().opacity = task.done ? 150 : 255;
        check.add_style_class_name('daycat-check');
        check.getLabelActor().clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        check.connect('clicked', () => this._check(task));
        row.add_child(check);
        if (task.id)
            row.add_child(action('x-office-calendar', 'Open event in Calendar', () => this._openCalendar(task)));
        // Existing personal notes only leave the local store on explicit save.
        if (task.version || !task.id) {
            row.add_child(task.id
                ? action('document-edit', 'Edit event', () => this._edit(task))
                : action('x-office-calendar', 'Move to GNOME Calendar', () => this._edit(task)));
            row.add_child(action('edit-delete', 'Delete', () => this._delete(task)));
        }
        for (const button of row.get_children()) {
            button.connect('key-focus-in', () =>
                ensureActorVisibleInScrollView(this._scroll, row));
        }
        return row;
    }
}
