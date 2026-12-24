import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GnomeDesktop from 'gi://GnomeDesktop';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {Agenda} from './agenda.js';
import {TaskStore} from './tasks.js';
import {HOURS, cellWidth, dayKey, digits, hourStatus, position} from './timeline.js';

const {START, CENTER, END} = Clutter.ActorAlign;

function makeCell(hour) {
    const box = new St.Widget({
        layout_manager: new Clutter.BinLayout(),
        style_class: 'daycat-cell',
        reactive: true,
        track_hover: true,
        y_align: CENTER,
    });
    const number = new St.Label({
        text: digits(hour), style_class: 'daycat-number', x_align: CENTER, y_align: CENTER,
        x_expand: true, y_expand: true,
    });
    const marker = new St.Widget({x_expand: true, y_expand: true, x_align: CENTER, y_align: END});
    box.add_child(number);
    box.add_child(marker);
    return {box, number, marker, hour};
}

export default class Daycat extends Extension {
    enable() {
        this._store = new TaskStore(this.dir);
        this._button = new PanelMenu.Button(0.5, 'Daycat');
        this._button.add_style_class_name('daycat-button');
        this._strip = new St.BoxLayout({style_class: 'daycat-strip'});
        this._strip.set_text_direction(Clutter.TextDirection.LTR);
        this._button.add_child(this._strip);
        this._cells = HOURS.map(makeCell);
        for (const cell of this._cells)
            this._strip.add_child(cell.box);

        this._cat = new St.Label({
            text: '🐈', style_class: 'daycat-cat', x_align: START, y_align: CENTER,
            x_expand: true, y_expand: true,
        });
        // The walking cat glyph faces left in Noto Color Emoji.
        this._cat.set_pivot_point(0.5, 0.5);
        this._cat.scale_x = -1;

        const {menu} = this._button;
        this._agenda = new Agenda(menu, this._store, () => this._refresh());
        // Handle a different hour before the panel's menu manager dismisses
        // the popup on an outside click.
        menu.actor.connect('captured-event', (_actor, event) => {
            if (event.type() === Clutter.EventType.BUTTON_PRESS ||
                event.type() === Clutter.EventType.TOUCH_BEGIN) {
                const hour = this._hourAt(event);
                if (hour !== null && hour !== this._agenda.hour) {
                    this._agenda.selectHour(hour, true);
                    return Clutter.EVENT_STOP;
                }
            }
            return Clutter.EVENT_PROPAGATE;
        });
        this._clock = new GnomeDesktop.WallClock({time_only: true});
        this._clock.connectObject('notify::clock', () => this._tick(), this._button);
        this._theme = St.ThemeContext.get_for_stage(global.stage);
        this._theme.connectObject('notify::scale-factor', () => this._resize(), this._button);
        Main.layoutManager.connectObject('monitors-changed', () => this._resize(), this._button);

        this._resize();
        Main.panel.addToStatusArea(this.uuid, this._button, 0, 'center');
        // Focus the entry after the panel menu manager has grabbed the keyboard.
        menu.connect('open-state-changed', (_menu, open) => {
            if (open) {
                const event = Clutter.get_current_event();
                this._agenda.open(this._hourAt(event) ?? this._now.hour);
            } else {
                this._refresh();
            }
        });
    }

    _hourAt(event) {
        if (!event || event.type() === Clutter.EventType.KEY_PRESS)
            return null;
        const [x, y] = event.get_coords();
        const [ok, localX, localY] = this._strip.transform_stage_point(x, y);
        if (!ok || localY < 0 || localY >= this._strip.height ||
            localX < 0 || localX >= this._strip.width)
            return null;
        return HOURS[Math.floor(localX / this._strip.width * HOURS.length)];
    }

    _resize() {
        const monitor = Main.layoutManager.primaryMonitor;
        this._width = cellWidth((monitor?.width ?? 1920) / this._theme.scale_factor);
        for (const {box} of this._cells)
            box.style = `width: ${this._width}px;`;
        this._tick(true);
    }

    _tick(force = false) {
        const date = GLib.DateTime.new_now_local();
        const minute = date.format('%Y-%m-%d %H:%M');
        if (!force && minute === this._minute)
            return;
        this._minute = minute;
        this._now = position(date.get_hour(), date.get_minute());
        const day = dayKey(date);
        if (day !== this._day) {
            this._day = day;
            this._tasks = this._store.read(day);
            this._agenda.newDay(date);
        }
        this._refresh();
    }

    _refresh() {
        const {hour, resting, fraction} = this._now;
        const agenda = this._agenda;
        if (agenda.day === this._day)
            this._tasks = agenda.tasks;
        const selected = this._button.menu.isOpen ? agenda.hour : null;
        const compact = this._width < 44;
        for (const cell of this._cells) {
            const here = cell.hour === hour;
            const status = hourStatus(this._tasks, cell.hour);
            const classes = ['daycat-cell'];
            if (here)
                classes.push(resting ? 'daycat-resting' : 'daycat-current');
            else if (cell.hour < hour)
                classes.push('daycat-past');
            if (cell.hour === selected)
                classes.push('daycat-selected');
            cell.box.style_class = classes.join(' ');
            cell.number.visible = !here || !compact;
            cell.number.x_align = here ? START : CENTER;
            cell.marker.visible = !!status;
            cell.marker.x_align = here && !compact ? START : CENTER;
            cell.marker.style_class = `daycat-mark daycat-${status}`;
            if (here && !compact)
                cell.marker.add_style_class_name('daycat-offset');
            if (here && this._cat.get_parent() !== cell.box) {
                this._cat.get_parent()?.remove_child(this._cat);
                cell.box.add_child(this._cat);
            }
        }
        const start = compact ? 2 : 23;
        const travel = Math.max(0, this._width - start - 22);
        this._cat.translation_x = Math.round((start + travel * fraction) * this._theme.scale_factor);
        this._cat.opacity = resting ? 155 : 255;
        const remaining = this._tasks.filter(task => !task.done).length;
        this._button.accessible_name = `Daycat, ${remaining} tasks remaining today`;
    }

    disable() {
        this._button.destroy();
        this._button = this._strip = this._cells = this._cat = null;
        this._theme = this._clock = this._agenda = this._store = null;
        this._tasks = this._day = this._minute = null;
    }
}
