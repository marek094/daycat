import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {io, readLine} from './io.js';
import {queueWindowMatch, WINDOWKEEP, windowKeepAvailable} from './windowkeep.js';
import {browserFrame, correctFrame, rememberFrame} from './windowGeometry.js';
import {loadAssistant, placementProfile, planTile, tilePartners} from './tiling.js';
import {appKind, encodeApplication, isBrowser} from './windowProtocols.js';
import {accessible, childPids, windowState} from './windowState.js';

function launcher(appId, current = null) {
    const app = Shell.AppSystem.get_default().lookup_app(appId);
    const info = app?.get_app_info();
    if (!info || info.get_id() !== appId || !info.get_filename() ||
        !GLib.file_test(info.get_filename(), GLib.FileTest.IS_REGULAR) ||
        !info.get_executable() || !GLib.find_program_in_path(info.get_executable()))
        return null;
    // Activating a single-instance app could focus an unrelated document.
    if (!info.list_actions().includes('new-window') &&
        (info.get_boolean('DBusActivatable') || info.get_boolean('SingleMainWindow')) &&
        app.get_windows().some(window => window !== current))
        return null;
    return info;
}

function appIdFor(window) {
    return Shell.WindowTracker.get_default().get_window_app(window)?.get_id();
}

// Only pass application-specific options to a launcher we recognize.
function contentLauncher(info, kind) {
    if (!info)
        return false;
    const executable = GLib.path_get_basename(info.get_executable());
    switch (kind) {
    case 'files':
        return executable === 'nautilus';
    case 'terminal':
        return ['ptyxis', 'gnome-terminal'].includes(executable);
    case 'code':
        return ['code', 'code-insiders'].includes(executable);
    case 'brave':
        return ['brave-browser', 'brave-browser-stable', 'brave-browser-beta', 'brave-browser-nightly'].includes(executable);
    case 'chrome':
        return ['google-chrome', 'google-chrome-stable', 'google-chrome-beta', 'google-chrome-unstable'].includes(executable);
    case 'firefox':
        return ['firefox', 'firefox-esr'].includes(executable) ||
            (info.get_id() === 'firefox_firefox.desktop' && executable === 'env' &&
                GLib.file_test('/snap/bin/firefox', GLib.FileTest.IS_EXECUTABLE));
    default:
        return true;
    }
}

function openBrowser(info, state, frame, urls = state.urls) {
    const executable = info.get_executable();
    const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
    if (state.kind === 'firefox') {
        const firefox = GLib.path_get_basename(executable) === 'env' ? '/snap/bin/firefox' : executable;
        // Firefox groups multiple positional URLs in one new window.
        // --new-tab would instead target an existing browser window.
        const mode = urls.length === 1 ? ['--new-window'] : [];
        launcher.spawnv([firefox, '-P', state.profile, ...mode, ...urls]);
        return;
    }
    if (state.kind === 'brave')
        launcher.setenv('GNOME_ACCESSIBILITY', '1', true);
    const bounds = frame ? [`--window-position=${frame.x},${frame.y}`,
        `--window-size=${frame.width},${frame.height}`] : [];
    launcher.spawnv([executable, '--no-first-run', `--profile-directory=${state.profile}`,
        ...bounds, '--new-window', ...urls]);
}

function openContent(info, state, context) {
    const executable = info.get_executable();
    const file = Gio.File.new_for_uri(state.uri);
    if (state.kind === 'terminal') {
        const ptyxis = GLib.path_get_basename(executable) === 'ptyxis';
        // A standalone Ptyxis process isolates these tabs from other windows.
        // Both flags are needed to avoid reloading the last global session.
        const mode = ptyxis ? ['--standalone', '--new-window'] : ['--window'];
        const args = [executable, ...mode, `--working-directory=${file.get_path()}`];
        if (!ptyxis) {
            for (const uri of state.tabs ?? [])
                args.push('--tab', `--working-directory=${Gio.File.new_for_uri(uri).get_path()}`);
        }
        Gio.Subprocess.new(args, Gio.SubprocessFlags.NONE);
    } else if (state.kind === 'files' || state.kind === 'code') {
        // D-Bus Open may navigate an unmarked window.
        Gio.Subprocess.new([executable, '--new-window', file.get_path()], Gio.SubprocessFlags.NONE);
    } else {
        info.launch([file], context);
    }
}

// Target this new instance's unique bus name. A global "ptyxis --tab" could
// otherwise put restored tabs into whichever terminal the user just focused.
function addTerminalTabs(window, tabs, cancel) {
    const owner = window.get_gtk_unique_bus_name();
    const path = window.get_gtk_application_object_path();
    if (!owner || !path || sameProcess(window).length !== 1)
        return;
    const bytes = text => new TextEncoder().encode(text + '\0');
    for (const uri of tabs) {
        const options = new GLib.Variant('a{sv}', {
            tab: new GLib.Variant('b', true),
            'working-directory': new GLib.Variant('ay', bytes(Gio.File.new_for_uri(uri).get_path())),
        });
        const args = new GLib.Variant('(oaaya{sv})',
            ['/org/gnome/Daycat/Terminal', [bytes('ptyxis')], {options}]);
        Gio.DBus.session.call(owner, path, 'org.gtk.Application', 'CommandLine', args,
            null, Gio.DBusCallFlags.NO_AUTO_START, 2500, cancel, (bus, result) => {
                try {
                    bus.call_finish(result);
                } catch (error) {
                    if (!cancel.is_cancelled())
                        console.warn('Daycat could not reopen a terminal tab', error);
                }
            });
    }
}

// A context can resume with closed windows before the first new capture.
// Check the enabled WindowKeep version both before closing and on return.
async function restoreManager(extension) {
    const {RestoreManager} = await import(extension.dir.get_child('restore.js').get_uri());
    const methods = ['start', 'prepareWorkspaces', 'watch', 'advance', 'place', 'finish', 'destroy'];
    return methods.every(name => typeof RestoreManager?.prototype[name] === 'function')
        ? RestoreManager : null;
}

function hasDialog(window) {
    let hasDialog = false;
    window.foreach_transient(() => {
        hasDialog = true;
        return false;
    });
    return hasDialog;
}

function kindFor(window) {
    return appKind(appIdFor(window), window.get_gtk_application_id(), window.get_wm_class());
}

function sameProcess(window) {
    return global.get_window_actors().map(actor => actor.meta_window)
        .filter(w => w?.get_pid() === window.get_pid() && w.get_window_type() === Meta.WindowType.NORMAL);
}

export class WindowLayouts {
    constructor(dir) {
        this._browser = dir.resolve_relative_path('specializations/browser.py').get_path();
        this._braveClose = dir.resolve_relative_path('specializations/brave/close.py').get_path();
        this._browserIds = new WeakMap();
        this._browserTabs = new WeakMap();
        this._frameChecks = new Map();
        this._marked = new Map();
        this._cancel = new Gio.Cancellable();
        this._restores = new Set();
        this._skipped = new Set();
        this._mutter = new Gio.Settings({schema_id: 'org.gnome.mutter'});
    }

    async _browserRequest(request) {
        const helper = Gio.Subprocess.new(['/usr/bin/python3', '-I', '-B', this._browser],
            Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE);
        const [, json] = await io(helper, 'communicate_utf8', [JSON.stringify(request)], this._cancel);
        return JSON.parse(json);
    }

    // Read the browser's own current session on demand, outside Shell. The
    // helper uses window geometry and interaction times for the initial match.
    // Keep that browser ID even if the user resizes a window or changes tabs.
    async _tabs(window, kind, appId) {
        const pid = window.get_pid();
        const peers = sameProcess(window);
        const target = peers.indexOf(window);
        if (target < 0)
            return null;
        const now = global.display.get_current_time_roundtrip();
        const wall = Math.floor(GLib.get_real_time() / 1000);
        const windows = peers.map(w => {
            const {width, height} = w.get_buffer_rect();
            const frame = w.get_frame_rect();
            return {title: w.get_title(), size: [width, height], frame: [frame.width, frame.height],
                time: wall - ((now - w.get_user_time()) >>> 0)};
        });
        const state = await this._browserRequest({kind, pid, windows, target, previous: this._browserIds.get(window)});
        if (state) {
            encodeApplication(appId, state); // validate before accepting helper output
            this._browserIds.set(window, {profile: state.profile, id: state.id});
        }
        return state;
    }

    get ready() {
        return !Main.layoutManager._startingUp && this._available(Main.extensionManager.lookup(WINDOWKEEP));
    }

    _available(extension) {
        // WindowKeep aborts a dynamic workspace restore on Shell versions
        // without these two methods. Check before asking an app to close.
        return windowKeepAvailable(extension) && extension.stateObj._settings &&
            !this._cancel.is_cancelled() && (!this._mutter.get_boolean('dynamic-workspaces') ||
                (typeof Main.wm.blockWorkspaceUpdates === 'function' &&
                 typeof Main.wm.unblockWorkspaceUpdates === 'function'));
    }

    // Chromium can send another Wayland configure after its first frame.
    // Check briefly, and immediately yield to user moves or monitor changes.
    _checkFrame(window, target, workspace, monitor, tiled = false) {
        this._frameChecks.get(window)?.();
        // A keyboard shortcut can untile or replace a tile without a grab.
        const appliedTile = tiled && window.isTiled ? window.tiledRect : null;
        let checks = 0;
        const grab = global.display.connect('grab-op-begin', (_display, grabbed) => {
            if (grabbed === window || (tiled && grabbed?.isTiled))
                stop();
        });
        const monitors = Main.layoutManager.connect('monitors-changed', () => stop());
        const timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 180, () => {
            if (!window.get_compositor_private() || window.is_fullscreen() ||
                (appliedTile && (!window.isTiled || window.tiledRect !== appliedTile))) {
                stop();
                return GLib.SOURCE_REMOVE;
            }
            if (window.get_workspace() !== workspace && workspace?.index() >= 0)
                window.change_workspace(workspace);
            if (window.get_monitor() !== monitor && Main.layoutManager.monitors[monitor])
                window.move_to_monitor(monitor);
            const flags = window.get_maximize_flags?.() ?? window.get_maximized?.();
            if (flags && (!tiled || flags === Meta.MaximizeFlags.BOTH)) {
                if (typeof window.set_unmaximize_flags === 'function') {
                    window.set_unmaximize_flags(Meta.MaximizeFlags.BOTH);
                    window.unmaximize();
                } else {
                    window.unmaximize(Meta.MaximizeFlags.BOTH);
                }
            }
            correctFrame(window, target);
            if (++checks === 12) {
                stop();
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
        const stop = () => {
            GLib.Source.remove(timer);
            global.display.disconnect(grab);
            Main.layoutManager.disconnect(monitors);
            this._frameChecks.delete(window);
        };
        this._frameChecks.set(window, stop);
    }

    tilePartners(window) {
        return tilePartners(Main.extensionManager, this._marked, window);
    }

    // WindowKeep may still be placing this window. Capture the current
    // frame without changing the target of an in-progress restore.
    checkpoint(window, profile) {
        const [saved] = profile.windows;
        const copy = {...profile, windows: [{...saved, absolute: {...saved.absolute}}]};
        rememberFrame(copy, window, this.tilePartners(window));
        return copy;
    }

    resume(window, profile) {
        const saved = profile?.windows[0];
        if (isBrowser(profile?.content?.kind) && saved.pid === window.get_pid() &&
            saved.stableSequence === window.get_stable_sequence()) {
            const {id, profile: name} = profile.content;
            this._browserIds.set(window, {id, profile: name});
        }
    }

    watch(window, changed, getProfile, save, id) {
        this._marked.set(window, id);
        const kind = kindFor(window);
        const signals = [];
        const track = (signal, callback) => signals.push(window.connect(signal, callback));
        for (const signal of ['position-changed', 'size-changed', 'workspace-changed',
            'notify::minimized', 'notify::maximized-horizontally', 'notify::maximized-vertically'])
            track(signal, save);
        track('unmanaging', () => {
            const profile = getProfile();
            if (profile)
                rememberFrame(profile, window, this.tilePartners(window));
        });
        let timer = 0;
        if (isBrowser(kind)) {
            const prior = getProfile()?.content;
            if (prior?.kind === kind)
                this._browserTabs.set(window, prior);
            // Firefox can take two session writes to include a new window.
            // Skip a retry if a successful capture has already replaced the
            // old tabs, and never poll an idle window indefinitely.
            const refresh = (retry = false, repeat = kind === 'firefox') => {
                if (timer)
                    GLib.Source.remove(timer);
                const previous = this._browserTabs.get(window);
                timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, kind === 'firefox' ? 16000 : 3000, () => {
                    timer = 0;
                    if (!retry || this._browserTabs.get(window) === previous) {
                        if (repeat)
                            refresh(true, false);
                        changed();
                    }
                    return GLib.SOURCE_REMOVE;
                });
            };
            track('notify::title', () => refresh());
            if (!prior)
                refresh(true);
        } else if (kind) {
            track('notify::title', changed);
        }
        // Two directories can have the same basename. Also watch Nautilus'
        // per-window locations so a manual close remembers the right one.
        const owner = window.get_gtk_unique_bus_name();
        const path = window.get_gtk_window_object_path();
        let locations;
        if (kind === 'files' && owner && path) {
            locations = Gio.DBus.session.signal_subscribe(owner, 'org.freedesktop.DBus.Properties',
                'PropertiesChanged', '/org/freedesktop/FileManager1', 'org.freedesktop.FileManager1',
                Gio.DBusSignalFlags.NONE, (_bus, _name, _path, _iface, _signal, params) => {
                    if (params.deepUnpack()[1].OpenWindowsWithLocations?.deepUnpack()[path])
                        changed();
                });
        }
        return () => {
            this._marked.delete(window);
            for (const id of signals)
                window.disconnect(id);
            if (timer)
                GLib.Source.remove(timer);
            this._browserTabs.delete(window);
            this._browserIds.delete(window);
            this._frameChecks.get(window)?.();
            if (locations)
                Gio.DBus.session.signal_unsubscribe(locations);
        };
    }

    async capture(window, label) {
        const extension = Main.extensionManager.lookup(WINDOWKEEP);
        if (!this._available(extension) ||
            window.get_window_type() !== Meta.WindowType.NORMAL || window.get_transient_for())
            return null;
        const id = appIdFor(window);
        const info = id?.endsWith('.desktop') && launcher(id, window);
        if (!info)
            return null;
        // Only a registered desktop ID can encode and reopen app-specific
        // data. A matching WM class alone is insufficient for a custom launcher.
        const kind = appKind(id);
        let state = null;
        // Ptyxis shares a process across windows. Don't borrow another
        // window's shell directories when that mapping is ambiguous.
        if (kind && contentLauncher(info, kind) && (kind !== 'terminal' || sameProcess(window).length === 1)) {
            if (isBrowser(kind)) {
                state = await this._tabs(window, kind, id).catch(() => null);
                // Session files can be temporarily unavailable during a write.
                // Reuse only tabs verified for this exact Meta.Window.
                if (state)
                    this._browserTabs.set(window, state);
                else
                    state = this._browserTabs.get(window) ?? null;
            } else {
                state = await windowState(kind, window, this._cancel);
            }
        }
        const sequence = window.get_stable_sequence();
        const [{capture}, RestoreManager, {validateProfile}] = await Promise.all([
            import(extension.dir.get_child('capture.js').get_uri()),
            restoreManager(extension),
            import(extension.dir.get_child('model.js').get_uri()),
        ]);
        if (!this._available(extension) || !RestoreManager)
            return null;
        const profile = await capture(label, new Set([window]), this._cancel);
        const [saved] = profile.windows;
        if (profile.windows.length !== 1 || saved.stableSequence !== sequence || saved.appId !== id)
            return null;
        // Automatic switches use installed desktop launchers only.
        saved.command = null;
        rememberFrame(profile, window, this.tilePartners(window));
        validateProfile(profile);
        // App data belongs to Daycat, separate from user-saved WindowKeep layouts.
        profile.content = state;
        return profile;
    }

    // Nautilus 50 opens one window per folder. Give each its own record
    // so the next context switch also closes those additional windows.
    restoreProfiles(profile) {
        const state = profile.content;
        if (state?.kind !== 'files' || !state.tabs)
            return [profile];
        return [state.uri, ...state.tabs].map(uri => ({...profile, content: {kind: 'files', uri}}));
    }

    skipped(window) {
        if (!this._available(Main.extensionManager.lookup(WINDOWKEEP)))
            return;
        const app = Shell.WindowTracker.get_default().get_window_app(window);
        this._skipped.add(app?.get_name() ?? 'Unknown app');
        if (this._notice)
            return;
        this._notice = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
            this._notice = 0;
            Main.notify('Daycat left windows open',
                `No usable launcher or layout for ${[...this._skipped].join(', ')}.`);
            this._skipped.clear();
            return GLib.SOURCE_REMOVE;
        });
    }

    // Prepare before window.delete(), then authorize just the new prompt
    // while the same marked window is still leaving this context.
    async prepareClose(window) {
        if (kindFor(window) !== 'brave' || !window.get_title())
            return null;
        const pid = window.get_pid();
        const title = window.get_title();
        const {width, height} = window.get_buffer_rect();
        const matches = w => {
            const rect = w.get_buffer_rect();
            return w.get_title() === title && rect.width === width && rect.height === height;
        };
        if (pid <= 0 || sameProcess(window).filter(matches).length !== 1)
            return null;
        const request = JSON.stringify({pid, title, size: [width, height]});
        // Keep writes below PIPE_BUF. Only a short control word follows.
        if (new TextEncoder().encode(request).length > 4000)
            return null;
        const cancel = this._cancel;
        let input;
        const stop = () => input?.close(null);
        try {
            const helper = Gio.Subprocess.new(['/usr/bin/python3', '-I', '-B', this._braveClose],
                Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE);
            input = new Gio.DataOutputStream({base_stream: helper.get_stdin_pipe()});
            const output = new Gio.DataInputStream({base_stream: helper.get_stdout_pipe()});
            input.put_string(request + '\n', cancel);
            if (await readLine(output, cancel) === 'ready') {
                return {
                    stop,
                    async confirm(stillAway) {
                        try {
                            input.put_string('watch\n', cancel);
                            if (await readLine(output, cancel) === 'prompt' && stillAway() &&
                                matches(window) && !hasDialog(window))
                                input.put_string('confirm\n', cancel);
                        } catch {
                            // Brave closed without a prompt or the helper exited.
                        }
                    },
                };
            }
        } catch {
            // Accessibility is optional. Still request a normal close.
        }
        stop();
        return null;
    }

    canClose(window, profile) {
        return appIdFor(window) === profile.windows[0].appId && window.can_close() &&
            !window.get_transient_for() && !hasDialog(window);
    }

    close(window, profile, partners) {
        const [saved] = profile.windows;
        const keep = Main.extensionManager.lookup(WINDOWKEEP);
        if (!this._available(keep) || !this.canClose(window, profile) ||
            saved.stableSequence !== window.get_stable_sequence() ||
            !contentLauncher(launcher(saved.appId, window), profile.content?.kind) ||
            (profile.content && saved.title !== window.get_title()))
            return false;
        // Freeze the final frame before teardown can move or resize it.
        rememberFrame(profile, window, partners);
        // Timer callbacks have no input event and can yield a zero timestamp.
        window.delete(global.get_current_time() || global.display.get_current_time_roundtrip());
        return true;
    }

    async reopen(profile, bind) {
        const extension = Main.extensionManager.lookup(WINDOWKEEP);
        if (!this._available(extension))
            return;
        const RestoreManager = await restoreManager(extension);
        const {signature, validateProfile} = await import(extension.dir.get_child('model.js').get_uri());
        // Check the installed WindowKeep schema again after an upgrade,
        // before any filesystem lookup, workspace change or application launch.
        validateProfile(profile);
        const state = profile.content;
        profile = placementProfile(profile);
        const [saved] = profile.windows;
        const assistant = saved.tiling ? await loadAssistant(Main.extensionManager) : null;
        if (state?.uri && !await accessible(state, this._cancel).catch(() => false))
            throw new Error('Saved file or folder unavailable. Kept for the next context switch.');
        if (!this._available(extension) || !RestoreManager)
            return;
        const info = launcher(saved.appId);
        if (!contentLauncher(info, state?.kind))
            throw new Error(`The launcher for ${saved.appId} is no longer available.`);

        const app = Shell.AppSystem.get_default().lookup_app(saved.appId);
        // A cold browser can append every argument to the session it already
        // restores. Check its profile before sending any URLs, then recheck
        // the live windows in case the user started the browser meanwhile.
        let startup = null;
        if (isBrowser(state?.kind) && !app.get_windows().length) {
            startup = await this._browserRequest({
                op: 'startup', kind: state.kind, profile: state.profile, urls: state.urls,
                executable: GLib.path_get_basename(info.get_executable()),
            }).catch(() => null);
            if (!this._available(extension))
                return;
        }
        const running = new Set(app.get_windows().map(w => w.get_pid()));
        const resume = !running.size && startup === 'resume';
        let waitingForSession = !running.size && startup === 'separate';
        const newWindow = running.size > 0 && info.list_actions()
            .find(action => ['new-window', 'new-empty-window'].includes(action));
        const cancel = this._cancel;
        const layouts = this;
        const terminalTabs = state?.kind === 'terminal' && state.tabs &&
            GLib.path_get_basename(info.get_executable()) === 'ptyxis';
        let pid = 0;
        let restored = false;
        // WindowKeep normally reuses existing same-app windows. Let it handle
        // geometry and state, but only admit windows born during this launch.
        class NewWindowRestore extends RestoreManager {
            prepareWorkspaces(op) {
                super.prepareWorkspaces(op);
                op.launched.add(saved.id); // Daycat handles launching.
            }

            advance(op) {
                if (op.pending.length && op.candidates.size)
                    queueWindowMatch(op, () => super.advance(op));
                else
                    super.advance(op);
            }

            watch(op, window) {
                if (op.state === 'preparing' || op.existing.has(window))
                    return;
                if (waitingForSession) {
                    // This session has different tabs. Leave it unmarked
                    // and let WindowKeep see only the subsequent new window.
                    const mapped = () => {
                        if (!waitingForSession || !window.mapped || window.get_window_type() !== Meta.WindowType.NORMAL ||
                            appIdFor(window) !== saved.appId)
                            return;
                        waitingForSession = false;
                        try {
                            openBrowser(info, state, browserFrame(profile, signature(op.outputs)));
                        } catch (error) {
                            this.finish('partial', error.message);
                        }
                    };
                    op.signals.connect(window, 'notify::mapped', mapped);
                    mapped();
                    return;
                }
                if (state?.uri) {
                    this.watchContent(op, window);
                    return;
                }
                const candidate = window.get_pid();
                // A new-window action can be handled by the running instance.
                if (!pid || pid === candidate || (newWindow && running.has(candidate))) {
                    super.watch(op, window);
                } else {
                    // A desktop entry can start a wrapper. Only accept its direct children.
                    childPids(pid, cancel).then(children => {
                        if (children.includes(candidate) && this.operation === op && window.get_compositor_private())
                            super.watch(op, window);
                    }, () => {}); // The launcher may already have exited.
                }
            }

            // Files may reuse its process and display a placeholder before
            // navigation finishes. Give WindowKeep only a confirmed match.
            watchContent(op, window) {
                let pending = false;
                const timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 120, () => {
                    if (restored || !window.get_compositor_private() ||
                        (window.mapped && window.get_window_type() !== Meta.WindowType.NORMAL)) {
                        op.sources.delete(timer);
                        return GLib.SOURCE_REMOVE;
                    }
                    if (!pending && window.mapped && appIdFor(window) === saved.appId) {
                        pending = true;
                        windowState(state.kind, window, cancel).then(candidate => {
                            pending = false;
                            if (this.operation !== op || restored || !op.sources.has(timer) ||
                                candidate?.uri !== state.uri || !window.get_compositor_private())
                                return;
                            op.sources.delete(timer);
                            GLib.Source.remove(timer);
                            super.watch(op, window);
                        }).catch(error => this.finish('partial', error.message));
                    }
                    return GLib.SOURCE_CONTINUE;
                });
                op.sources.add(timer);
            }

            place(op, window, item) {
                if (appIdFor(window) !== saved.appId || !bind(window)) {
                    op.failures.push('The reopened window could not be identified.');
                    return;
                }
                restored = true;
                const original = window.get_frame_rect();
                const key = signature(op.outputs);
                const workspace = op.workspaces[Math.min(saved.workspace, op.workspaces.length - 1)];
                const connector = profile.monitors.find(m => m.index === saved.monitor)?.connector;
                const monitor = op.outputs.find(m => m.connector === connector)?.index ?? Main.layoutManager.primaryIndex;
                const tile = !saved.maximized && !saved.fullscreen && saved.tiling && planTile(saved.tiling,
                    workspace.get_work_area_for_monitor(monitor), monitor, assistant);
                if (tile)
                    item = {...item, absolute: {...item.absolute, [key]: tile.frame}};
                super.place(op, window, item);
                // Wayland clients can stop drawing on hidden workspaces before
                // acknowledging their final resize. A mapped, invisible clone
                // keeps frames flowing only until this window finishes restoring.
                if (workspace !== global.workspace_manager.get_active_workspace() &&
                    !op.placements.get(window)?.settled && !saved.sticky) {
                    this._preview = new Clutter.Clone({
                        source: window.get_compositor_private(), width: 1, height: 1, opacity: 0,
                    });
                    Main.uiGroup.insert_child_at_index(this._preview, 0);
                }
                if (tile?.apply) {
                    tile.apply(window, layouts._marked, original).catch(error =>
                        console.warn('Daycat restored tile geometry only', error));
                    if (saved.above)
                        window.make_above();
                    if (saved.minimized)
                        window.minimize();
                } else if (tile && saved.tiling.rect.height === 1) {
                    // Keep the vertical constraint without calling maximize(),
                    // even when the optional tiling extension is unavailable.
                    window.set_maximize_flags?.(Meta.MaximizeFlags.VERTICAL);
                }
                const target = tile?.frame ?? (isBrowser(kindFor(window)) ? browserFrame(profile, key) : null);
                if (target)
                    layouts._checkFrame(window, target, workspace, monitor, !!tile);
                if (terminalTabs && !cancel.is_cancelled())
                    addTerminalTabs(window, state.tabs, cancel);
            }

            finish(state, warning) {
                this._preview?.destroy();
                this._preview = null;
                // A background context change must not switch the user's workspace.
                if (this.operation)
                    this.operation.profile.activeWorkspace = global.workspace_manager.get_active_workspace_index();
                super.finish(state, warning);
            }
        }

        return new Promise((resolve, reject) => {
            const restore = new NewWindowRestore(extension.stateObj._settings, result => {
                this._restores.delete(restore);
                if (restored || result.state === 'cancelled')
                    resolve(result.state);
                else
                    reject(new Error(`Could not reopen ${info.get_display_name()}. ${result.failures[0] ?? result.warnings[0] ?? ''}`));
            });
            this._restores.add(restore);
            try {
                restore.start(profile);
                if (!restore.operation)
                    return;
                const workspace = Math.min(saved.workspace, global.workspace_manager.n_workspaces - 1);
                const context = global.create_app_launch_context(global.get_current_time(), workspace);
                // Enable native controls for this Brave launch only, including
                // relaunches where no tab snapshot was available.
                if (appKind(saved.appId) === 'brave')
                    context.setenv('GNOME_ACCESSIBILITY', '1');
                context.connect('launched', (_ctx, _app, data) => {
                    pid = data?.lookup_value('pid', null)?.unpack() ?? 0;
                });
                if (isBrowser(state?.kind)) {
                    const frame = waitingForSession ? null : browserFrame(profile, signature(restore.operation.outputs));
                    openBrowser(info, state, frame, resume || waitingForSession ? [] : state.urls);
                } else if (state) {
                    openContent(info, state, context);
                } else if (newWindow) {
                    info.launch_action(newWindow, context);
                } else {
                    info.launch([], context);
                }
            } catch (error) {
                reject(error);
                restore.destroy();
                this._restores.delete(restore);
            }
        });
    }

    destroy() {
        this._cancel.cancel();
        this._marked.clear();
        for (const stop of this._frameChecks.values())
            stop();
        if (this._notice)
            GLib.Source.remove(this._notice);
        for (const restore of this._restores)
            restore.destroy();
        this._restores.clear();
    }
}
