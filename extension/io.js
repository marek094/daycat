import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const PRIORITY = GLib.PRIORITY_DEFAULT;

export function io(object, method, args, cancel = null) {
    return new Promise((resolve, reject) => {
        object[`${method}_async`](...args, cancel, (source, result) => {
            try {
                resolve(source[`${method}_finish`](result));
            } catch (error) {
                reject(error);
            }
        });
    });
}

// Never act on a partial listing. In particular, overlooking a second PDF
// with the same filename could associate the wrong document with a window.
export async function listFiles(dir, attributes, cancel = null, limit = Infinity) {
    let enumerator;
    try {
        enumerator = await io(dir, 'enumerate_children', [attributes,
            Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, PRIORITY], cancel);
    } catch (error) {
        if (error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
            return [];
        throw error;
    }
    try {
        const files = [];
        while (files.length <= limit) {
            const batch = await io(enumerator, 'next_files', [64, PRIORITY], cancel);
            if (!batch.length)
                return files;
            files.push(...batch);
        }
        throw new Error('Directory exceeds the lookup limit');
    } finally {
        await io(enumerator, 'close', [PRIORITY]);
    }
}

export async function readLine(stream, cancel = null) {
    const [bytes] = await io(stream, 'read_line', [PRIORITY], cancel);
    return bytes === null ? null : new TextDecoder('utf-8', {fatal: true}).decode(bytes);
}
