// A newly installed local UUID is discovered by GNOME Shell on the next login.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const uuid = 'daycat@local';
const dir = Gio.File.new_for_path(GLib.get_user_data_dir())
    .resolve_relative_path(`gnome-shell/extensions/${uuid}`);
if (!dir.get_child('extension.js').query_exists(null) ||
    !dir.get_child('schemas/gschemas.compiled').query_exists(null))
    throw new Error('Install the Daycat bundle before enabling it');

const settings = new Gio.Settings({schema_id: 'org.gnome.shell'});
if (settings.get_strv('disabled-extensions').includes(uuid))
    throw new Error('Daycat was explicitly disabled. Enable it from Extensions after signing in again.');
const enabled = settings.get_strv('enabled-extensions');
if (!enabled.includes(uuid)) {
    if (!settings.set_strv('enabled-extensions', [...enabled, uuid]))
        throw new Error('Could not enable Daycat');
    Gio.Settings.sync();
}
if (settings.get_boolean('disable-user-extensions'))
    print('User extensions are turned off. Turn them on in the Extensions app.');
else
    print('Daycat is enabled for your next GNOME login.');
