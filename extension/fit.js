import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {panelPadding} from './timeline.js';

const natural = actor => actor.visible ? actor.get_preferred_width(-1)[1] : 0;

function margins(panel, center) {
    // Dash to Panel reparents the taskbar, date and system menu outside
    // GNOME's left/right boxes. Measure the same visible actors as its layout.
    const dash = global.dashToPanel?.panels?.find(p => p.panel === panel);
    const elements = dash?._elementGroups?.flatMap(group => group.elements) ?? [];
    const index = elements.findIndex(item => item.actor === center);
    if (index >= 0 && !dash.geom.vertical && !dash.geom.dynamic) {
        const size = group => group.reduce((sum, item) =>
            sum + natural(item.actor), dash.geom.varPadding);
        return {
            left: size(elements.slice(0, index)),
            right: size(elements.slice(index + 1)),
            centered: elements[index].position === 'centerMonitor',
            height: dash.geom.innerSize,
        };
    }
    return {
        left: natural(panel._leftBox), right: natural(panel._rightBox),
        centered: true, height: panel.height,
    };
}

export class PanelFit {
    constructor(button, ruler) {
        this._button = button;
        this._ruler = ruler;
        this.theme = St.ThemeContext.get_for_stage(global.stage);
        button.container.width = 1;
        const queue = () => this._queue();
        Main.panel.connectObject('queue-relayout', queue, 'notify::allocation', queue, button);
        Main.panel._centerBox.connectObject('notify::height', queue, button);
        this.theme.connectObject('notify::scale-factor', queue, button);
        Main.layoutManager.connectObject('monitors-changed', queue, button);
        button.connect('notify::mapped', queue);
        button.connect('destroy', () => {
            if (this._idle)
                GLib.source_remove(this._idle);
        });
        this._queue();
    }

    _queue() {
        if (this._idle)
            return;
        this._idle = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._idle = 0;
            if (this._button.mapped)
                this._fit();
            return GLib.SOURCE_REMOVE;
        });
    }

    _fit() {
        const button = this._button;
        const panel = Main.panel;
        const center = panel._centerBox;
        const scale = this.theme.scale_factor;
        const {left, right, centered, height} = margins(panel, center);
        const others = Math.max(0, natural(center) - natural(button.container));
        const total = panel.width - others;
        const gap = Math.max(1, Math.floor(total - left - right));
        const reserve = centered
            ? Math.max(1, Math.floor(total - 2 * Math.max(left, right))) : gap;
        // Never extend through a neighboring indicator inside the center box.
        const extend = centered && !others;
        const space = extend ? gap : reserve;
        const padding = panelPadding(panel.width, space, scale);
        const offset = extend ? Math.ceil(left) - Math.round((total - reserve) / 2) : 0;
        const width = space - 2 * padding;
        const layout = [reserve, width, offset, padding, scale, height].join('/');
        if (layout === this._layout)
            return;
        this._layout = layout;
        // PanelMenu's native bin fills the button from its fixed x to the
        // bin's right edge. Reserve only the symmetric portion in Monitor
        // Center, then move the full hit area into the asymmetric gap.
        button.container.width = reserve;
        const x = reserve - width;
        button.set_position(x, 0);
        button.translation_x = offset + padding - x;
        this._ruler.actor.width = width;
        this._ruler.resize(scale, height);
    }
}
