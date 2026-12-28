// One-time discovery from GNOME Shell's Looking Glass for a new local install.
// Register only Daycat. The normal extension manager then owns its lifecycle.
import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {ExtensionType} from 'resource:///org/gnome/shell/misc/extensionUtils.js';

export async function register() {
    const uuid = 'daycat@local';
    const manager = Main.extensionManager;
    if (!manager.lookup(uuid)) {
        const dir = Gio.File.new_for_path(global.userdatadir)
            .resolve_relative_path(`extensions/${uuid}`);
        const extension = manager.createExtensionObject(uuid, dir, ExtensionType.PER_USER);
        await manager.loadExtension(extension);
    }
    const error = manager.lookup(uuid).error;
    if (error)
        throw new Error(error);
    if (!manager.enableExtension(uuid))
        throw new Error('Could not enable Daycat');
    return 'Daycat registered';
}
