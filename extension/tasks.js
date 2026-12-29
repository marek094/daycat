import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export const MAX_LENGTH = 256;

export class TaskStore {
    constructor(extensionDir) {
        const source = Gio.SettingsSchemaSource.new_from_directory(
            extensionDir.get_child('schemas').get_path(),
            Gio.SettingsSchemaSource.get_default(), false);
        this._schema = source.lookup('org.gnome.shell.extensions.daycat', false);
        if (!this._schema)
            throw new Error('Daycat settings schema is missing');
        this._panel = new Gio.Settings({
            settings_schema: source.lookup('org.gnome.shell.extensions.daycat.preferences', false),
        });
    }

    // Keep only one day of paint data. No titles, tags or IDs, and no
    // preview events in the editable agenda or the window switcher.
    savePreview(day, zone, events, palette) {
        const colors = [...palette.gradients, palette.complete];
        const rows = events.map(({start, end, gradient, completedGradient, done}) =>
            [start, end, colors.indexOf(done ? completedGradient : gradient), done]);
        const value = new GLib.Variant('(ssa(iiib))', [day, zone, rows]);
        if (!this._panel.get_value('ruler-preview').equal(value))
            this._panel.set_value('ruler-preview', value);
    }

    preview(day, zone, palette) {
        const [date, timezone, rows] = this._panel.get_value('ruler-preview').deepUnpack();
        if (date !== day || timezone !== zone)
            return [];
        const colors = [...palette.gradients, palette.complete];
        return rows.filter(([start, end, index]) =>
            start >= 0 && start < end && end <= 1440 && colors[index])
            .map(([start, end, index, done]) => ({
                start, end, done, gradient: colors[index], completedGradient: colors[index],
            }));
    }

    _forDay(day) {
        const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
        if (!date || !GLib.Date.valid_dmy(+date[3], +date[2], +date[1]))
            throw new Error('Expected a local date in YYYY-MM-DD format');

        return new Gio.Settings({
            settings_schema: this._schema,
            path: `/org/gnome/shell/extensions/daycat/days/${day}/`,
        });
    }

    read(day) {
        return this._forDay(day).get_value('tasks').deepUnpack()
            .map(([hour, text, done]) => ({hour, text, done}));
    }

    completed(day) {
        return new Set(this._forDay(day).get_strv('completed'));
    }

    setDone(day, id, done) {
        const ids = this.completed(day);
        if (done)
            ids.add(id);
        else
            ids.delete(id);
        if (!this._forDay(day).set_strv('completed', [...ids]))
            throw new Error('Could not save completion');
    }

    write(day, tasks) {
        const rows = tasks.map(({hour, text, done}) => {
            if (!Number.isInteger(hour) || hour < 0 || hour > 23 ||
                typeof text !== 'string' || !text.trim() || text.includes('\0') ||
                [...text].length > MAX_LENGTH || typeof done !== 'boolean')
                throw new Error('Invalid task');
            return [hour, text, done];
        });
        if (!this._forDay(day).set_value('tasks', new GLib.Variant('a(isb)', rows)))
            throw new Error('Could not save tasks');
    }
}
