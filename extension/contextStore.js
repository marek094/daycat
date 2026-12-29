import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {decodeSession, encodeSession, FORMAT} from './contextState.js';
import {io, listFiles} from './io.js';

const MAX_BYTES = 8 * 1024 * 1024;
const ATTRIBUTES = 'standard::name,standard::type,standard::size,time::modified,time::modified-usec';

// A fresh bus has a different GUID and a new Shell on the same bus has
// a different unique name. Neither changes when the extension reloads.
export function shellSession(bus = Gio.DBus.session) {
    return `${bus.get_guid()}-${bus.get_unique_name().slice(1)}`;
}

// Read newest first. Only fully understood checkpoints qualify for rotation.
// A failed read or a newer protocol must never destroy the original file.
async function latest(dir, readOnly = false) {
    const files = (await listFiles(dir, ATTRIBUTES)).filter(info => /^\d{16}\.json$/.test(info.get_name()))
        .sort((a, b) => b.get_name().localeCompare(a.get_name()));
    const next = files.length ? Number(files[0].get_name().slice(0, 16)) + 1 : 1;
    let snapshot = null;
    const valid = [];
    let damaged = false;
    for (const info of files) {
        const file = dir.get_child(info.get_name());
        try {
            if (info.get_file_type() !== Gio.FileType.REGULAR || info.get_size() > MAX_BYTES)
                throw new Error('Invalid checkpoint file');
            const [, bytes] = await io(file, 'load_contents', []);
            const saved = decodeSession(dir.get_basename(), new TextDecoder('utf-8', {fatal: true}).decode(bytes));
            snapshot ??= saved;
            if (readOnly)
                break; // Earlier sessions don't need a second copy for rotation.
            if (!saved.protectedSource)
                valid.push(file);
            if (valid.length >= 2)
                break;
        } catch {
            if (!snapshot)
                damaged = true;
        }
    }
    return {snapshot, next, valid, damaged};
}

export class ContextStore {
    constructor(report, session = shellSession(), root = GLib.get_user_state_dir()) {
        this._root = Gio.File.new_for_path(root).resolve_relative_path(`daycat/contexts/v${FORMAT}`);
        this._dir = this._root.get_child(session);
        this._session = session;
        this._report = report;
    }

    async load() {
        const {snapshot, next, valid, damaged} = await latest(this._dir);
        this._next = next;
        this._valid = valid;
        if (damaged)
            this._report(snapshot ? 'A damaged checkpoint was kept. Loaded the previous copy.' :
                'The saved session could not be read. Its files were kept.');
        if (snapshot?.deferred.length)
            this._report('Some saved windows use unreadable or unsupported data. Their records were kept.');
        return snapshot;
    }

    async startup() {
        const current = await this.load();
        if (current || this._next !== 1)
            return current;

        // Only inherit the immediately preceding session. An empty save can
        // mean the user deliberately removed the last mark.
        const [last] = await this.history();
        if (!last)
            return null;
        const saved = await this.previous(last.name);
        if (!saved || saved.deferred.length)
            this._report('Some earlier windows could not be read. The original session was kept.');
        if (!saved)
            return null;

        // Keep the user's choice, even with no windows. The applied target
        // can be the temporary No context used at shutdown. Like PIDs and
        // compositor sequences it belongs only to the previous login.
        const {live, missing} = saved.windows;
        const pending = [...live.values(), ...missing].filter(record => record.profile);
        if (!pending.length && !saved.manual)
            return null;
        // Even a deletion before the first delayed write must be committed.
        this._inherited = true;
        return {
            inherited: true, manual: saved.manual,
            windows: {live: new Map(), missing: pending, target: null},
        };
    }

    async history() {
        const sessions = (await listFiles(this._root, ATTRIBUTES)).filter(info =>
            info.get_file_type() === Gio.FileType.DIRECTORY && info.get_name() !== this._session &&
            /^[a-f0-9]+-[0-9.]+$/.test(info.get_name()));
        return sessions.map(info => ({name: info.get_name(), date: info.get_modification_date_time()}))
            .sort((a, b) => b.date.compare(a.date));
    }

    async previous(name) {
        if (name === this._session || !/^[a-f0-9]+-[0-9.]+$/.test(name))
            throw new Error('Invalid previous session');
        const {snapshot} = await latest(this._root.get_child(name), true);
        return snapshot;
    }

    schedule(snapshot) {
        this._pending = snapshot;
        if (this._timer || this._writing)
            return;
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 400, () => {
            this._timer = 0;
            this._write();
            return GLib.SOURCE_REMOVE;
        });
    }

    _checkpoint(snapshot) {
        if (!Number.isSafeInteger(this._next))
            throw new Error('Session storage is unavailable');
        if (this._next === 1 && !this._inherited && !snapshot.manual && !snapshot.windows.live.size &&
            !snapshot.windows.missing.length && !snapshot.deferred?.length)
            return null;
        const text = encodeSession(this._session, snapshot);
        const bytes = new TextEncoder().encode(text);
        if (bytes.length > MAX_BYTES)
            throw new Error('Window state exceeds 8 MiB');
        if (GLib.mkdir_with_parents(this._dir.get_path(), 0o700) !== 0)
            throw new Error('Could not create session directory');
        const file = this._dir.get_child(String(this._next++).padStart(16, '0') + '.json');
        return {file, bytes};
    }

    _committed({file}) {
        this._writeFailed = false;
        this._valid.unshift(file);
        if (this._valid.length > 2)
            GLib.unlink(this._valid.pop().get_path());
    }

    async _write() {
        const snapshot = this._pending;
        this._pending = null;
        this._writing = snapshot;
        try {
            const checkpoint = this._checkpoint(snapshot());
            if (checkpoint) {
                const {file, bytes} = checkpoint;
                await io(file, 'replace_contents', [bytes, null, false, Gio.FileCreateFlags.PRIVATE]);
                if (this._writing)
                    this._committed(checkpoint);
            }
        } catch {
            if (this._writing) {
                this._writeFailed = true;
                this._report('Could not save window state. Earlier checkpoints were kept.');
            }
        } finally {
            this._writing = null;
            if (this._pending)
                this.schedule(this._pending);
        }
    }

    // Shell does not await disable(). Flush only outstanding changes before
    // restart.sh can enable the next build. An older asynchronous write has
    // a lower sequence number and can never overwrite this one.
    flush() {
        if (this._timer)
            GLib.Source.remove(this._timer);
        this._timer = 0;
        const snapshot = this._pending ?? this._writing;
        this._pending = this._writing = null;
        if (!snapshot)
            return !this._writeFailed;
        try {
            const checkpoint = this._checkpoint(snapshot());
            if (checkpoint) {
                const flags = GLib.FileSetContentsFlags.CONSISTENT | GLib.FileSetContentsFlags.DURABLE;
                GLib.file_set_contents_full(checkpoint.file.get_path(), checkpoint.bytes, flags, 0o600);
                this._committed(checkpoint);
            }
            return true;
        } catch {
            this._writeFailed = true;
            this._report('Could not finish saving window state. Earlier checkpoints were kept.');
            return false;
        }
    }
}
