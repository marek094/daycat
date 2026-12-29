import Gio from 'gi://Gio';

// Observe confirmation, not the appearance of the dialog. Opening it or
// suspending the machine must not change the active context.
export function watchSessionEnd(change, session = Gio.DBus.session, system = Gio.DBus.system) {
    let ending = false;
    const update = value => {
        if (ending !== value) {
            ending = value;
            change(value);
        }
    };
    const flags = Gio.DBusSignalFlags.NONE;
    const dialog = session.signal_subscribe(session.get_unique_name(),
        'org.gnome.SessionManager.EndSessionDialog', null, '/org/gnome/SessionManager/EndSessionDialog',
        null, flags, (_bus, _sender, _path, _iface, signal) => {
            if (['ConfirmedLogout', 'ConfirmedReboot', 'ConfirmedShutdown'].includes(signal))
                update(true);
            else if (signal === 'Canceled')
                update(false);
        });
    // Cover exits without Shell's confirmation dialog as well.
    const logout = session.signal_subscribe('org.gnome.SessionManager', 'org.gnome.SessionManager',
        'SessionOver', '/org/gnome/SessionManager', null, flags, () => update(true));
    const power = system.signal_subscribe('org.freedesktop.login1', 'org.freedesktop.login1.Manager',
        'PrepareForShutdown', '/org/freedesktop/login1', null, flags,
        (_bus, _sender, _path, _iface, _signal, args) => update(args.deepUnpack()[0]));
    return () => {
        session.signal_unsubscribe(dialog);
        session.signal_unsubscribe(logout);
        system.signal_unsubscribe(power);
    };
}
