import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {PALETTES, paintGradient} from './colors.js';
import {TimeRange, time} from './timeline.js';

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

export default class DaycatPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        window.set_default_size(520, 670);
        const settings = this.getSettings('org.gnome.shell.extensions.daycat.preferences');
        const page = new Adw.PreferencesPage({title: 'Ruler'});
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

        const overview = new Adw.PreferencesGroup();
        const contexts = new Adw.SwitchRow({
            title: 'Window contexts',
            subtitle: 'Reopen marked windows by calendar tag, including at login. Daycat saves file paths and regular browser tab URLs locally.',
        });
        settings.bind('enable-contexts', contexts, 'active', Gio.SettingsBindFlags.DEFAULT);
        overview.add(contexts);
        const clicks = new Adw.SwitchRow({
            title: 'Click intervals to switch contexts',
            subtitle: 'When off, clicking the ruler always opens the agenda.',
        });
        settings.bind('click-contexts', clicks, 'active', Gio.SettingsBindFlags.NO_SENSITIVITY);
        settings.bind('enable-contexts', clicks, 'sensitive', Gio.SettingsBindFlags.GET);
        overview.add(clicks);
        page.add(overview);
        window.add(page);
    }
}
