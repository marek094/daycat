import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

// EDS can block on remote providers. Keep its clients and live views in a
// separate process with a private JSON-lines pipe, never in the compositor.
export class Calendar {
    constructor(dir, onUpdate) {
        this._dir = dir;
        this._onUpdate = onUpdate;
        this._seq = 0;
        this._queue = [];
        this._callbacks = new Map();
    }

    _start() {
        const launcher = new Gio.SubprocessLauncher({
            flags: Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE,
        });
        launcher.setenv('GI_TYPELIB_PATH', this._dir.get_child('typelibs').get_path(), true);
        launcher.setenv('GSETTINGS_SCHEMA_DIR', this._dir.get_child('schemas').get_path(), true);
        this._process = launcher.spawnv(['/usr/bin/python3', '-B', this._dir.get_child('calendar.py').get_path()]);
        this._output = this._process.get_stdin_pipe();
        this._input = new Gio.DataInputStream({base_stream: this._process.get_stdout_pipe()});
        this._read();
    }

    send(command, callback = null) {
        if (!this._process) {
            try {
                this._start();
            } catch (e) {
                this._failed(e);
                callback?.({error: 'Calendar is unavailable.'});
                return;
            }
        }
        const request = ++this._seq;
        if (callback)
            this._callbacks.set(request, callback);
        const line = JSON.stringify({...command, request}) + '\n';
        this._queue.push(new TextEncoder().encode(line));
        if (this._queue.length === 1)
            this._write();
    }

    _write() {
        this._output.write_all_async(this._queue[0], GLib.PRIORITY_DEFAULT, null, (stream, result) => {
            if (stream !== this._output)
                return;
            try {
                stream.write_all_finish(result);
            } catch (e) {
                this._failed(e);
                return;
            }
            this._queue.shift();
            if (this._queue.length)
                this._write();
        });
    }

    _read() {
        this._input.read_line_async(GLib.PRIORITY_DEFAULT, null, (stream, result) => {
            if (stream !== this._input)
                return;
            let response;
            try {
                const [line] = stream.read_line_finish_utf8(result);
                if (line === null)
                    throw new Error('Calendar helper stopped');
                response = JSON.parse(line);
            } catch (e) {
                this._failed(e);
                return;
            }
            this._read();
            const callback = this._callbacks.get(response.request);
            this._callbacks.delete(response.request);
            this._onUpdate(response);
            callback?.(response);
        });
    }

    _failed(error) {
        console.error('Daycat calendar error', error);
        const callbacks = [...this._callbacks.values()];
        this.stop();
        const response = {error: 'Calendar is unavailable. Reopen to retry.'};
        this._onUpdate(response);
        for (const callback of callbacks)
            callback(response);
    }

    stop() {
        this._process?.force_exit();
        this._process = this._input = this._output = null;
        this._callbacks.clear();
        this._queue = [];
    }
}
