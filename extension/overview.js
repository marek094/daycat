import Clutter from 'gi://Clutter';
import Graphene from 'gi://Graphene';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {ensureActorVisibleInScrollView} from 'resource:///org/gnome/shell/misc/animationUtils.js';
import {CheckBox} from 'resource:///org/gnome/shell/ui/checkBox.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {WindowPreview} from 'resource:///org/gnome/shell/ui/windowPreview.js';

import {paintGradient, tagGradient} from './colors.js';
import {currentContext, WindowMarks} from './contexts.js';
import {column} from './widgets.js';

const {CENTER} = Clutter.ActorAlign;
const color = (key, palette) => '#' + tagGradient(key, palette)[0].toString(16).padStart(6, '0');

function overviewTint({x, y, width, height}, gradient) {
    // The ruler gradient only varies horizontally. Stretch one row across the
    // monitor to avoid allocating a full-resolution surface on large displays.
    const tint = new St.DrawingArea({
        x, y, width, height: 1, scale_y: height, opacity: 85, reactive: false,
    });
    tint.connect('repaint', area => {
        const cr = area.get_context();
        try {
            paintGradient(cr, gradient, 0, 0, ...area.get_surface_size());
        } finally {
            cr.$dispose();
        }
    });
    Main.layoutManager.overviewGroup.insert_child_at_index(tint, 0);
    return tint;
}

function positionBadge(badge, preview, title) {
    const source = preview.window_container;
    const close = preview._closeButton;
    const left = preview._closeButtonSide === St.Side.LEFT;
    const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
    badge.add_constraint(new Clutter.BindConstraint({
        source, coordinate: Clutter.BindCoordinate.POSITION,
    }));
    badge.add_constraint(new Clutter.AlignConstraint({
        source, align_axis: Clutter.AlignAxis.X_AXIS, factor: left ? 0 : 1,
    }));
    badge.add_constraint(new Clutter.AlignConstraint({
        source, align_axis: Clutter.AlignAxis.Y_AXIS, factor: 0,
        pivot_point: new Graphene.Point({x: -1, y: 0.5}),
    }));

    // Follow the close button's motion as Shell enlarges a hovered preview.
    const move = () => {
        const gap = close.get_preferred_width(-1)[1] / 2 + 7 * scale;
        badge.translation_x = close.translation_x + (left ? gap : -gap);
        badge.translation_y = close.translation_y;
    };
    close.connectObject('notify::translation-x', move, 'notify::translation-y', move, badge);
    move();
    const fit = () => {
        const room = Math.floor(source.width / scale) - 114;
        title.visible = room >= 50;
        if (title.visible)
            title.style = `max-width: ${Math.min(room, 180)}px;`;
    };
    source.connectObject('notify::allocation', fit, badge);
    fit();
}

function contextMenu(button, window, current, marks, agenda, refresh) {
    const menu = new PopupMenu.PopupMenu(button, 0.5, St.Side.TOP);
    Main.uiGroup.add_child(menu.actor);
    menu.actor.hide();
    new PopupMenu.PopupMenuManager(button).addMenu(menu);
    const header = new St.Label({text: 'Window contexts', style_class: 'daycat-context-heading'});
    const status = new St.Label({style_class: 'daycat-context-status'});
    const rows = column();
    const scroll = new St.ScrollView({
        style_class: 'daycat-context-list', child: rows,
        hscrollbar_policy: St.PolicyType.NEVER, overlay_scrollbars: true,
    });
    menu.box.add_child(header);
    menu.box.add_child(status);
    menu.box.add_child(scroll);

    const addRow = tag => {
        const check = new CheckBox(tag.label);
        check.add_style_class_name('daycat-context-choice');
        check.checked = marks.has(window, tag.key);
        const label = check.getLabelActor();
        label.x_expand = true;
        label.clutter_text.line_wrap = false;
        label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        if (tag.key === current?.key)
            check.child.add_child(new St.Label({text: 'Now', y_align: CENTER, opacity: 175}));
        check.child.add_child(new St.Widget({
            style_class: 'daycat-context-dot', y_align: CENTER,
            style: `background-color: ${color(tag.key, agenda.palette)};`,
        }));
        check.connect('clicked', () => {
            marks.toggle(window, tag);
            refresh();
        });
        check.connect('key-focus-in', () => ensureActorVisibleInScrollView(scroll, check));
        rows.add_child(check);
    };

    let request = 0;
    menu.connect('open-state-changed', (_menu, open) => {
        const id = ++request;
        refresh();
        if (!open)
            return;
        rows.destroy_all_children();
        status.text = 'Loading calendar tags…';
        agenda.recentContexts(({contexts = [], partial, error}) => {
            if (!menu.isOpen || id !== request)
                return;
            const tags = marks.choices(window, current, contexts);
            status.text = error || partial ? 'Some calendars are unavailable' :
                tags.length ? 'Last 30 days' : 'No tags in the last 30 days';
            tags.forEach(addRow);
            scroll.vadjustment.value = 0;
        });
    });
    // Let go of the pointer while Shell can still deliver enter events to the
    // preview. Waiting for the source to unmap can hit a half-destroyed preview.
    window.connectObject('unmanaging', () => menu.close(), menu.actor);
    Main.overview.connectObject('hiding', () => menu.close(), menu.actor);
    return menu;
}

export class WindowContexts {
    constructor(owner, agenda) {
        this._owner = owner;
        this._agenda = agenda;
        this._marks = new WindowMarks(owner);
        this._badges = new Map();
        this._tints = [];
        this._containers = new WeakSet();
        const sync = () => this._sync();
        Main.overview.connectObject('showing', sync, 'shown', sync, owner);
        global.workspace_manager.connectObject('active-workspace-changed', sync, owner);
        Main.layoutManager.connectObject('monitors-changed', () => {
            this._clearTints();
            this._sync();
        }, owner);
        Main.uiGroup.connectObject('destroy', () => this._clear(), owner);
        owner.connect('destroy', () => this._clear());
    }

    update(events, minute) {
        const context = currentContext(events, minute);
        if (context?.label === this._context?.label && this._palette === this._agenda.palette)
            return;
        this._context = context;
        this._palette = this._agenda.palette;
        this._clear();
        this._sync();
    }

    _clearTints() {
        for (const tint of this._tints)
            tint.destroy();
        this._tints = [];
    }

    _clear() {
        this._clearTints();
        for (const badge of this._badges.values())
            badge.destroy();
    }

    _sync() {
        if (!Main.overview.visible)
            return;

        if (this._context && !this._tints.length) {
            const gradient = tagGradient(this._context.key, this._palette);
            this._tints = Main.layoutManager.monitors.map(monitor => overviewTint(monitor, gradient));
        }

        // Shell creates a separate preview for each workspace a window is on.
        // Watch only the window containers, leaving Shell's gestures intact.
        const display = Main.overview._overview.controls._workspacesDisplay;
        for (const view of display?._workspacesViews ?? []) {
            const container = view.getActiveWorkspace()?._container;
            if (!container)
                continue;
            if (!this._containers.has(container)) {
                this._containers.add(container);
                container.connectObject('child-added', (_actor, child) => this._attach(child),
                    this._owner);
            }
            for (const preview of container)
                this._attach(preview);
        }
    }

    _attach(preview) {
        if (!(preview instanceof WindowPreview) || this._badges.has(preview))
            return;
        const current = this._context;
        const window = preview.metaWindow;
        const badge = new St.BoxLayout({style_class: 'daycat-context'});
        const main = new St.Button({can_focus: true, toggle_mode: true, visible: !!current,
            style_class: 'daycat-context-toggle'});
        const content = new St.BoxLayout({style_class: 'daycat-context-content'});
        const icon = new St.Icon({y_align: CENTER});
        const title = new St.Label({y_align: CENTER, text: 'Contexts'});
        content.add_child(icon);
        main.set_child(content);
        badge.add_child(main);
        const options = new St.BoxLayout({style_class: 'daycat-context-content'});
        // Keep the emoji visible when the title changes or the preview is narrow.
        const labelBox = current ? content : options;
        labelBox.add_child(new St.Label({y_align: CENTER, text: '🐈',
            style_class: 'daycat-context-emoji'}));
        labelBox.add_child(title);
        options.add_child(new St.Icon({icon_name: 'pan-down-symbolic', y_align: CENTER}));
        const more = new St.Button({can_focus: true, child: options,
            style_class: 'daycat-context-more', accessible_name: 'Daycat, window contexts'});
        badge.add_child(more);
        positionBadge(badge, preview, title);

        let menu;
        const visibility = () => {
            if (!preview.label_actor)
                return;
            badge.visible = preview.overlayEnabled && !preview.inDrag &&
                (main.checked || preview.label_actor.visible || main.hover || more.hover ||
                main.has_key_focus() || more.has_key_focus() || !!menu?.isOpen);
        };
        const refresh = () => {
            if (current) {
                main.checked = this._marks.has(window, current.key);
                const action = main.checked ? `Remove from ${current.label}` : `Add to ${current.label}`;
                main.accessible_name = `Daycat, ${action}`;
                title.text = current.label;
                icon.icon_name = main.checked ? 'object-select-symbolic' : 'list-add-symbolic';
                badge.style = main.checked ? `border-color: ${color(current.key, this._palette)};` : null;
            }
            visibility();
        };
        main.connect('clicked', () => {
            this._marks.toggle(window, current);
            refresh();
        });
        more.connect('clicked', () => {
            menu ??= contextMenu(more, window, current, this._marks, this._agenda, refresh);
            menu.toggle();
        });
        badge.connect('destroy', () => {
            menu?.destroy();
            this._badges.delete(preview);
        });
        preview.connectObject('notify::overlay-enabled', refresh,
            'drag-begin', visibility, 'drag-end', refresh, badge);
        preview.label_actor.connectObject('notify::visible', visibility, badge);
        main.connect('notify::hover', visibility);
        more.connect('notify::hover', visibility);
        this._badges.set(preview, badge);
        preview.add_child(badge);
        refresh();
    }
}
