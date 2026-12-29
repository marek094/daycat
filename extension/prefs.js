import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {PALETTES, paintGradient} from './colors.js';
import {TimeRange, time} from './timeline.js';
import {Level, migrateUsageLevel} from './usage.js';

function hoursRow(settings, window) {
    const row = new Adw.ActionRow({title: 'Visible hours', subtitle: 'Local time'});
    const picker = (offset, title) => {
        const labels = Array.from({length: 24}, (_, i) => time((i + offset) * 60));
        const dropdown = Gtk.DropDown.new_from_strings(labels);
        dropdown.valign = Gtk.Align.CENTER;
        dropdown.tooltip_text = title;
        dropdown.update_property([Gtk.AccessibleProperty.LABEL], [title]);
        return dropdown;
    };
    const start = picker(0, 'Start hour');
    const end = picker(1, 'End hour');
    row.add_suffix(start);
    row.add_suffix(new Gtk.Label({label: '–'}));
    row.add_suffix(end);

    let syncing = false;
    const sync = () => {
        syncing = true;
        const range = new TimeRange(settings.get_int('start-hour'), settings.get_int('end-hour'));
        start.selected = range.hours[0];
        end.selected = range.hours.at(-1);
        syncing = false;
    };
    sync();
    // Move the opposite edge when necessary to keep at least one hour visible.
    start.connect('notify::selected', () => {
        if (syncing)
            return;
        const hour = start.selected;
        if (hour >= settings.get_int('end-hour'))
            settings.set_int('end-hour', hour + 1);
        settings.set_int('start-hour', hour);
    });
    end.connect('notify::selected', () => {
        if (syncing)
            return;
        const hour = end.selected + 1;
        if (hour <= settings.get_int('start-hour'))
            settings.set_int('start-hour', hour - 1);
        settings.set_int('end-hour', hour);
    });
    const first = settings.connect('changed::start-hour', sync);
    const last = settings.connect('changed::end-hour', sync);
    window.connect('close-request', () => {
        settings.disconnect(first);
        settings.disconnect(last);
        return false;
    });
    return row;
}

// Linked GTK buttons also work on GNOME 46, before Adw.ToggleGroup.
function choices(settings, key) {
    const group = new Gtk.Box({homogeneous: true, valign: Gtk.Align.CENTER});
    group.add_css_class('linked');
    const actions = new Gio.SimpleActionGroup();
    actions.add_action(settings.create_action(key));
    group.insert_action_group('daycat', actions);
    return {
        group,
        add(name, label, child = null) {
            const button = new Gtk.ToggleButton({
                action_target: new GLib.Variant('s', name),
                action_name: `daycat.${key}`,
            });
            if (child) {
                button.child = child;
                button.update_property([Gtk.AccessibleProperty.LABEL], [label]);
            } else {
                button.label = label;
            }
            group.append(button);
        },
    };
}

function thicknessRow(settings) {
    const row = new Adw.ActionRow({
        title: 'Interval thickness',
        subtitle: 'Applies to events that don’t overlap.',
    });
    const slider = Gtk.Scale.new_with_range(Gtk.Orientation.HORIZONTAL, 50, 150, 1);
    slider.valign = Gtk.Align.CENTER;
    slider.width_request = 200;
    slider.update_property([Gtk.AccessibleProperty.LABEL], [row.title]);
    slider.add_mark(100, Gtk.PositionType.BOTTOM, null);
    slider.set_format_value_func((_scale, value) => `${Math.round(value)}%`);
    slider.value_pos = Gtk.PositionType.RIGHT;
    slider.draw_value = true;
    settings.bind('single-interval-thickness', slider.adjustment, 'value', Gio.SettingsBindFlags.DEFAULT);
    row.add_suffix(slider);
    return row;
}

function palettePicker(settings) {
    const picker = choices(settings, 'palette');
    for (const [name, palette] of Object.entries(PALETTES)) {
        const box = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL, spacing: 6,
            margin_top: 8, margin_bottom: 8,
        });
        const preview = new Gtk.DrawingArea({content_height: 10, content_width: 78,
            halign: Gtk.Align.CENTER});
        preview.set_draw_func((_area, cr, width, height) => {
            const samples = palette.gradients.slice(0, 8);
            const pitch = (width + 2) / samples.length;
            samples.forEach((gradient, i) =>
                paintGradient(cr, gradient, i * pitch, 0, pitch - 2, height));
        });
        box.append(preview);
        box.append(new Gtk.Label({label: palette.label}));
        picker.add(name, palette.label, box);
    }
    return picker.group;
}

function usageLevels(settings, window) {
    const group = new Adw.PreferencesGroup({
        title: 'Usage level',
        description: 'Levels 1–4 can reopen marked windows with WindowKeep. Daycat saves file paths and browser tab URLs locally.',
    });
    const actions = new Gio.SimpleActionGroup();
    actions.add_action(settings.create_action('usage-level'));
    group.insert_action_group('daycat', actions);
    for (const [level, name, subtitle] of [
        [Level.INDICATOR, 'Indicator only', 'Show the timeline. Click the ruler to open the agenda.'],
        [Level.CONTEXTS, 'Window contexts', 'Follow the calendar and switch contexts in the Super overview.'],
        [Level.CONTROLS, 'Indicator controls', 'Click an interval to pin a context or the cat to resume the calendar.'],
        [Level.MULTIPLE, 'Multiple contexts', 'Use several contexts at once. Ctrl-click intervals to add or remove them.'],
        [Level.PANEL, 'Panel context menu', 'Switch contexts beside Activities. Confirm before closing marked windows from the overview or with Alt+F4.'],
    ]) {
        const radio = new Gtk.CheckButton({
            action_target: new GLib.Variant('i', level),
            action_name: 'daycat.usage-level',
            valign: Gtk.Align.CENTER,
        });
        const row = new Adw.ActionRow({
            title: `Level ${level} · ${name}`, subtitle, activatable_widget: radio,
        });
        row.add_prefix(radio);
        group.add(row);
    }
    const reset = new Gtk.Button({label: 'Reset', valign: Gtk.Align.CENTER});
    const choices = new Adw.ActionRow({
        title: 'Remembered window close choices',
        subtitle: 'Ask again for all contexts at Level 4.',
        activatable_widget: reset,
    });
    choices.add_suffix(reset);
    group.add(choices);
    const sync = () => choices.visible = settings.get_value('window-close-choices').n_children() > 0;
    const id = settings.connect('changed::window-close-choices', sync);
    window.connect('close-request', () => {
        settings.disconnect(id);
        return false;
    });
    reset.connect('clicked', () => settings.reset('window-close-choices'));
    sync();
    return group;
}

function notificationSettings(settings, window) {
    const group = new Adw.PreferencesGroup();
    const row = new Adw.ExpanderRow({
        title: 'Smart notifications', show_enable_switch: true,
    });
    settings.bind('smart-notifications', row, 'enable-expansion', Gio.SettingsBindFlags.DEFAULT);
    for (const [key, title, max] of [
        ['notification-lead', 'Notify before (minutes)', 15],
        ['notification-extension', 'Quick extension (minutes)', 60],
    ]) {
        const spin = Adw.SpinRow.new_with_range(1, max, 1);
        spin.title = title;
        settings.bind(key, spin, 'value', Gio.SettingsBindFlags.DEFAULT);
        row.add_row(spin);
    }
    const starts = new Adw.SwitchRow({title: 'Announce event starts'});
    const focus = new Adw.SwitchRow({title: 'Offer to finish a Pomodoro before switching'});
    settings.bind('notification-starts', starts, 'active', Gio.SettingsBindFlags.DEFAULT);
    settings.bind('notification-focus', focus, 'active', Gio.SettingsBindFlags.DEFAULT);
    row.add_row(starts);
    row.add_row(focus);
    const sync = () => {
        focus.visible = settings.get_int('usage-level') >= Level.CONTEXTS;
        row.subtitle = focus.visible ? 'Remind me before automatic context switches.' :
            'Remind me before calendar events end.';
    };
    sync();
    const id = settings.connect('changed::usage-level', sync);
    window.connect('close-request', () => {
        settings.disconnect(id);
        return false;
    });
    group.add(row);
    return group;
}

export default class DaycatPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        window.set_default_size(540, 770);
        const settings = this.getSettings('org.gnome.shell.extensions.daycat.preferences');
        migrateUsageLevel(settings);
        const page = new Adw.PreferencesPage({title: 'Ruler'});
        page.add(usageLevels(settings, window));
        page.add(notificationSettings(settings, window));
        const group = new Adw.PreferencesGroup();
        group.add(hoursRow(settings, window));
        const row = new Adw.ActionRow({
            title: 'Tick position',
            subtitle: 'Hour labels appear on the opposite edge.',
        });
        const position = choices(settings, 'tick-position');
        position.add('bottom', 'Bottom');
        position.add('top', 'Top');
        row.add_suffix(position.group);
        group.add(row);
        group.add(thicknessRow(settings));
        page.add(group);

        const colors = new Adw.PreferencesGroup({
            title: 'Interval colors',
            description: 'Events share a color by calendar category or, if none is set, by a title prefix like “Sport:”.',
        });
        colors.add(palettePicker(settings));
        page.add(colors);

        const timers = new Adw.PreferencesGroup({
            title: 'Focus sessions',
            description: 'Show live and recorded sessions. Overlapping time appears once.',
        });
        for (const [key, title] of [
            ['show-focus-timer', 'Focus Timer'],
            ['show-gnome-pomodoro', 'GNOME Pomodoro'],
        ]) {
            const toggle = new Adw.SwitchRow({title});
            settings.bind(key, toggle, 'active', Gio.SettingsBindFlags.DEFAULT);
            timers.add(toggle);
        }
        page.add(timers);

        window.add(page);
    }
}
