import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {appKind} from '../extension/windowProtocols.js';
import {notebook, project, windowState} from '../extension/windowState.js';

function equal(actual, expected) {
    if (JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

for (const [id, kind] of [
    ['org.gnome.Nautilus', 'files'], ['org.gnome.Papers', 'viewer'], ['org.gnome.Evince', 'viewer'],
    ['com.github.xournalpp.xournalpp', 'notes'], ['xournalpp_xournalpp', 'notes'],
    ['com.microsoft.VSCode', 'code'], ['code', 'code'], ['org.gnome.Ptyxis', 'terminal'],
    ['org.gnome.Terminal', 'terminal'], ['brave-browser', 'brave'], ['com.brave.Browser', 'brave'],
]) {
    equal(appKind(`${id}.desktop`), kind);
    equal(appKind('unknown.desktop', null, id), kind);
}
equal(appKind('not-code.desktop', null), null);
const cancel = new Gio.Cancellable();
for (const kind of ['brave', 'terminal', 'code'])
    equal(await windowState(kind, {}, cancel), null);

const folders = [{folderUri: 'file:///home/test/Day%20one'}];
const codeTitle = 'main.js - Day one - Visual Studio Code';
equal(project(folders, codeTitle), folders[0].folderUri);
equal(project(folders, 'Day one - Visual Studio Code'), folders[0].folderUri);
equal(project(folders, '● ' + codeTitle), null);
equal(project(folders, 'main.js - Day two - Visual Studio Code'), null);
equal(project([{...folders[0], remoteAuthority: 'remote'}], codeTitle), null);
equal(project([...folders, {folderUri: 'file:///somewhere/Day%20one'}], codeTitle), null);

const notes = ['xournalpp', '/tmp/Study notes.xopp'];
const title = 'Study notes.xopp - Xournal++';
equal(notebook(notes, title), 'file:///tmp/Study%20notes.xopp');
equal(notebook(notes, '*' + title), null);
equal(notebook(notes, 'Other.xopp - Xournal++'), null);
equal(notebook([...notes, '/tmp/Other.xopp'], title), null);
equal(notebook(['xournalpp', 'relative.xopp'], 'relative.xopp - Xournal++'), null);
equal(notebook(['xournalpp', 'https://example.com/note.xopp'], 'note.xopp - Xournal++'), null);

// Match the actual window even if the viewer has multiple documents open.
const dir = Gio.File.new_for_path(GLib.dir_make_tmp('daycat-state-XXXXXX'));
const first = dir.get_child('One #1.pdf');
const second = dir.get_child('Two.pdf');
const subdir = dir.get_child('sub');
const sameName = subdir.get_child(first.get_basename());
const streams = [];
const viewer = {
    get_pid: () => GLib.file_read_link('/proc/self'),
    get_title: () => 'One #1.pdf',
};
try {
    for (const file of [first, second])
        GLib.file_set_contents(file.get_path(), 'test');
    streams.push(first.read(null));
    equal(await windowState('viewer', viewer, cancel), {kind: 'viewer', uri: first.get_uri()});
    equal(await windowState('viewer', {...viewer, get_title: () => 'Unknown.pdf'}, cancel), null);
    streams.push(second.read(null));
    equal(await windowState('viewer', viewer, cancel), {kind: 'viewer', uri: first.get_uri()});
    for (const separator of ['–', '—', '-']) {
        const titled = {...viewer, get_title: () => `Research paper ${separator} One #1.pdf`};
        equal(await windowState('viewer', titled, cancel), {kind: 'viewer', uri: first.get_uri()});
    }
    equal(await windowState('viewer', {...viewer, get_title: () => 'Other One #1.pdf'}, cancel), null);
    subdir.make_directory(null);
    GLib.file_set_contents(sameName.get_path(), 'test');
    streams.push(sameName.read(null));
    equal(await windowState('viewer', viewer, cancel), null);
    streams.shift().close(null);
    viewer.get_title = () => 'Two.pdf';
    equal(await windowState('viewer', viewer, cancel), {kind: 'viewer', uri: second.get_uri()});
} finally {
    for (const stream of streams)
        stream.close(null);
    for (const file of [first, second, sameName, subdir, dir])
        file.delete(null);
}
print('Window content tests passed');
