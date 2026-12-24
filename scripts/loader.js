// GNOME keeps the entry module in memory for the whole login. Load the app
// and its relative imports from the installed build's own directory each time.
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

export default class DaycatLoader extends Extension {
    async enable() {
        const [, bytes] = this.dir.get_child('revision').load_contents(null);
        const revision = new TextDecoder().decode(bytes).trim();
        if (!/^[0-9a-f]{16}$/.test(revision))
            throw new Error('Invalid Daycat build ID');

        const entry = this.dir.resolve_relative_path(`app/${revision}/extension.js`);
        const {default: Daycat} = await import(entry.get_uri());
        this._app = new Daycat(this.metadata);
        this._app.enable();
        this.revision = revision;
    }

    disable() {
        this._app?.disable();
        this._app = null;
        this.revision = null;
    }
}
