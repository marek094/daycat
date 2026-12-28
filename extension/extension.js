import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GnomeDesktop from 'gi://GnomeDesktop';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {Agenda} from './agenda.js';
import {PALETTES} from './colors.js';
import {PanelFit} from './fit.js';
import {WindowContexts} from './overview.js';
import {Ruler} from './ruler.js';
import {TimeRange, dayKey} from './timeline.js';
import {discoverWindowKeep} from './windowkeep.js';

export default class Daycat extends Extension {
    enable() {
        this._button = new PanelMenu.Button(0.5, 'Daycat');
        this._button.add_style_class_name('daycat-button');
        // A live upgrade can still have the previous version's metadata.
        const settings = this.getSettings('org.gnome.shell.extensions.daycat.preferences');
        this._ruler = new Ruler(settings);
        this._button.add_child(this._ruler.actor);
        this._button.connect('motion-event', (_actor, event) => {
            this._ruler.hover(this._slotAt(event));
            return Clutter.EVENT_PROPAGATE;
        });
        this._button.connect('leave-event', () => {
            this._ruler.hover(null);
            return Clutter.EVENT_PROPAGATE;
        });

        const {menu} = this._button;
        this._agenda = new Agenda(menu, this.dir, () => this._refresh(), this.uuid);
        this._contexts = new WindowContexts(this._button, this._agenda);
        // Capture a new quarter before the menu manager handles outside clicks.
        menu.actor.connect('captured-event', (_actor, event) => {
            if (event.type() === Clutter.EventType.BUTTON_PRESS ||
                event.type() === Clutter.EventType.TOUCH_BEGIN) {
                const slot = this._slotAt(event);
                if (slot !== null && slot !== this._agenda.start) {
                    this._agenda.select(slot, true);
                    return Clutter.EVENT_STOP;
                }
            }
            return Clutter.EVENT_PROPAGATE;
        });
        this._fit = new PanelFit(this._button, this._ruler);
        this._clock = new GnomeDesktop.WallClock({time_only: true, force_seconds: true});
        this._clock.connectObject('notify::clock', () => this._tick(), this._button);
        Main.panel.addToStatusArea(this.uuid, this._button, 0, 'center');
        const configure = () => {
            this._range = new TimeRange(settings.get_int('start-hour'), settings.get_int('end-hour'));
            this._ruler.hover(null);
            this._agenda.configure(this._range, PALETTES[settings.get_string('palette')]);
            this._tick();
        };
        settings.connectObject('changed::start-hour', configure, 'changed::end-hour', configure,
            'changed::palette', configure, this._button);
        configure();
        discoverWindowKeep(Main.extensionManager).catch(error =>
            console.error('Daycat could not load WindowKeep', error));
        // Wait for the panel menu manager to grab the keyboard before focusing.
        menu.connect('open-state-changed', (_menu, open) => {
            if (open)
                this._agenda.open(this._slotAt(Clutter.get_current_event()) ?? this._currentSlot);
            else
                this._agenda.close();
        });
    }

    _slotAt(event) {
        if (!event || event.type() === Clutter.EventType.KEY_PRESS)
            return null;
        const [x, y] = event.get_coords();
        const ruler = this._ruler.actor;
        const [ok, localX, localY] = ruler.transform_stage_point(x, y);
        if (!ok || localY < 0 || localY >= ruler.height || localX < 0 || localX >= ruler.width)
            return null;
        const length = ruler.width - this._fit.theme.scale_factor;
        return this._range.slotAt(Math.min(localX, length), length);
    }

    _tick() {
        const date = GLib.DateTime.new_now_local();
        const minute = date.get_hour() * 60 + date.get_minute();
        this._currentSlot = this._range.quarter(minute);
        this._ruler.setTime(this._range.position(date.get_hour(), date.get_minute(), date.get_second()));
        const day = dayKey(date);
        const zone = date.get_timezone().get_identifier();
        const changed = minute !== this._minute;
        this._minute = minute;
        if (day !== this._day || zone !== this._zone) {
            this._day = day;
            this._zone = zone;
            this._agenda.newDay(date);
        } else if (changed) {
            this._updateContext();
        }
    }

    _updateContext() {
        const {events, day} = this._agenda;
        this._contexts.update(day === this._day ? events : [], this._minute);
    }

    _refresh() {
        const {events, start, end, day} = this._agenda;
        const selection = this._button.menu.isOpen ? {start, end} : null;
        this._ruler.update(this._agenda, selection, day === this._day);
        this._updateContext();
        const remaining = events.filter(event => !event.done).length;
        this._button.accessible_name = `Daycat, ${remaining} remaining on ${day}`;
    }

    disable() {
        this._button.destroy();
        this._agenda.destroy();
        this._button = this._ruler = this._fit = this._clock = this._agenda = null;
        this._contexts = this._minute = null;
        this._range = this._day = this._zone = null;
    }
}
