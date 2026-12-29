import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export function column(styleClass = '') {
    const box = new St.BoxLayout({style_class: styleClass});
    if ('orientation' in box)
        box.orientation = Clutter.Orientation.VERTICAL;
    else
        box.vertical = true; // GNOME Shell 46
    return box;
}

// One native dash label for the whole ruler. Moving directly between bars
// updates it immediately, while passing across the panel never flashes it.
export class IntervalLabel {
    constructor(ruler) {
        this._ruler = ruler;
        const label = this._label = new St.Label({
            style_class: 'dash-label', visible: false, reactive: false,
            style: 'max-width: 34em;',
        });
        // Keep the time or action at the end of long context names visible.
        label.clutter_text.ellipsize = Pango.EllipsizeMode.MIDDLE;
        Main.layoutManager.addChrome(label);
        ruler.connectObject('destroy', () => label.destroy(), 'notify::mapped', () => {
            if (!ruler.mapped)
                this.hide();
        }, label);
        label.connect('destroy', () => this._cancel());
    }

    _cancel() {
        if (this._timer)
            GLib.Source.remove(this._timer);
        this._timer = 0;
    }

    hide() {
        this._cancel();
        this._label.hide();
    }

    show(text, progress) {
        this._cancel();
        if (this._label.visible) {
            this._place(text, progress);
            return;
        }
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
            this._timer = 0;
            this._label.opacity = 0;
            this._place(text, progress);
            this._label.ease({opacity: 255, duration: 150, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
            return GLib.SOURCE_REMOVE;
        });
    }

    _place(text, progress) {
        const monitor = Main.layoutManager.findMonitorForActor(this._ruler);
        if (!monitor || !this._ruler.mapped)
            return;
        const label = this._label;
        label.text = text;
        label.show();
        const [x, y] = this._ruler.get_transformed_position();
        const [width, height] = this._ruler.get_transformed_size();
        const [, w] = label.get_preferred_width(-1);
        const [, h] = label.get_preferred_height(w);
        const gap = label.get_theme_node().get_length('-x-offset');
        const left = Math.max(monitor.x, Math.min(x + width * progress - w / 2, monitor.x + monitor.width - w));
        const top = y < monitor.y + monitor.height / 2 ? y + height + gap : y - h - gap;
        label.set_position(Math.round(left), Math.round(top));
    }
}
