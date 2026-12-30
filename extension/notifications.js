import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

import {withWindowCounts} from './contexts.js';
import {dayKey, time} from './timeline.js';
import {calendarChoices, reminder} from './transitions.js';
import {Level} from './usage.js';

function description(plan, contexts) {
    if (plan.kind === 'start')
        return `Until ${time(plan.event.end)}`;
    if (plan.kind === 'end')
        return plan.edits.length ? 'Open the agenda to review new times.' : 'Open the agenda for details.';
    const finish = plan.actions.find(action => action.id === 'finish');
    const text = finish ? `Pomodoro ends at ${time(finish.until)}` : 'Upcoming context switch';
    return withWindowCounts(text, contexts.preview(plan.next));
}

function label(text) {
    const actor = new St.Label({text, x_expand: true});
    actor.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    return actor;
}

function button(text, run) {
    const actor = new St.Button({label: text, style_class: 'daycat-action', can_focus: true});
    actor.connect('clicked', run);
    return actor;
}

const range = event => `${time(event.start)}–${time(event.end)}`;

// One notification, one agenda card and (at Level 4) the panel menu use
// the same actions. Reuse Daycat's clock and Calendar updates, never poll.
export class SmartNotifications {
    constructor(agenda, openAgenda, refresh) {
        this._agenda = agenda;
        this._open = openAgenda;
        this._refresh = refresh;
        this._seen = new Set();
    }

    configure(settings) {
        this._enabled = settings.get_boolean('smart-notifications');
        this._options = {
            level: settings.get_int('usage-level'),
            lead: settings.get_int('notification-lead'),
            extension: settings.get_int('notification-extension'),
            starts: settings.get_boolean('notification-starts'),
            focus: settings.get_boolean('notification-focus'),
        };
        if (!this._enabled)
            this._seen.clear();
        this._signature = null;
    }

    update(day, minute, contexts) {
        const agenda = this._agenda;
        const selection = contexts?.selection;
        if (day !== this._day) {
            this._notice?.destroy();
            this._day = day;
            this._seen.clear();
            this._undo = null;
        }
        const ready = this._enabled && agenda.day === day && agenda.scheduleReady && !selection?.ending;
        const hold = this._enabled && !selection?.ending && selection?.temporary;
        let plan = ready && !hold
            ? reminder(agenda.events, minute, selection, this._options, agenda.pomodoros) : null;
        // A start announcement never repeats the warning for the same boundary.
        if (plan?.kind === 'start' && this._seen.has(plan.at) && this._plan?.kind !== 'start')
            plan = null;
        if (plan) {
            plan.edits = plan.kind === 'start' ? [] :
                calendarChoices(plan.event, agenda.events, this._options.extension);
            plan.body = description(plan, contexts);
        }
        if (ready && this._undo?.some(change =>
            !agenda.events.some(e => e.id === change.id && e.version === change.version)))
            this._undo = null;
        const undo = ready && this._undo;
        const signature = JSON.stringify([day, agenda.day, plan, hold?.id, hold?.until, undo]);
        if (this._signature === signature)
            return;
        this._signature = signature;
        this._plan = plan;
        const valid = () => {
            if (this._signature !== signature || this._plan !== plan)
                return false;
            const now = GLib.DateTime.new_now_local();
            const current = now.get_hour() * 60 + now.get_minute();
            return day === dayKey(now) && (!plan ||
                (plan.kind === 'start' ? current === plan.at : current < plan.at));
        };
        const actions = (plan?.actions ?? []).map(action => ({
            label: action.label,
            run: () => {
                if (valid())
                    contexts.setTemporary({...action, day, hidePin: this._options.level < Level.CONTROLS});
            },
        }));
        if (hold) {
            actions.push({label: `Resume now · automatic at ${time(hold.until)}`, run: () => {
                if (valid())
                    contexts.setTemporary(null);
            }});
        }
        contexts?.setActions(this._options.level === Level.PANEL ? actions : []);
        this._card(plan, agenda.day === day && hold, actions, undo, valid);
        this._publish(plan, actions, valid);
    }

    _publish(plan, actions, valid) {
        if (!plan || this._at !== plan.at)
            this._notice?.destroy();
        if (!plan)
            return;
        const {at, title, body} = plan;
        let notice = this._notice;
        const fresh = !notice;
        if (!notice) {
            if (this._seen.has(at))
                return;
            this._seen.add(at);
            this._at = at;
            const source = new MessageTray.Source({title: 'Daycat', iconName: 'x-office-calendar-symbolic'});
            Main.messageTray.add(source);
            notice = this._notice = new MessageTray.Notification({
                source, title, body, privacyScope: MessageTray.PrivacyScope.USER,
            });
            notice.connect('destroy', () => {
                if (this._notice === notice)
                    this._notice = null;
            });
            notice.connect('activated', () => {
                const current = this._plan;
                if (current && this._notice === notice && this._valid())
                    this._open(current.event?.start ?? at);
            });
        } else {
            notice.title = title;
            notice.body = body;
            notice.clearActions();
        }
        this._valid = valid;
        const buttons = plan.kind === 'end' && plan.edits.length
            ? [{label: 'Review times…', run: () => this._open(plan.event.start)}] : actions;
        for (const {label: text, run} of buttons.slice(0, 3)) {
            notice.addAction(text, () => {
                // MessageTray destroys the notification after the callback.
                if (this._notice === notice && valid()) {
                    this._notice = null;
                    run();
                }
            });
        }
        if (fresh)
            notice.source.addNotification(notice);
    }

    _card(plan, hold, actions, undo, valid) {
        const box = this._agenda.reminderBox;
        box.destroy_all_children();
        box.visible = !!(plan || hold || undo);
        if (plan || hold) {
            box.add_child(label(hold ? `${hold.label} · until ${time(hold.until)}` : plan.title));
            const columns = actions.length > 3 ? 2 : 3;
            for (let i = 0; i < actions.length; i += columns) {
                const row = new St.BoxLayout({style_class: 'daycat-context-content'});
                for (const action of actions.slice(i, i + columns))
                    row.add_child(button(action.label, action.run));
                box.add_child(row);
            }
            if (plan?.edits.length) {
                const next = plan.edits[0].changes[1];
                const events = next ? `${plan.event.text} → ${next.text}` : plan.event.text;
                box.add_child(label(`Calendar · ${events}`));
                for (const {label: text, changes} of plan.edits) {
                    const preview = changes.map(range).join('  ·  ');
                    box.add_child(button(`${text}    ${preview}`, () => {
                        if (valid())
                            this._save(changes);
                    }));
                }
            }
        }
        if (undo)
            box.add_child(button('Undo calendar change', () => {
                if (valid())
                    this._save(undo, true);
            }));
    }

    _save(changes, undo = false) {
        const agenda = this._agenda;
        const before = changes.map(change => agenda.events.find(e => e.id === change.id));
        const request = changes.map(({id, version, start, end}) => ({id, version, start, end}));
        agenda.reschedule(request, () => {
            const after = changes.map(change => agenda.events.find(e => e.id === change.id));
            this._undo = !undo && after.every((e, i) => e?.version && range(e) === range(changes[i]))
                ? before.map((e, i) => ({...e, version: after[i].version})) : null;
            this._refresh();
        });
    }

    destroy() {
        this._signature = null;
        this._notice?.destroy();
    }
}
