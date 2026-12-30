import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GnomeDesktop from 'gi://GnomeDesktop';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {Agenda} from './agenda.js';
import {createPalettes} from './colors.js';
import {ContextClick} from './contexts.js';
import {SmartNotifications} from './notifications.js';
import {PanelFit} from './fit.js';
import {Ruler} from './ruler.js';
import {FULL_DAY, TimeRange, dayKey} from './timeline.js';
import {Level, migrateUsageLevel} from './usage.js';

const {BUTTON_PRESS, BUTTON_RELEASE, TOUCH_BEGIN, TOUCH_UPDATE, TOUCH_END, TOUCH_CANCEL} = Clutter.EventType;

export default class Daycat extends Extension {
    enable() {
        this._button = new PanelMenu.Button(0.5, 'Daycat');
        this._button.add_style_class_name('daycat-button');
        // A live upgrade can still have the previous version's metadata.
        const settings = this.getSettings('org.gnome.shell.extensions.daycat.preferences');
        migrateUsageLevel(settings);
        const palettes = createPalettes(settings);
        this._ruler = new Ruler(settings);
        this._button.add_child(this._ruler.actor);
        const {menu} = this._button;
        const click = new ContextClick(Clutter.Settings.get_default().dnd_drag_threshold);
        // Shell can deliver a final leave after destroying the ruler.
        this._button.connectObject('motion-event', (_actor, event) => {
            const hit = this._hit(event);
            click.move(hit);
            this._ruler.hover(hit, this._contexts);
            return Clutter.EVENT_PROPAGATE;
        }, 'leave-event', () => {
            click.cancel();
            this._ruler.hover(null);
            return Clutter.EVENT_PROPAGATE;
        }, this._ruler.actor);

        // Reserve the press before PanelMenu can open the agenda. Only a
        // matching release can switch contexts and close marked windows.
        this._button.connect('captured-event', (_actor, event) => {
            const type = event.type();
            if (type === TOUCH_CANCEL) {
                click.cancel();
                return Clutter.EVENT_PROPAGATE;
            }
            const begin = type === TOUCH_BEGIN || (type === BUTTON_PRESS && event.get_button() === 1);
            const end = type === TOUCH_END || (type === BUTTON_RELEASE && event.get_button() === 1);
            if (!begin && !end && type !== TOUCH_UPDATE)
                return Clutter.EVENT_PROPAGATE;
            const hit = this._hit(event);
            const sequence = event.get_event_sequence()?.get_slot();
            if (begin)
                return click.begin(hit, sequence) ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;
            if (type === TOUCH_UPDATE) {
                click.move(hit, sequence);
                return Clutter.EVENT_PROPAGATE;
            }
            if (!click.release(hit, sequence))
                return Clutter.EVENT_PROPAGATE;
            this._ruler.hover(null);
            this._contexts.choose(hit.resume ? null : hit.bar.event.context, hit.action);
            return Clutter.EVENT_STOP;
        });

        this._agenda = new Agenda(menu, this.dir, () => this._refresh(), this.uuid);
        let reviewSlot = null;
        this._notices = new SmartNotifications(this._agenda, minute => {
            if (menu.isOpen)
                return; // Keep any in-progress edit intact.
            reviewSlot = FULL_DAY.quarter(minute);
            menu.open();
            reviewSlot = null;
        }, () => this._updateNotices());
        const configureNotices = () => {
            this._notices.configure(settings);
            if (!settings.get_boolean('smart-notifications') && this._contexts?.selection.temporary)
                this._contexts.setTemporary(null);
            this._updateNotices();
        };
        for (const key of ['smart-notifications', 'notification-lead', 'notification-extension',
            'notification-starts', 'notification-focus'])
            settings.connectObject(`changed::${key}`, configureNotices, this._button);
        this._notices.configure(settings);
        // Capture a new quarter before the menu manager handles outside clicks.
        menu.actor.connect('captured-event', (_actor, event) => {
            if (event.type() === BUTTON_PRESS || event.type() === TOUCH_BEGIN) {
                const slot = this._hit(event)?.slot;
                if (slot != null && slot !== this._agenda.start) {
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
            this._agenda.configure(this._range, palettes[settings.get_string('palette')]);
            this._tick();
        };
        const syncContexts = () => {
            click.cancel();
            this._ruler.hover(null);
            this._notices.configure(settings);
            this._syncContexts(settings.get_int('usage-level')).catch(error =>
                console.error('Daycat could not configure window contexts', error));
        };
        settings.connectObject('changed::start-hour', configure, 'changed::end-hour', configure,
            'changed::palette', configure, 'changed::usage-level', syncContexts, this._button);
        configure();
        syncContexts();
        // Wait for the panel menu manager to grab the keyboard before focusing.
        menu.connect('open-state-changed', (_menu, open) => {
            click.cancel();
            this._ruler.hover(null);
            if (open)
                this._agenda.open(reviewSlot ?? this._hit(Clutter.get_current_event())?.slot ?? this._currentSlot,
                    reviewSlot === null);
            else
                this._agenda.close();
        });
    }

    _hit(event) {
        if (!event || event.type() === Clutter.EventType.KEY_PRESS)
            return null;
        return this._hitAt(...event.get_coords(), event.get_state());
    }

    _hitAt(x, y, state) {
        const ruler = this._ruler.actor;
        const [ok, localX, localY] = ruler.transform_stage_point(x, y);
        if (!ok || localY < 0 || localY >= ruler.height || localX < 0 || localX >= ruler.width)
            return null;
        const length = ruler.width - this._fit.theme.scale_factor;
        const slot = this._range.slotAt(Math.min(localX, length), length);
        if (!this._contexts || this._button.menu.isOpen || (state & Clutter.ModifierType.SHIFT_MASK))
            return {x, y, slot};
        const ctrl = !!(state & Clutter.ModifierType.CONTROL_MASK);
        return {x, y, slot, ...this._ruler.contextHit(localX, localY, ctrl, this._contextOptions)};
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
            this._today = null;
            this._agenda.newDay(date);
        } else if (changed) {
            this._updateContext();
        }
        // A stationary pointer can outlast the event, or the cat can move
        // underneath it. Reuse the clock instead of running a hover timer.
        if (this._button.hover && !this._button.menu.isOpen)
            this._ruler.hover(this._hitAt(...global.get_pointer()), this._contexts, true);
    }

    async _syncContexts(level) {
        // A level change also invalidates any earlier asynchronous startup.
        const multiple = level >= Level.MULTIPLE;
        const options = this._contextOptions = {controls: level >= Level.CONTROLS, multiple};
        if (level < Level.CONTEXTS) {
            if (this._contexts) {
                // destroy() flushes the checkpoint. Re-read it on resume so
                // edits or deletions made while paused take effect.
                this._unsaved = this._contexts.destroy();
                this._contexts = null;
                this._ruler.setPin(null);
            }
            this._refresh();
            return;
        }
        if (!this._contexts) {
            // The indicator and its reminders work without the overview.
            this._updateNotices();
            const {WindowContexts, loadContexts} = await import('./overview.js');
            const {store, snapshot} = await loadContexts();
            if (this._contextOptions !== options)
                return;
            this._contexts = new WindowContexts(this._agenda, this._unsaved ?? snapshot, this.dir,
                store, this._ruler, multiple);
            this._contexts.onChange = () => this._updateNotices();
            this._unsaved = null;
        } else {
            if (level < Level.MULTIPLE)
                this._contexts.selection.temporary = null;
            if (this._contexts.multiple !== multiple)
                this._contexts.setMultiple(multiple);
        }
        this._contexts.setPanelMode(level === Level.PANEL);
        this._refresh();
    }

    _updateNotices() {
        this._notices.update(this._day, this._minute, this._contexts);
    }

    _updateContext() {
        // Browsing another date or loading an agenda is not a context change.
        // Keep ticking today's last snapshot while another day is on screen.
        const {events, day, eventsLoaded} = this._agenda;
        if (eventsLoaded && day === this._day)
            this._today = events;
        if (this._contexts)
            this._contexts.update(this._today, this._minute, this._day);
        else
            this._updateNotices();
    }

    _refresh() {
        const {events, start, end, day} = this._agenda;
        const selection = this._button.menu.isOpen ? {start, end} : null;
        this._ruler.update(this._agenda, selection, day === this._day, this._contexts);
        this._updateContext();
        const remaining = events.filter(event => !event.done).length;
        this._button.accessible_name = `Daycat, ${remaining} remaining on ${day}`;
    }

    disable() {
        this._notices.destroy();
        this._contexts?.destroy();
        this._contexts = this._contextOptions = this._unsaved = null;
        this._button.destroy();
        this._agenda.destroy();
        this._button = this._ruler = this._fit = this._clock = this._agenda = this._notices = null;
        this._minute = this._today = null;
        this._range = this._day = this._zone = null;
    }
}
