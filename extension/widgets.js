import Clutter from 'gi://Clutter';
import St from 'gi://St';

export function column(styleClass = '') {
    const box = new St.BoxLayout({style_class: styleClass});
    if ('orientation' in box)
        box.orientation = Clutter.Orientation.VERTICAL;
    else
        box.vertical = true; // GNOME Shell 46
    return box;
}
