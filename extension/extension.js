import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GnomeDesktop from 'gi://GnomeDesktop';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {Agenda} from './agenda.js';
import {TaskStore} from './tasks.js';
import {Ruler} from './ruler.js';
import {dayKey, hourAt, hourWidth, position} from './timeline.js';

export default class Daycat extends Extension {
    enable() {
        this._store = new TaskStore(this.dir);
        this._button = new PanelMenu.Button(0.5, 'Daycat');
        this._button.add_style_class_name('daycat-button');
        this._ruler = new Ruler();
        this._button.add_child(this._ruler.actor);
        this._button.connect('motion-event', (_actor, event) => {
            this._ruler.hover(this._hourAt(event));
            return Clutter.EVENT_PROPAGATE;
        });
        this._button.connect('leave-event', () => {
            this._ruler.hover(null);
            return Clutter.EVENT_PROPAGATE;
        });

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
        this._clock = new GnomeDesktop.WallClock({time_only: true, force_seconds: true});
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
        const ruler = this._ruler.actor;
        const [ok, localX, localY] = ruler.transform_stage_point(x, y);
        if (!ok || localY < 0 || localY >= ruler.height || localX < 0 || localX >= ruler.width)
            return null;
        const length = ruler.width - this._theme.scale_factor;
        return hourAt(Math.min(localX, length), length);
    }

    _resize() {
        const scale = this._theme.scale_factor;
        const width = (Main.layoutManager.primaryMonitor?.width ?? 1920) / scale;
        this._ruler.resize(hourWidth(width), scale);
        this._tick();
    }

    _tick() {
        const date = GLib.DateTime.new_now_local();
        const previous = this._now;
        this._now = position(date.get_hour(), date.get_minute(), date.get_second());
        this._ruler.setTime(this._now);
        const day = dayKey(date);
        if (day !== this._day) {
            this._day = day;
            this._tasks = this._store.read(day);
            this._agenda.newDay(date);
        } else if (previous?.hour === this._now.hour && previous.resting === this._now.resting) {
            return;
        }
        this._refresh();
    }

    _refresh() {
        const agenda = this._agenda;
        if (agenda.day === this._day)
            this._tasks = agenda.tasks;
        this._ruler.update(this._tasks, this._button.menu.isOpen ? agenda.hour : null);
        const remaining = this._tasks.filter(task => !task.done).length;
        this._button.accessible_name = `Daycat, ${remaining} tasks remaining today`;
    }

    disable() {
        this._button.destroy();
        this._button = this._ruler = null;
        this._theme = this._clock = this._agenda = this._store = null;
        this._tasks = this._day = this._now = null;
    }
}
