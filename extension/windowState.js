import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {io} from './io.js';

export {appKind} from './windowProtocols.js';

export async function accessible(state, cancel) {
    const file = Gio.File.new_for_uri(state.uri);
    if (!file.is_native())
        return false;
    const info = await io(file, 'query_info', ['standard::type,access::can-read',
        Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT], cancel);
    const type = ['files', 'code', 'terminal'].includes(state.kind)
        ? Gio.FileType.DIRECTORY : Gio.FileType.REGULAR;
    return info.get_file_type() === type && info.get_attribute_boolean('access::can-read');
}

function call(owner, path, iface, method, params, type, cancel) {
    return new Promise((resolve, reject) => {
        Gio.DBus.session.call(owner, path, iface, method, params,
            new GLib.VariantType(type), Gio.DBusCallFlags.NO_AUTO_START, 800, cancel,
            (bus, result) => {
                try {
                    resolve(bus.call_finish(result).deepUnpack()[0]);
                } catch (error) {
                    reject(error);
                }
            });
    });
}

// XDG may hand the Snap a temporary portal path instead of the original
// filename. Resolve only the document ID supplied to this window.
async function localUri(uri, cancel) {
    if (!uri?.startsWith('file:///'))
        return null;
    const file = Gio.File.new_for_uri(uri);
    const root = Gio.File.new_for_path(GLib.get_user_runtime_dir()).get_child('doc');
    const relative = root.get_relative_path(file);
    if (!relative)
        return file.get_uri();
    const [id, name, extra] = relative.split('/');
    if (!id || !name || extra)
        return null;
    const bytes = await call('org.freedesktop.portal.Documents', '/org/freedesktop/portal/documents',
        'org.freedesktop.portal.Documents', 'Info', new GLib.Variant('(s)', [id]), '(aya{sas})', cancel);
    const path = new TextDecoder('utf-8', {fatal: true}).decode(bytes).replace(/\0$/, '');
    if (!path.startsWith('/') || GLib.path_get_basename(path) !== name)
        return null;
    return Gio.File.new_for_path(path).get_uri();
}

// Nautilus exposes a separate list of locations for each GTK window.
async function folders(window, cancel) {
    const owner = window.get_gtk_unique_bus_name();
    const path = window.get_gtk_window_object_path();
    if (!owner || !path)
        return null;
    const reply = await call(owner, '/org/freedesktop/FileManager1',
        'org.freedesktop.DBus.Properties', 'Get',
        new GLib.Variant('(ss)', ['org.freedesktop.FileManager1', 'OpenWindowsWithLocations']),
        '(v)', cancel);
    return reply.deepUnpack()[path] ?? [];
}

// Papers uses an en dash between the embedded PDF title and the filename.
// Other viewer versions use an em dash or a hyphen. Prefer a literal
// filename match, including when the filename itself contains a dash.
function viewerFile(paths, title) {
    if (!title)
        return null;
    const exact = [], suffix = [];
    for (const path of paths) {
        const name = GLib.path_get_basename(path);
        if (title === name)
            exact.push(path);
        else if (title.endsWith(name) && /\s[-–—]\s$/.test(title.slice(0, -name.length)))
            suffix.push(path);
    }
    const matches = exact.length ? exact : suffix;
    return matches.length === 1 ? Gio.File.new_for_path(matches[0]).get_uri() : null;
}

async function pdf(window, cancel) {
    const directory = Gio.File.new_for_path(`/proc/${window.get_pid()}/fd`);
    const entries = await io(directory, 'enumerate_children', ['standard::symlink-target',
        Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, GLib.PRIORITY_DEFAULT], cancel);
    const paths = new Set();
    try {
        for (let i = 0; i < 16; i++) {
            const batch = await io(entries, 'next_files', [64, GLib.PRIORITY_DEFAULT], cancel);
            if (!batch.length)
                return viewerFile(paths, window.get_title());
            for (const info of batch) {
                const path = info.get_symlink_target();
                if (path?.startsWith('/') && /\.pdf$/i.test(path))
                    paths.add(path);
            }
        }
        return null;
    } finally {
        await io(entries, 'close', [GLib.PRIORITY_DEFAULT], null);
    }
}

// Xournal++ releases the file after loading it. Accept only the explicit
// local notebook argument while its name still matches the clean title.
export function notebook(args, title) {
    const paths = args.slice(1).filter(arg => /\.xopp$/i.test(arg) &&
        (arg.startsWith('/') || arg.startsWith('file:///')));
    if (paths.length !== 1)
        return null;
    const file = Gio.File.new_for_commandline_arg(paths[0]);
    return title === `${file.get_basename()} - Xournal++` ? file.get_uri() : null;
}

async function notebookUri(window, cancel) {
    const file = Gio.File.new_for_path(`/proc/${window.get_pid()}/cmdline`);
    const [, bytes] = await io(file, 'load_contents', [], cancel);
    const args = new TextDecoder('utf-8', {fatal: true}).decode(bytes).split('\0');
    return notebook(args, window.get_title());
}

// VS Code records its open project folders in the backup index. Never guess a
// path from a title alone or select between folders with the same basename.
export function project(folders, title) {
    const match = title?.match(/^(.+) - Visual Studio Code(?: - Insiders)?$/);
    if (!match || /^[●⬤]/u.test(title) || !Array.isArray(folders))
        return null;
    const candidates = new Set();
    for (const {folderUri, remoteAuthority} of folders) {
        if (remoteAuthority || !folderUri?.startsWith('file:///'))
            continue;
        const file = Gio.File.new_for_uri(folderUri);
        const name = file.get_basename();
        if (match[1] === name || match[1].endsWith(` - ${name}`))
            candidates.add(file.get_uri());
    }
    return candidates.size === 1 ? [...candidates][0] : null;
}

async function projectUri(window, cancel) {
    const title = window.get_title();
    const dir = title?.endsWith(' - Insiders') ? 'Code - Insiders' : 'Code';
    const file = Gio.File.new_for_path(GLib.get_user_config_dir())
        .resolve_relative_path(`${dir}/User/globalStorage/storage.json`);
    const [, bytes] = await io(file, 'load_contents', [], cancel);
    const storage = JSON.parse(new TextDecoder().decode(bytes));
    return project(storage.backupWorkspaces?.folders, title);
}

async function proc(pid, name, cancel) {
    const file = Gio.File.new_for_path(`/proc/${pid}/${name}`);
    const [, bytes] = await io(file, 'load_contents', [], cancel);
    return new TextDecoder().decode(bytes).trim();
}

// Restore directories only. Never read or replay a terminal's commands.
async function shellDirectory(pid, cancel) {
    const link = async name => {
        const file = Gio.File.new_for_path(`/proc/${pid}/${name}`);
        const info = await io(file, 'query_info', ['standard::symlink-target',
            Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, GLib.PRIORITY_DEFAULT], cancel);
        return info.get_symlink_target();
    };
    const shell = GLib.path_get_basename(await link('exe'));
    if (!['bash', 'zsh', 'fish', 'sh', 'dash'].includes(shell) ||
        !(await link('fd/0'))?.startsWith('/dev/pts/'))
        return null;
    const cwd = await link('cwd');
    return cwd?.startsWith('/') ? Gio.File.new_for_path(cwd).get_uri() : null;
}

async function directories(window, cancel) {
    const children = async pid => (await proc(pid, `task/${pid}/children`, cancel))
        .split(/\s+/).filter(id => /^\d+$/.test(id));
    let pids = await children(window.get_pid());
    if (pids.length === 1 && await proc(pids[0], 'comm', cancel) === 'ptyxis-agent')
        pids = await children(pids[0]);
    return Promise.all(pids.map(pid => shellDirectory(pid, cancel).catch(() => null)));
}

export async function windowState(kind, window, cancel) {
    const read = {files: folders, viewer: pdf, notes: notebookUri,
        code: projectUri, terminal: directories}[kind];
    if (!read)
        return null;
    try {
        const title = window.get_title();
        const found = await read(window, cancel);
        const locations = Array.isArray(found) ? found : [found];
        const valid = await Promise.all(locations.map(async location => {
            const uri = await localUri(location, cancel);
            return uri && await accessible({kind, uri}, cancel).catch(() => false) ? uri : null;
        }));
        const [uri, ...tabs] = valid.filter(Boolean);
        if (uri && window.get_title() === title)
            return tabs.length ? {kind, uri, tabs} : {kind, uri};
    } catch {
        // An unavailable API leaves just the normal app launcher.
    }
    return null;
}
