import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class DaycatPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        window.set_default_size(460, 200);
        const page = new Adw.PreferencesPage({title: 'Ruler'});
        const group = new Adw.PreferencesGroup();
        const row = new Adw.ActionRow({
            title: 'Tick position',
            subtitle: 'Hour labels appear on the opposite edge.',
        });
        const position = new Adw.ToggleGroup({valign: Gtk.Align.CENTER, homogeneous: true});
        position.add(new Adw.Toggle({name: 'bottom', label: 'Bottom'}));
        position.add(new Adw.Toggle({name: 'top', label: 'Top'}));
        const settings = this.getSettings('org.gnome.shell.extensions.daycat.preferences');
        settings.bind('tick-position', position, 'active-name', Gio.SettingsBindFlags.DEFAULT);
        row.add_suffix(position);
        group.add(row);
        page.add(group);
        window.add(page);
    }
}
