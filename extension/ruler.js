import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import PangoCairo from 'gi://PangoCairo';
import St from 'gi://St';

import {paintInterval} from './colors.js';
import {contextTags, intervalContext} from './contexts.js';
import {STEP, digits, ghostPositions, intervalAt, intervalLane} from './timeline.js';
import {IntervalLabel} from './widgets.js';

const {START: LEFT, CENTER} = Clutter.ActorAlign;
const HOVER_THICKNESS = 7;
const KITTY_SCALE = 0.65;

function hitsCat(cat, x, y) {
    // Both the flip and the fit-to-panel scale pivot around the glyph center.
    const cx = cat.x + cat.translation_x + cat.width / 2;
    const cy = cat.y + cat.translation_y + cat.height / 2;
    return cat.visible && Math.abs(x - cx) <= cat.width * Math.abs(cat.scale_x) / 2 &&
        Math.abs(y - cy) <= cat.height * cat.scale_y / 2;
}

// Color emoji have no path to stroke. Expand the rendered glyph's alpha
// by a small disk, then cut out the original so only the rim remains.
function paintCatOutline(area, cat, radius) {
    const cr = area.get_context();
    try {
        const text = cat.clutter_text;
        // Clutter's layout is in device pixels, the drawing area in panel units.
        const scale = text.get_resource_scale();
        cr.pushGroup();
        cr.translate(radius + text.x, cat.y + text.y);
        cr.scale(1 / scale, 1 / scale);
        PangoCairo.show_layout(cr, text.get_layout());
        const mask = cr.getGroupTarget();
        cr.popGroup();

        cr.setSourceRGB(1, 1, 1);
        for (let y = -radius; y <= radius; y++) {
            for (let x = -radius; x <= radius; x++) {
                if (Math.hypot(x, y) <= radius + 0.25)
                    cr.maskSurface(mask, x, y);
            }
        }
        cr.setOperator(Cairo.Operator.DEST_OUT);
        cr.maskSurface(mask, 0, 0);
    } finally {
        cr.$dispose();
    }
}

// The cat moves at subpixel resolution independently of the painted scale.
export class Ruler {
    constructor(settings) {
        this._settings = settings;
        this._unit = 1;
        this._lanes = [];
        this._bars = [];
        this._pomodoros = [];
        this.actor = new St.Widget({layout_manager: new Clutter.BinLayout()});
        this.actor.set_text_direction(Clutter.TextDirection.LTR);
        this._tooltip = new IntervalLabel(this.actor);
        this._scale = new St.DrawingArea({x_expand: true, y_expand: true});
        this.actor.add_child(this._scale);
        this._scale.connect('repaint', area => this._draw(area));

        // Stack the panel highlight above neighboring events, then paint the
        // hovered bar on top so only its neighbors get the translucent tint.
        this._highlight = new St.Widget({
            style_class: 'panel-button daycat-interval',
            x_align: LEFT, y_align: Clutter.ActorAlign.START, x_expand: true, y_expand: true,
            reactive: false, width: 1, height: 1,
        });
        this.actor.add_child(this._highlight);
        this._hoverLine = new St.DrawingArea({
            x_align: LEFT, y_align: Clutter.ActorAlign.START, x_expand: true, y_expand: true,
            visible: false, reactive: false,
        });
        this.actor.add_child(this._hoverLine);
        this._hoverLine.connect('repaint', area => {
            const cr = area.get_context();
            try {
                const bar = this._hoverBar;
                if (bar)
                    paintInterval(cr, bar.event, 0, bar.y % 1, bar.width, bar.height, this._unit);
            } finally {
                cr.$dispose();
            }
        });
        settings.connectObject('changed::tick-position', () => {
            this.hover(null);
            this._layoutCats();
            this._scale.queue_repaint();
        }, this.actor);

        // Apply the same 40% white as interval hover once, after compositing.
        this._outline = new St.DrawingArea({
            x_align: LEFT, x_expand: true, y_expand: true,
            visible: false, reactive: false, opacity: 102,
        });
        this._outline.set_pivot_point(0.5, 0.5);
        this._outline.scale_x = -1;
        this._outline.connect('repaint', area => paintCatOutline(area, this._cat, HOVER_THICKNESS * this._unit));
        this.actor.add_child(this._outline);
        this._ghosts = [];
        this._cat = this._addCat();
        this.actor.connect('notify::allocation', () => this._layoutCats());
    }

    _addCat() {
        const cat = new St.Label({
            text: '🐈', style_class: 'daycat-cat',
            x_align: LEFT, y_align: CENTER, x_expand: true, y_expand: true,
        });
        cat.set_pivot_point(0.5, 0.5);
        cat.scale_x = -1;
        this.actor.add_child(cat);
        cat.connect('notify::allocation', () => {
            this._layoutCats();
            this._scale.queue_repaint();
        });
        return cat;
    }

    _addGhost() {
        const ghost = this._addCat();
        ghost.opacity = 232;
        ghost.add_effect(new Clutter.DesaturateEffect({factor: 1}));
        const frost = new Clutter.BrightnessContrastEffect();
        frost.set_brightness_full(0.10, 0.29, 0.42);
        ghost.add_effect(frost);
        this.actor.set_child_above_sibling(ghost, this._hoverResume ? this._hoverLine : this._cat);
        return ghost;
    }

    resize(scaleFactor, panelHeight) {
        this.hover(null);
        this._unit = scaleFactor;
        // Use the allocated panel, not the label's own preferred height.
        // Noto Color Emoji's line box is roughly 1.2 times its font size.
        if (panelHeight > 0) {
            this._catSize = Math.round(0.82 * panelHeight / scaleFactor);
            this._cat.style = `font-size: ${this._catSize}px;`;
            this._sizeGhosts();
        }
        this._layoutCats();
        this._scale.queue_repaint();
    }

    setTime(now) {
        if (now.hour !== this._now?.hour || now.resting !== this._now?.resting)
            this._scale.queue_repaint();
        this._now = now;
        this._moveTimeCat();
    }

    _midpoint({start, end}) {
        return ((start + end) / 2 - this._range.start) / this._range.span;
    }

    _moveTimeCat() {
        if (this._now && this.actor.width > 0) {
            // A manual context stays pinned even without a visible interval.
            const normal = this._now.resting ? 150 : 255;
            const faded = this._pin && !this._pin.follow;
            this._cat.opacity = this._hoverResume ? 255 : faded ? 85 : normal;
            const center = this._unit / 2 + this._now.progress * (this.actor.width - this._unit);
            this._cat.translation_x = center - this._cat.width / 2;
            if (this._hoverResume) {
                const radius = HOVER_THICKNESS * this._unit;
                this._outline.width = this._cat.width + 2 * radius;
                this._outline.translation_x = this._cat.translation_x - radius;
            }
            // Only reposition a nearby hour label when the cat crosses a pixel.
            if (this._pixel !== Math.round(center)) {
                this._pixel = Math.round(center);
                this._scale.queue_repaint();
            }
        }
    }

    update({day, intervals, pomodoros, range, palette}, selection, today, contexts) {
        // Never leave a label from an earlier calendar snapshot on screen.
        if (this._intervals !== intervals)
            this.hover(null);
        this._intervals = intervals;
        this._range = range;
        this._palette = palette;
        this._lanes = range.lanes(intervals);
        this._bars = [];
        if (contexts) {
            this._lanes.forEach((lane, index) => {
                for (const event of lane) {
                    event.lane = index;
                    event.context = intervalContext(day, event, contexts.multiple);
                }
            });
        }
        this._pomodoros = pomodoros;
        this._selected = selection;
        this._today = today;
        this._cat.visible = today;
        this._syncGhosts();
        this._scale.queue_repaint();
    }

    get todayIntervals() {
        return this._today ? this._lanes.flat() : [];
    }

    setPin(pin) {
        if (this._pin !== pin) {
            this._pin = pin;
            this.hover(null);
            this._syncGhosts();
            this._scale.queue_repaint();
        }
    }

    _syncGhosts() {
        const markers = new Set(contextTags(this._pin).map(pin => pin.marker).filter(Boolean));
        const events = markers.size ? this.todayIntervals.filter(e => markers.has(e.context?.marker)) : [];
        events.sort((a, b) => this._midpoint(a) - this._midpoint(b));
        while (this._ghosts.length > events.length)
            this._ghosts.pop().actor.destroy();
        events.forEach((event, i) => {
            if (!this._ghosts[i])
                this._ghosts.push({actor: this._addGhost()});
            this._ghosts[i].event = event;
        });
        this._sizeGhosts();
        this._layoutCats();
    }

    _sizeGhosts() {
        if (!this._catSize)
            return;
        const size = this._showKittens ? Math.round(this._catSize * KITTY_SCALE) : this._catSize;
        for (const {actor} of this._ghosts)
            actor.style = `font-size: ${size}px;`;
    }

    get _showKittens() {
        return !!(this._pin?.follow || this._pin?.others);
    }

    _layoutCats() {
        this._moveTimeCat();
        const {width, height} = this.actor;
        if (!this._ghosts.length || width <= 0 || height <= 0)
            return;
        const pixels = (width - this._unit) / this._range.span;
        const xAt = minutes => this._unit / 2 + (minutes - this._range.start) * pixels;
        const bars = this._ghosts.map(({actor, event}) => ({
            left: xAt(event.start), right: xAt(event.end), size: actor.width,
        }));
        const ticksAtTop = this._settings.get_string('tick-position') === 'top';
        ghostPositions(bars, width).forEach((x, i) => {
            const {actor, event} = this._ghosts[i];
            const lane = intervalLane(event.lane, this._lanes.length, height, this._unit, ticksAtTop);
            // Fit an outer kitten without shifting its center off the bar.
            const scale = this._showKittens && actor.height > 0
                ? Math.min(1, 2 * Math.min(lane.center, height - lane.center) / actor.height) : 1;
            actor.set_scale(-scale, scale);
            actor.translation_x = x;
            actor.translation_y = this._showKittens ? lane.center - actor.y - actor.height / 2 : 0;
        });
    }

    contextHit(x, y, ctrl, {controls, multiple}) {
        // The ghost extends the hit area, but stacked bars take priority.
        let bar = intervalAt(this._bars, x, y, this._unit);
        const ghost = this._ghosts.find(({actor, event}) =>
            (!bar || bar.event === event) && hitsCat(actor, x, y));
        if (!bar && ghost)
            bar = this._bars.find(item => item.event === ghost.event);
        if (!controls)
            return {bar}; // Level 1 still shows interval labels.
        const toggle = multiple && ctrl && bar?.event.context;
        if (!toggle && this._pin && hitsCat(this._cat, x, y))
            return {resume: true};
        const action = multiple && ghost ? 'unpin' : toggle ? 'toggle' : 'pin';
        return {bar, action};
    }

    hover(hit, contexts, refresh = false) {
        const resume = !!hit?.resume;
        const bar = resume ? null : hit?.bar;
        const marker = bar?.event.context?.marker;
        const slot = marker || resume ? null : hit?.slot;
        const changed = this._hovered !== slot || this._hoverMarker !== marker || this._hoverResume !== resume;
        const action = hit?.action;
        if (!changed && !refresh && this._hoverAction === action)
            return;
        this._hoverAction = action;
        if (resume)
            this._tooltip.show(contexts.resumeLabel, this._now.progress);
        else if (marker)
            this._tooltip.show(contexts.intervalLabel(bar.event, action), this._midpoint(bar.event));
        else
            this._tooltip.hide();
        if (!changed)
            return;

        if (this._hoverResume !== resume) {
            this._hoverResume = resume;
            this._outline.visible = resume;
            // The time cat also wins the click when cats overlap.
            if (resume)
                this._cat.add_style_pseudo_class('hover');
            else
                this._cat.remove_style_pseudo_class('hover');
            for (const {actor} of this._ghosts)
                this.actor.set_child_above_sibling(actor, resume ? this._hoverLine : this._cat);
            this._moveTimeCat();
        }

        if (marker) {
            // The theme paints its inset hover shadow inside a transparent border.
            const node = this._highlight.get_theme_node();
            const padX = 12 * this._unit + node.get_border_width(St.Side.LEFT);
            // Keep the rounded highlight centered even on the outermost lane.
            const room = Math.min(bar.y, this.actor.height - bar.y - bar.height);
            const padY = Math.min(HOVER_THICKNESS * this._unit, room) + node.get_border_width(St.Side.TOP);
            const x = Math.max(0, bar.x - padX);
            const right = Math.min(this.actor.width, bar.x + bar.width + padX);
            this._highlight.set_size(right - x, bar.height + 2 * padY);
            this._highlight.translation_x = x;
            this._highlight.translation_y = bar.y - padY;
            this._highlight.add_style_pseudo_class('hover');
            this._hoverBar = bar;
            this._hoverLine.translation_x = bar.x;
            this._hoverLine.translation_y = Math.floor(bar.y);
            this._hoverLine.set_size(bar.width, Math.ceil(bar.y + bar.height) - Math.floor(bar.y));
            this._hoverLine.show();
            this._hoverLine.queue_repaint();
        } else if (this._hoverMarker) {
            this._hoverBar = null;
            this._hoverLine.hide();
            this._highlight.remove_style_pseudo_class('hover');
        }
        this._hovered = slot;
        this._hoverMarker = marker;
        this._scale.queue_repaint();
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
            this._bars = [];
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

            const cats = this._today ? [this._pixel] : [];
            for (const {actor} of this._ghosts)
                cats.push(Math.round(actor.translation_x + actor.width / 2));
            cats.sort((a, b) => a - b);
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
                for (const center of cats) {
                    if (labelX < center + radius && labelX + w > center - radius)
                        labelX = center + radius;
                }
                if (labelX + w >= x + hourWidth) {
                    labelX = x + 4 * unit;
                    for (let j = cats.length - 1; j >= 0; j--) {
                        if (labelX < cats[j] + radius && labelX + w > cats[j] - radius)
                            labelX = cats[j] - radius - w;
                    }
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
            this._drawEvents(cr, xAt, height, ticksAtTop);
        } finally {
            cr.$dispose();
        }
    }

    _drawEvents(cr, xAt, height, ticksAtTop) {
        const unit = this._unit;
        this._lanes.forEach((lane, index) => {
            const {y, thickness} = intervalLane(index, this._lanes.length, height, unit, ticksAtTop);
            for (const event of lane) {
                const {start, end} = event;
                const x = xAt(start);
                const width = Math.max(1, xAt(end) - x);
                this._bars.push({event, x, y, width, height: thickness});
                if (this._hoverMarker && event.context?.marker === this._hoverMarker)
                    continue;
                paintInterval(cr, event, x, y, width, thickness, unit);
            }
        });
    }
}
