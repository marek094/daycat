import GLib from 'gi://GLib';

import {contextKeys} from './contexts.js';

// Apps don't report "Cancel" on a close dialog. Only treat a disappearance
// immediately after our request as a close racing a quick return.
const CLOSE_GRACE = 2 * GLib.USEC_PER_SEC;
const closeRequested = record => !!record.closeUntil && record.closeUntil > GLib.get_monotonic_time();

// null leaves windows alone during a calendar gap. An empty list puts away
// all marked windows. Only membership matters for switching, not tag order.
const targetKeys = target => target ? contextKeys(target) : null;
const belongs = (record, keys) => keys?.some(key => record.tags.has(key)) ?? false;
const activeTags = (record, keys) => (keys ?? [])
    .filter(key => record.tags.has(key)).map(key => ({key, label: record.tags.get(key)}));
// A manual close of a shared window shouldn't immediately relaunch it
// just because one of its other contexts is still active.
const shouldReopen = (record, keys) => keys?.some(key => record.tags.has(key) && !record.closedIn?.includes(key));
const sameKeys = (a, b) => a === b || (a && b && a.length === b.length && a.every(key => b.includes(key)));

// One logical ID follows a window through close/reopen and context changes.
// The compositor's sequence number identifies only its current incarnation.
export class WindowSwitcher {
    constructor(backend, bind, report, save = () => {}) {
        this._backend = backend;
        this._bind = bind;
        this._report = report;
        this._save = save;
        this._live = new Map();
        this._missing = new Set();
        this._launches = new Map();
        this._keys = null;
        this._generation = 0;
        this._ending = false;
        this._waiting = false;
    }

    *missingTags() {
        for (const record of this._missing)
            yield record.tags;
    }

    // Hover must never capture a document, check files or start a restore.
    // Use the last verified layout. The switch itself always takes a fresh one.
    preview(target) {
        const counts = {close: 0, reopen: 0};
        const keys = targetKeys(target);
        if (!target || this._ending || this.empty || (sameKeys(keys, this._keys) && !this._waiting) ||
            this._backend.ready === false)
            return counts;
        for (const [window, record] of this._live) {
            if (!record.away && !belongs(record, keys) && record.profile &&
                this._backend.canClose?.(window, record.profile) !== false)
                counts.close++;
        }
        for (const record of this._missing) {
            if (!record.queued && shouldReopen(record, keys))
                counts.reopen++;
        }
        return counts;
    }

    get empty() {
        return !this._live.size && !this._missing.size;
    }

    snapshot() {
        const copy = ({id, tags, profile = null}) => ({id, tags: new Map(tags), profile});
        const live = new Map();
        for (const [window, record] of this._live) {
            const saved = copy(record);
            if (saved.profile && this._backend.checkpoint)
                saved.profile = this._backend.checkpoint(window, saved.profile);
            live.set(window.get_stable_sequence(), {...saved, pid: window.get_pid?.() ?? 0});
        }
        // A pending launch still owns its snapshot until a window is bound.
        const keys = this._waiting ? null : this._keys;
        const saved = {live, missing: Array.from(this._missing, copy), target: keys ? keys[0] ?? '' : null};
        if (keys?.length > 1)
            saved.otherTargets = keys.slice(1);
        return saved;
    }

    resume({live, missing, target, otherTargets = []}, windows) {
        // Reinstalling the extension is not a request to switch contexts.
        this._keys = target === null ? null : target ? [target, ...otherTargets] : [];
        for (const record of missing)
            this._park(record);
        const byId = new Map(windows.filter(Boolean).map(w => [w.get_stable_sequence(), w]));
        for (const [sequence, saved] of live) {
            const window = byId.get(sequence);
            if (window && (window.get_pid?.() ?? 0) === saved.pid && this._bind(window, saved.tags)) {
                const record = {...saved, revision: 0};
                this._backend.resume?.(window, saved.profile);
                this._track(window, record);
                this._snapshot(window, record);
            } else if (saved.profile) {
                // A close may have completed while Daycat was disabled.
                this._park(saved);
            }
        }
    }

    changed(window, tags) {
        this._save();
        if (!tags.size) {
            this._live.get(window)?.unwatch?.();
            this._live.delete(window);
            return;
        }
        if (this._live.has(window))
            return;
        const record = {id: GLib.uuid_string_random(), tags, revision: 0};
        this._track(window, record);
        // A manual close can still leave marks in other contexts.
        this._snapshot(window, record);
    }

    _track(window, record) {
        this._live.set(window, record);
        // Some apps clear their title or drop their last tab as they exit.
        // Keep the verified snapshot from immediately before our close.
        const refresh = () => {
            if (!closeRequested(record))
                this._snapshot(window, record);
        };
        const profile = () => closeRequested(record) ? null : record.profile;
        record.unwatch = this._backend.watch?.(window, refresh, profile, this._save, record.id);
    }

    async _snapshot(window, record) {
        if (this._ending || this._backend.ready === false)
            return false;
        const request = ++record.revision;
        // Keep one completed profile while a refresh is pending. A null result
        // retires it, so the next login can't reopen an obsolete document.
        record.capturing = true;
        try {
            const profile = await this._backend.capture(window, record.tags.values().next().value);
            if (this._live.get(window) !== record || request !== record.revision ||
                this._ending || this._backend.ready === false)
                return false;
            record.profile = profile;
            this._save();
            return request;
        } catch (error) {
            if (this._live.get(window) === record && request === record.revision)
                this._report(error);
            return false;
        } finally {
            if (request === record.revision)
                record.capturing = false;
        }
    }

    canAskBeforeClose(window) {
        const record = this._live.get(window);
        return !!record && !this._ending && belongs(record, this._keys) && !closeRequested(record);
    }

    // Shell can defer its close request. Only remove the chosen marks if
    // the app actually accepts it. A native save prompt may cancel the close.
    requestClose(window, proceed) {
        if (!this.onManualClose || !this.canAskBeforeClose(window))
            return proceed();

        const record = this._live.get(window);
        const generation = this._generation;
        this.onManualClose({
            window,
            tags: activeTags(record, this._keys),
            remove: keys => {
                if (this._live.get(window) !== record || this._generation !== generation)
                    return;
                record.removal = {keys, generation, until: GLib.get_monotonic_time() + CLOSE_GRACE};
                proceed();
            },
        });
    }

    closed(window) {
        const record = this._live.get(window);
        if (!record)
            return;
        record.unwatch?.();
        this._live.delete(window);
        const requested = closeRequested(record);
        const removal = record.removal;
        const confirmed = !requested && !this._ending && removal?.generation === this._generation &&
            removal.until > GLib.get_monotonic_time() && belongs(record, this._keys);
        if (confirmed) {
            for (const key of removal.keys)
                record.tags.delete(key);
        }
        // An app quitting on its own must never silently remove marks. Save
        // before asking, so a change of context or logout is safe too.
        const missing = record.profile && record.tags.size ? this._park(record) : [];
        this._save();
        if (this._ending)
            return;
        if (requested) {
            // A requested close may finish after a quick switch back.
            if (belongs(record, this._keys))
                this._restore(missing);
            return;
        }

        const tags = activeTags(record, this._keys);
        const closedIn = tags.map(tag => tag.key);
        for (const saved of missing)
            saved.closedIn = closedIn;
        if (!confirmed && (tags.length || !missing.length))
            this._offerRecovery(record, missing, tags);
    }

    _offerRecovery(record, missing, tags) {
        // The notice names every saved mark. The dialog only offers active ones.
        const generation = this._generation;
        const current = () => generation === this._generation && !this._ending;
        this.onManualClose?.({
            tags,
            labels: [...record.tags.values()],
            appId: record.profile?.windows[0].appId,
            remove: keys => {
                if (!current())
                    return;
                for (const saved of missing) {
                    if (!this._missing.has(saved))
                        continue;
                    for (const key of keys)
                        saved.tags.delete(key);
                    if (!saved.tags.size)
                        this._missing.delete(saved);
                }
                this._save();
            },
            reopen: missing.length && this._backend.ready !== false ? () => {
                if (!current() || this._backend.ready === false)
                    return;
                for (const saved of missing)
                    delete saved.closedIn;
                this._restore(missing);
            } : null,
        });
    }

    _park(record) {
        const profiles = this._backend.restoreProfiles?.(record.profile) ?? [record.profile];
        return profiles.map((profile, index) => {
            const id = index ? GLib.uuid_string_random() : record.id;
            const missing = {id, profile, tags: new Map(record.tags), revision: 0};
            this._missing.add(missing);
            return missing;
        });
    }

    // Shell, WindowKeep and the calendar may finish loading in any order.
    // Only replay a switch that never ran, not a completed same-login reload.
    backendReady() {
        if (this._ending || this._backend.ready === false)
            return;
        if (this._waiting)
            this._apply(this._keys, false);
        for (const [window, record] of this._live) {
            if (!record.capturing && !record.profile)
                this._snapshot(window, record);
        }
    }

    switchTo(target, ending = false) {
        this._apply(targetKeys(target), ending);
    }

    _apply(keys, ending) {
        const retry = this._waiting && this._backend.ready !== false;
        const previous = this._keys;
        this._keys = keys;
        if (sameKeys(previous, keys) && this._ending === ending && !retry) {
            if (previous?.[0] !== keys?.[0])
                this._save();
            return;
        }
        this._ending = ending;
        this._waiting = !ending && !!keys && this._backend.ready === false;
        this._generation++;
        this._save();
        // A gap ends the previous activation too, even though no windows
        // move until the next event.
        const incoming = [];
        for (const record of this._missing) {
            if (record.closedIn)
                record.closedIn = record.closedIn.filter(key => keys?.includes(key));
            if (shouldReopen(record, keys))
                incoming.push(record);
        }
        // GNOME handles exit itself, including unsaved-document prompts.
        if (ending || !keys || this._waiting)
            return;
        for (const [window, record] of this._live) {
            if (belongs(record, keys)) {
                // A declined close stays live. Don't send another request
                // until the user actually leaves one of its contexts again.
                record.away = false;
                // WindowKeep binds before placement finishes. Join that job
                // for its result, or let it finish before requesting a close.
                if (record.queued)
                    incoming.push(record);
            } else if (!record.away && !record.queued) {
                this._close(window, record);
            }
        }
        this._restore(incoming);
    }

    async _close(window, record) {
        const generation = this._generation;
        // A faster peer can disappear while this window is saving its tabs.
        const partners = this._backend.tilePartners?.(window);
        const revision = await this._snapshot(window, record);
        if (!revision)
            return;
        const profile = record.profile;
        // A new document can start loading while the close prompt is prepared.
        const stillAway = () => this._live.get(window) === record && record.revision === revision &&
            !this._ending && this._keys !== null && this._backend.ready !== false &&
            record.tags.size > 0 && !belongs(record, this._keys);
        const canRequest = () => generation === this._generation && stillAway();
        if (!canRequest())
            return;
        let prompt;
        try {
            if (!profile) {
                this._backend.skipped?.(window);
                return;
            }
            // Identify the exact window before requesting its close. An
            // existing dialog may belong to a manual close and stays alone.
            prompt = await this._backend.prepareClose?.(window);
            if (!canRequest())
                return;
            record.closeUntil = GLib.get_monotonic_time() + CLOSE_GRACE;
            record.away = this._backend.close(window, profile, partners);
            if (!record.away)
                record.closeUntil = 0;
            else if (prompt) {
                // An unrelated tag can change while the prompt opens. The
                // same close is still pending unless this window came back.
                await prompt.confirm(() => record.away && stillAway());
            }
        } catch (error) {
            record.closeUntil = 0;
            this._report(error);
        } finally {
            prompt?.stop();
        }
    }

    // Collect one result per requested window, including serialized launches
    // of the same app. A later switch invalidates both the notice and its retry.
    async _restore(records) {
        if (!records.length)
            return;
        const generation = this._generation;
        const current = () => generation === this._generation && !this._ending && this._backend.ready !== false;
        const results = await Promise.all(records.map(record => this._queueOpen(record)));
        const failed = results.filter(result => result?.error);
        if (!failed.length || !current())
            return;

        // A window with incomplete placement is already open. Never duplicate it.
        const missing = failed.map(result => result.record).filter(record => this._missing.has(record));
        this._report(failed[0].error, {
            total: results.filter(Boolean).length,
            appIds: failed.map(result => result.appId),
            missing: missing.length,
            retry: () => {
                if (current())
                    this._restore(missing.filter(record => this._missing.has(record) && !record.queued));
            },
        });
    }

    _queueOpen(record) {
        // Only one outstanding launch per app can claim a newly mapped window.
        if (record.queued)
            return record.queued;
        const {appId} = record.profile.windows[0];
        const previous = this._launches.get(appId) ?? Promise.resolve();
        let opened;
        const job = previous.then(async () => {
            if (this._ending || !this._missing.has(record) || !belongs(record, this._keys))
                return;
            const state = await this._backend.reopen(record.profile, window => {
                if (!this._missing.has(record) || !this._bind(window, record.tags))
                    return false;
                this._missing.delete(record);
                record.closeUntil = 0;
                record.away = false;
                this._track(window, record);
                this._save();
                opened = window;
                // Focus may already have moved to this window. Refresh its
                // close shortcut only once the assignments are live.
                this.onRestored?.(window);
                return true;
            });
            if (state === 'cancelled')
                return null;
            if (!opened || state === 'partial')
                throw new Error('The window could not be fully restored.');
            return {record};
        }).catch(error => ({record, appId, error})).finally(() => {
            if (record.queued === job)
                record.queued = false;
            if (this._launches.get(appId) === job)
                this._launches.delete(appId);
            // A switch during placement can leave this new window outside
            // the active contexts. Capture its final layout before closing.
            if (opened && this._live.get(opened) === record && this._keys &&
                !belongs(record, this._keys) && !record.away)
                this._close(opened, record);
        });
        record.queued = job;
        this._launches.set(appId, job);
        return job;
    }

    destroy() {
        this._generation++;
        for (const record of this._live.values())
            record.unwatch?.();
        this._live.clear();
        this._missing.clear();
        this._backend.destroy();
    }
}
