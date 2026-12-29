import Clutter from 'gi://Clutter';
import Graphene from 'gi://Graphene';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {WindowPreview} from 'resource:///org/gnome/shell/ui/windowPreview.js';

import {paintGradient, tagGradient} from './colors.js';
import {CloseDialogs} from './closeDialog.js';
import {color, contextMenu, ContextPicker} from './contextMenu.js';
import {contextLabel, contextTags, ContextSelection, WindowMarks, withWindowCounts} from './contexts.js';
import {ContextStore} from './contextStore.js';
import {showClosedNotice, showRestoreNotice} from './restoreNotice.js';
import {watchSessionEnd} from './sessionEnd.js';
import {WindowSwitcher} from './switcher.js';
import {discoverWindowKeep, WINDOWKEEP} from './windowkeep.js';
import {WindowLayouts} from './windowLayouts.js';

const {CENTER} = Clutter.ActorAlign;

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

export async function loadContexts() {
    const report = message => Main.notifyError('Daycat window state', message);
    const store = new ContextStore(report);
    try {
        return {store, snapshot: await store.startup()};
    } catch {
        report('Could not read the session folder. Saved files were left untouched.');
        return {store: null};
    }
}

export class WindowContexts {
    _panelMode = false;

    constructor(agenda, paused, dir, store, ruler, multiple) {
        // Give context-only signal connections their own lifetime. Turning
        // contexts off must leave the panel button and its calendar intact.
        const owner = this._owner = new Clutter.Actor();
        this._agenda = agenda;
        this._ruler = ruler;
        this._store = store;
        this._deferred = paused?.deferred ?? [];
        this._selection = new ContextSelection(multiple, paused?.manual);
        this._switcher = new WindowSwitcher(new WindowLayouts(dir), (window, tags) => this._marks.bind(window, tags),
            (error, restore) => this._report(error, restore), () => this._save());
        this._marks = new WindowMarks(owner, this._switcher);
        this._switcher.onRestored = window => this._refreshWindow(window);
        this._switcher.onManualClose = request => {
            if (this._closeDialogs && request.tags.length) {
                this._closeDialogs.enqueue(request);
                return;
            }
            this._closedNotice?.destroy();
            this._closedNotice = showClosedNotice(request);
            this._closedNotice.connect('destroy', () => this._closedNotice = null);
        };
        this._badges = new Map();
        this._tints = [];
        this._containers = new WeakSet();
        if (paused)
            this._switcher.resume(paused.windows, global.get_window_actors().map(actor => actor.meta_window));
        if (paused?.inherited || (paused && paused.manual !== this._selection.manual))
            this._save();
        this._stopWatching = watchSessionEnd(ending => {
            this._selection.ending = ending;
            this._applyContext();
            if (ending) {
                // Commit the intact layout once. Titles, tabs and tile groups
                // can disappear while GNOME tears down the desktop.
                this._store?.schedule(() => this.snapshot());
                this._store?.flush();
            }
        });
        Main.layoutManager.connectObject('startup-complete', () => this._switcher.backendReady(), owner);
        Main.extensionManager.connectObject('extension-state-changed', (_manager, extension) => {
            if (extension.uuid === WINDOWKEEP)
                this._switcher.backendReady();
        }, owner);
        const sync = () => this._sync();
        Main.overview.connectObject('showing', sync, 'shown', sync, owner);
        global.workspace_manager.connectObject('active-workspace-changed', sync, owner);
        Main.layoutManager.connectObject('monitors-changed', () => {
            this._clearTints();
            this._sync();
        }, owner);
        Main.uiGroup.connectObject('destroy', () => this._clear(), owner);
        discoverWindowKeep(Main.extensionManager, () => !!this._owner).catch(error =>
            console.error('Daycat could not load WindowKeep', error));
    }

    snapshot() {
        return {manual: this._selection.manual, windows: this._switcher.snapshot(), deferred: this._deferred};
    }

    _save() {
        if (!this._selection.ending)
            this._store?.schedule(() => this.snapshot());
    }

    _report(error, restore) {
        if (!restore) {
            Main.notifyError('Daycat window switching', error.message);
            return;
        }
        this._restoreNotice?.destroy();
        this._restoreNotice = showRestoreNotice(this._selection.current, restore);
        this._restoreNotice.connect('destroy', () => this._restoreNotice = null);
    }

    destroy() {
        this._closeDialogs?.destroy();
        this._restoreNotice?.destroy();
        this._closedNotice?.destroy();
        this._picker?.destroy();
        this._stopWatching();
        // Keep a temporary copy only if Level 0 cannot rely on disk.
        const unsaved = this._store?.flush() ? null : {...this.snapshot(), inherited: true};
        this._owner.destroy();
        this._owner = null;
        this._clear();
        this._switcher.destroy();
        return unsaved;
    }

    update(events, minute, day) {
        this._minute = minute;
        const hold = this._selection.temporary;
        if (hold && hold.day !== day) {
            this._selection.temporary = null;
        } else if (hold?.timer != null && this._agenda.day === day && this._agenda.eventsLoaded) {
            const timer = this._agenda.pomodoros.find(s => s.active && s.start === hold.timer);
            if (timer)
                hold.until = Math.ceil(timer.end);
            else
                this._selection.temporary = null;
        }
        // Loading the calendar after a reload is not a gap between events.
        if (!events && this._selection.following) {
            this.onChange?.();
            return;
        }
        this._selection.update(events ?? [], minute);
        this._applyContext();
    }

    get multiple() {
        return this._selection.multiple;
    }

    get selection() {
        return this._selection;
    }

    preview(target) {
        return this._switcher.preview(target);
    }

    setTemporary(choice) {
        this._selection.temporary = choice;
        this._applyContext();
    }

    setActions(actions) {
        this._actions = actions;
        this._picker?.setActions(actions);
    }

    setMultiple(multiple) {
        this._selection.multiple = multiple;
        this._selection.restore(this._selection.manual);
        this._picker?.close();
        this._gradient = null;
        this._save();
    }

    setPanelMode(panel, settings) {
        if (this._panelMode === panel)
            return;
        // Keep the global selector in the panel and per-window controls in Super.
        this._panelMode = panel;
        this._closeDialogs?.destroy();
        this._closeDialogs = panel ? new CloseDialogs(settings, this._switcher, keys => {
            this._selection.close(keys);
            this._save();
            this._applyContext();
        }) : null;
        this._picker?.destroy();
        this._picker = null;
        this._sync();
    }

    get resumeLabel() {
        const target = this._selection.temporary
            ? this._selection.targetFor(this._selection.manual) : this._selection.calendar;
        return withWindowCounts(this._selection.resumeLabel, this._switcher.preview(target));
    }

    intervalLabel(bar, action) {
        // The ruler clips bars at its edges. Show the original calendar times.
        const event = this._agenda.events.find(item => item.id === bar.id) ?? bar;
        if (!action)
            return this._selection.intervalLabel(bar.context, event);
        const {manual, label} = this._selection.plan(bar.context, action);
        const target = this._selection.targetFor(manual);
        return withWindowCounts(label ?? this._selection.intervalLabel(bar.context, event),
            this._switcher.preview(target), manual ? null : contextLabel(target));
    }

    choose(tag, action) {
        if (this._selection.ending)
            return;
        this._selection.choose(tag, action);
        this._save();
        this._applyContext();
    }

    _applyContext() {
        if (this._selection.pin && this._selection.alignPin(this._ruler.todayIntervals, this._minute))
            this._save();
        this._switcher.switchTo(this._selection.target, this._selection.ending);
        this._ruler.setPin(this._selection.temporary?.hidePin ? null : this._selection.pin);
        this._picker?.update();
        this._closeDialogs?.syncShortcut();
        this.onChange?.();
        const context = this._selection.current;
        const tags = contextTags(context);
        const old = contextTags(this._context);
        const changed = tags.length !== old.length || tags.some((tag, i) => tag.label !== old[i].label);
        if (changed) {
            this._closeDialogs?.cancel();
            this._closedNotice?.destroy();
            this._restoreNotice?.destroy();
        }
        const gradient = tags.flatMap(tag => tagGradient(tag.key, this._agenda.palette));
        if (!changed && this._palette === this._agenda.palette &&
            this._gradient?.every((color, i) => color === gradient[i]))
            return;
        this._context = context;
        this._gradient = gradient;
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

    _refreshWindow(window) {
        for (const [preview, badge] of this._badges) {
            if (preview.metaWindow === window)
                badge._daycatRefresh();
        }
        if (window === global.display.focus_window)
            this._closeDialogs?.syncShortcut();
    }

    _sync() {
        if (!this._picker && (this._panelMode || Main.overview.visible)) {
            this._picker = new ContextPicker(this._panelMode, this._selection, this._marks, this._agenda,
                (tag, action) => this.choose(tag, action));
            this._picker.setActions(this._actions ?? []);
        }
        if (!Main.overview.visible)
            return;

        if (this._context && !this._tints.length)
            this._tints = Main.layoutManager.monitors.map(monitor => overviewTint(monitor, this._gradient));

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
            this._refreshWindow(window);
        });
        more.connect('clicked', () => {
            menu ??= contextMenu(more, window, this._selection, this._marks, this._agenda,
                () => this._refreshWindow(window));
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
        badge._daycatRefresh = refresh;
        this._badges.set(preview, badge);
        preview.add_child(badge);
        refresh();
    }
}
