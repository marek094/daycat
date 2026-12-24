import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {ensureActorVisibleInScrollView} from 'resource:///org/gnome/shell/misc/animationUtils.js';
import {CheckBox} from 'resource:///org/gnome/shell/ui/checkBox.js';
import * as ShellEntry from 'resource:///org/gnome/shell/ui/shellEntry.js';

import {MAX_LENGTH} from './tasks.js';
import {FIRST, HOURS, LAST, dayKey, digits} from './timeline.js';

const {CENTER} = Clutter.ActorAlign;
const time = hour => `${digits(hour)}:00`;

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

function column(styleClass) {
    return new St.BoxLayout({style_class: styleClass, orientation: Clutter.Orientation.VERTICAL});
}

export class Agenda {
    constructor(menu, store, onChange) {
        this._store = store;
        this._menu = menu;
        this._onChange = onChange;
        const body = column('daycat-agenda');
        menu.box.add_child(body);
        body.add_child(this._header());
        body.add_child(this._composer());

        this._rows = column('daycat-rows');
        this._scroll = new St.ScrollView({
            style_class: 'daycat-scroll',
            child: this._rows,
            hscrollbar_policy: St.PolicyType.NEVER,
            overlay_scrollbars: true,
        });
        body.add_child(this._scroll);
        this._scroll.connect('destroy', () => {
            if (this._revealId)
                global.stage.disconnect(this._revealId);
        });
        this._notice = new St.BoxLayout({style_class: 'daycat-notice', visible: false});
        this._message = new St.Label({x_expand: true, y_align: CENTER});
        this._undo = new St.Button({label: 'Undo', can_focus: true, style_class: 'daycat-action'});
        this._undo.connect('clicked', () => this._save([...this.tasks, this._deleted]));
        this._notice.add_child(this._message);
        this._notice.add_child(this._undo);
        body.add_child(this._notice);
    }

    _header() {
        const bar = new St.BoxLayout({style_class: 'daycat-header'});
        const labels = column('daycat-heading');
        labels.x_expand = true;
        this._title = new St.Label({style_class: 'daycat-title'});
        this._summary = new St.Label({style_class: 'daycat-summary', opacity: 180});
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
        return bar;
    }

    _composer() {
        const row = new St.BoxLayout({style_class: 'daycat-composer'});
        const picker = new St.BoxLayout({style_class: 'daycat-picker'});
        this._earlier = action('go-previous', 'Earlier hour', () => this.selectHour(this.hour - 1));
        this._later = action('go-next', 'Later hour', () => this.selectHour(this.hour + 1));
        this._time = new St.Label({style_class: 'daycat-time', y_align: CENTER});
        picker.add_child(this._earlier);
        picker.add_child(this._time);
        picker.add_child(this._later);
        row.add_child(picker);

        this._entry = new St.Entry({
            style_class: 'daycat-entry', x_expand: true, can_focus: true, hint_text: 'Add a task…',
        });
        ShellEntry.addContextMenu(this._entry);
        this._entry.clutter_text.max_length = MAX_LENGTH;
        this._entry.clutter_text.connect('activate', () => this._submit());
        row.add_child(this._entry);
        this._submitButton = action('list-add', 'Add task', () => this._submit());
        this._submitButton.add_style_class_name('daycat-submit');
        row.add_child(this._submitButton);
        this._cancel = action('window-close', 'Cancel edit', () => this._edit(null));
        row.add_child(this._cancel);
        return row;
    }

    newDay(date) {
        const follow = this._menu.isOpen && this.day === dayKey(this._today);
        this._today = date;
        if (follow && !this._entry.text && !this._editing)
            this._showDate(date);
        else if (this._menu.isOpen)
            this._updateHeader();
    }

    open(hour) {
        this.hour = hour;
        this._anchor(hour);
        this._showDate(this._today);
    }

    _anchor(hour) {
        this._menu.setSourceAlignment((hour - FIRST + 0.5) / HOURS.length);
    }

    _showDate(date) {
        this._date = date;
        this.day = dayKey(date);
        this.tasks = this._store.read(this.day);
        this._notice.hide();
        this._render();
        this._scroll.vadjustment.value = 0;
        this._edit(null);
    }

    selectHour(hour, fromPanel = false) {
        if (hour < FIRST || hour > LAST)
            return;
        this.hour = hour;
        this._time.text = time(hour);
        this._entry.accessible_name = `Task at ${time(hour)}`;
        for (const [button, enabled] of [[this._earlier, hour > FIRST], [this._later, hour < LAST]]) {
            button.reactive = button.can_focus = enabled;
            button.opacity = enabled ? 255 : 70;
        }
        // Keep the popup still when using its own previous/next buttons.
        if (fromPanel)
            this._anchor(hour);
        this._highlightHour();
        this._reveal(this.tasks.find(task => task.hour === hour));
        this._entry.grab_key_focus();
        this._onChange();
    }

    _highlightHour() {
        this._rows.get_children().forEach((row, i) => {
            const label = row.get_first_child();
            if (this.tasks[i].hour === this.hour)
                label.add_style_pseudo_class('selected');
            else
                label.remove_style_pseudo_class('selected');
        });
    }

    _reveal(task) {
        // The popup and the new rows both need their final allocations.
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

    _edit(task) {
        this._editing = task;
        this._cancel.visible = !!task;
        this._submitButton.child.icon_name = task ? 'object-select-symbolic' : 'list-add-symbolic';
        this._submitButton.accessible_name = task ? 'Save changes' : 'Add task';
        this._entry.text = task?.text ?? '';
        this.selectHour(task?.hour ?? this.hour);
        this._entry.clutter_text.set_cursor_position(-1);
    }

    _submit() {
        const text = this._entry.text.trim();
        if (!text) {
            this._entry.grab_key_focus();
            return;
        }
        const task = {hour: this.hour, text, done: this._editing?.done ?? false};
        const tasks = this._editing
            ? this.tasks.map(item => item === this._editing ? task : item)
            : [...this.tasks, task];
        if (this._save(tasks)) {
            this._edit(null);
            this._reveal(task);
        }
    }

    _save(tasks, deleted = null) {
        tasks.sort((a, b) => a.hour - b.hour);
        try {
            this._store.write(this.day, tasks);
        } catch (error) {
            console.error('Daycat failed to save tasks', error);
            this._message.text = 'Could not save your changes.';
            this._undo.hide();
            this._notice.show();
            this._render();
            return false;
        }
        this.tasks = tasks;
        this._deleted = deleted;
        this._message.text = 'Task deleted';
        this._undo.show();
        this._notice.visible = !!deleted;
        this._render();
        this._onChange();
        return true;
    }

    _updateHeader() {
        const today = this.day === dayKey(this._today);
        this._title.text = this._date.format(today ? 'Today, %b %-d' : '%a, %b %-d');
        if (this._date.get_year() !== this._today.get_year())
            this._title.text += this._date.format(', %Y');
        this._todayButton.visible = !today;
        const done = this.tasks.filter(task => task.done).length;
        this._summary.text = this.tasks.length
            ? `${done} of ${this.tasks.length} completed`
            : 'No tasks yet';
    }

    _render() {
        this._updateHeader();
        const focus = global.stage.get_key_focus();
        if (focus && this._rows.contains(focus))
            this._entry.grab_key_focus();
        this._rows.destroy_all_children();
        this._scroll.visible = this.tasks.length > 0;
        for (const task of this.tasks)
            this._rows.add_child(this._taskRow(task));
        this._highlightHour();
    }

    _taskRow(task) {
        const row = new St.BoxLayout({style_class: 'daycat-row'});
        const when = new St.Button({
            label: time(task.hour), style_class: 'daycat-action daycat-when',
            can_focus: true, y_align: CENTER,
        });
        when.connect('clicked', () => this.selectHour(task.hour));
        row.add_child(when);

        const check = new CheckBox(task.text);
        check.x_expand = true;
        check.y_align = CENTER;
        check.checked = task.done;
        check.getLabelActor().opacity = task.done ? 150 : 255;
        check.add_style_class_name('daycat-check');
        check.getLabelActor().clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        check.connect('clicked', () => {
            const changed = {...task, done: !task.done};
            if (this._save(this.tasks.map(item => item === task ? changed : item)) &&
                this._editing === task)
                this._editing = changed;
        });
        row.add_child(check);
        row.add_child(action('document-edit', 'Edit task', () => this._edit(task)));
        row.add_child(action('edit-delete', 'Delete task', () => {
            if (this._save(this.tasks.filter(item => item !== task), task) &&
                this._editing === task)
                this._edit(null);
        }));
        for (const button of row.get_children()) {
            button.connect('key-focus-in', () =>
                ensureActorVisibleInScrollView(this._scroll, row));
        }
        return row;
    }
}
