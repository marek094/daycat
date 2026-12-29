import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import PangoCairo from 'gi://PangoCairo';
import St from 'gi://St';

import {paintInterval} from './colors.js';
import {STEP, digits} from './timeline.js';

const {START: LEFT, CENTER} = Clutter.ActorAlign;

// The cat moves at subpixel resolution independently of the painted scale.
export class Ruler {
    constructor(settings) {
        this._settings = settings;
        this._unit = 1;
        this._lanes = [];
        this._pomodoros = [];
        this.actor = new St.Widget({layout_manager: new Clutter.BinLayout()});
        this.actor.set_text_direction(Clutter.TextDirection.LTR);
        this._scale = new St.DrawingArea({x_expand: true, y_expand: true});
        this.actor.add_child(this._scale);
        this._scale.connect('repaint', area => this._draw(area));
        settings.connectObject('changed::tick-position', () => this._scale.queue_repaint(), this.actor);

        this._cat = new St.Label({
            text: '🐈', style_class: 'daycat-cat',
            x_align: LEFT, y_align: CENTER, x_expand: true, y_expand: true,
        });
        this._cat.set_pivot_point(0.5, 0.5);
        this._cat.scale_x = -1;
        this.actor.add_child(this._cat);
        this.actor.connect('notify::width', () => this._move());
        this._cat.connect('notify::width', () => this._move());
    }

    resize(scaleFactor, panelHeight) {
        this._unit = scaleFactor;
        // Use the allocated panel, not the label's own preferred height.
        // Noto Color Emoji's line box is roughly 1.2 times its font size.
        if (panelHeight > 0) {
            const size = Math.round(0.82 * panelHeight / scaleFactor);
            this._cat.style = `font-size: ${size}px;`;
        }
        this._move();
        this._scale.queue_repaint();
    }

    setTime(now) {
        if (now.hour !== this._now?.hour || now.resting !== this._now?.resting)
            this._scale.queue_repaint();
        this._now = now;
        this._cat.opacity = now.resting ? 150 : 255;
        this._move();
    }

    _move() {
        if (this._now && this.actor.width > 0) {
            const center = this._unit / 2 + this._now.progress * (this.actor.width - this._unit);
            this._cat.translation_x = center - this._cat.width / 2;
            // Only reposition a nearby hour label when the cat crosses a pixel.
            if (this._pixel !== Math.round(center)) {
                this._pixel = Math.round(center);
                this._scale.queue_repaint();
            }
        }
    }

    update({intervals, pomodoros, range, palette}, selection, today) {
        this._range = range;
        this._palette = palette;
        this._lanes = range.lanes(intervals);
        this._pomodoros = pomodoros;
        this._selected = selection;
        this._today = today;
        this._cat.visible = today;
        this._scale.queue_repaint();
    }

    hover(slot) {
        if (this._hovered !== slot) {
            this._hovered = slot;
            this._scale.queue_repaint();
        }
    }

    _draw(area) {
        const cr = area.get_context();
        try {
            const [width, height] = area.get_surface_size();
            const unit = this._unit;
            const length = width - unit;
            const {start, end, hours, span} = this._range;
            const xAt = minutes => Math.round((minutes - start) * length / span);
            // Reflect the layout without inverting glyphs, gradients or the cat.
            const ticksAtTop = this._settings.get_string('tick-position') === 'top';
            const yAt = (y, size) => ticksAtTop ? height - y - size : y;
            const hourWidth = length / hours.length;
            if (hourWidth < 4 * unit)
                return;
            const label = PangoCairo.create_layout(cr);
            const font = area.get_theme_node().get_font().copy();
            font.set_absolute_size(11 * unit * Pango.SCALE);
            font.set_weight(Pango.Weight.SEMIBOLD);
            label.set_font_description(font);

            // Draw focus time below the scale, selection, calendar and cat.
            for (const session of this._pomodoros) {
                const left = Math.max(session.start, start);
                const right = Math.min(session.end, end);
                if (right <= left)
                    continue;
                cr.setSourceRGBA(...(session.active ? this._palette.active : this._palette.focus));
                cr.rectangle(xAt(left), 0, Math.max(1, xAt(right) - xAt(left)), height);
                cr.fill();
            }

            if (this._selected && this._selected.end > start && this._selected.start < end) {
                const left = xAt(Math.max(start, this._selected.start));
                const right = xAt(Math.min(end, this._selected.end));
                cr.setSourceRGBA(1, 1, 1, 0.17);
                cr.rectangle(left, 0, right - left, height);
                cr.fill();
            }
            if (this._hovered != null) {
                const left = xAt(this._hovered);
                cr.setSourceRGBA(1, 1, 1, 0.94);
                const bar = 2 * unit;
                cr.rectangle(left, yAt(height - bar, bar), xAt(this._hovered + STEP) - left, bar);
                cr.fill();
            }

            for (let i = 0; i <= hours.length; i++) {
                const hour = hours[i];
                const x = Math.round(i * hourWidth);
                cr.setSourceRGBA(1, 1, 1, 0.68);
                cr.rectangle(x, 0, unit, height);
                cr.fill();
                if (hour === undefined)
                    break;

                for (let minute = 5; minute < 60; minute += 5) {
                    const quarter = minute % STEP === 0;
                    const half = minute === 30;
                    const tick = Math.round(height * (half ? 0.32 : quarter ? 0.18 : 0.09));
                    cr.setSourceRGBA(1, 1, 1, half ? 0.72 : quarter ? 0.54 : 0.45);
                    cr.rectangle(xAt(hour * 60 + minute), yAt(height - tick, tick), unit, tick);
                    cr.fill();
                }

                if (hourWidth < 22 * unit && i % Math.ceil(22 * unit / hourWidth) !== 0)
                    continue;
                const current = this._today && !this._now?.resting && hour === this._now?.hour;
                label.set_text(digits(hour), -1);
                const [w, h] = label.get_pixel_size();
                const y = yAt(Math.round((height * 0.44 - h) / 2), h);
                let labelX = x + 4 * unit;
                const radius = Math.ceil(this._cat.width / 2);
                if (this._today && labelX < this._pixel + radius &&
                    labelX + w > this._pixel - radius) {
                    // Keep the entire hour readable as the cat crosses its line.
                    labelX = this._pixel + radius;
                    if (labelX + w >= x + hourWidth)
                        labelX = this._pixel - radius - w;
                    if (labelX < 0 || labelX < x - hourWidth + 5 * unit + w)
                        continue;
                }
                cr.setSourceRGBA(0, 0, 0, 0.32);
                cr.moveTo(labelX, y + unit);
                PangoCairo.show_layout(cr, label);
                cr.setSourceRGBA(1, 1, 1, current ? 1 : 0.9);
                cr.moveTo(labelX, y);
                PangoCairo.show_layout(cr, label);
            }
            this._drawEvents(cr, xAt, yAt, height);
        } finally {
            cr.$dispose();
        }
    }

    _drawEvents(cr, xAt, yAt, height) {
        const unit = this._unit;
        const top = Math.round(height * 0.44);
        const pitch = Math.min(6 * unit, (height * 0.38) / this._lanes.length);
        const thickness = Math.max(1, Math.floor(pitch - (pitch >= 3 ? unit : 0)));
        this._lanes.forEach((lane, index) => {
            const y = yAt(top + Math.floor(index * pitch), thickness + unit);
            for (const event of lane) {
                const {start, end} = event;
                const x = xAt(start);
                const width = Math.max(1, xAt(end) - x);
                const inset = width > 5 * unit ? unit : 0;
                cr.setSourceRGBA(0, 0, 0, 0.64);
                cr.rectangle(x, y, width, thickness + unit);
                cr.fill();
                paintInterval(cr, event, x + inset, y, width - 2 * inset, thickness, unit);
            }
        });
    }
}
