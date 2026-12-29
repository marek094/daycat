import GLib from 'gi://GLib';

// Apps don't report "Cancel" on a close dialog. Only treat a disappearance
// immediately after our request as a close racing a quick return.
const CLOSE_GRACE = 2 * GLib.USEC_PER_SEC;
const closeRequested = record => record.closeUntil > GLib.get_monotonic_time();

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
        this._generation = 0;
        this._ending = false;
        this._waiting = false;
    }

    *missingTags() {
        for (const record of this._missing)
            yield record.tags;
    }

    _incoming(key) {
        return [...this._missing].filter(record => !record.queued && record.tags.has(key));
    }

    // Hover must never capture a document, check files or start a restore.
    // Use the last verified layout. The switch itself always takes a fresh one.
    preview(target) {
        const counts = {close: 0, reopen: 0};
        if (!target || this._ending || this.empty || this._backend.ready === false ||
            (target.key === this._target?.key && !this._waiting))
            return counts;
        for (const [window, record] of this._live) {
            if (!record.away && !record.tags.has(target.key) && record.profile &&
                this._backend.canClose?.(window, record.profile) !== false)
                counts.close++;
        }
        counts.reopen = this._incoming(target.key).length;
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
        return {live, missing: Array.from(this._missing, copy),
            target: this._waiting ? null : this._target?.key ?? null};
    }

    resume({live, missing, target}, windows) {
        // Reinstalling the extension is not a request to switch contexts.
        this._target = target === null ? null : {key: target};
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

    // Older sessions never supply live window identities. Only create new
    // windows for the active context, keeping the others for a later switch.
    recover({live, missing}, target) {
        const known = new Set([...this._live.values(), ...this._missing].map(r => r.id));
        this._target = target;
        const incoming = [];
        let count = 0;
        const add = (record, wasOpen) => {
            if (!record.profile || known.has(record.id))
                return;
            known.add(record.id);
            for (const saved of this._park(record)) {
                if (target ? saved.tags.has(target.key) : wasOpen)
                    incoming.push(saved);
                count++;
            }
        };
        for (const record of live.values())
            add(record, true);
        for (const record of missing)
            add(record, false);
        this._restore(incoming, !target);
        this._save();
        return count;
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

    closed(window) {
        const record = this._live.get(window);
        if (!record)
            return;
        record.unwatch?.();
        this._live.delete(window);
        const requested = closeRequested(record);
        if (!requested && !this._ending && this._target?.key)
            record.tags.delete(this._target.key);
        this._save();
        if (!record.profile || !record.tags.size)
            return;
        const missing = this._park(record);
        // An app may finish closing after the user has already switched back.
        if (!this._ending && requested && record.tags.has(this._target?.key))
            this._restore(missing);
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
            this.switchTo(this._target);
        for (const [window, record] of this._live) {
            if (!record.capturing && !record.profile)
                this._snapshot(window, record);
        }
    }

    switchTo(target, ending = false) {
        const retry = this._waiting && this._backend.ready !== false;
        if (this._target?.key === target?.key && this._ending === ending && !retry)
            return;
        this._ending = ending;
        this._target = target;
        this._waiting = !ending && !!target && this._backend.ready === false;
        this._generation++;
        this._save();
        // GNOME handles exit itself, including unsaved-document prompts.
        if (ending || !target || this._waiting)
            return;

        for (const [window, record] of this._live) {
            if (record.tags.has(target.key)) {
                // A declined close stays live. Don't send another request
                // until the user actually leaves one of its contexts again.
                record.away = false;
            } else if (!record.away) {
                this._close(window, record);
            }
        }
        this._restore(this._incoming(target.key));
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
        const stillAway = () => generation === this._generation && this._live.get(window) === record &&
            record.revision === revision && record.tags.size > 0 && !record.tags.has(this._target.key);
        if (!stillAway())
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
            if (!stillAway())
                return;
            record.closeUntil = GLib.get_monotonic_time() + CLOSE_GRACE;
            record.away = this._backend.close(window, profile, partners);
            if (!record.away)
                record.closeUntil = 0;
            else if (prompt)
                await prompt.confirm(stillAway);
        } catch (error) {
            record.closeUntil = 0;
            this._report(error);
        } finally {
            prompt?.stop();
        }
    }

    // Collect one result per requested window, including serialized launches
    // of the same app. A later switch invalidates both the notice and its retry.
    async _restore(records, recoverInGap = false) {
        if (!records.length)
            return;
        const generation = this._generation;
        const current = () => generation === this._generation && !this._ending && this._backend.ready !== false;
        const results = await Promise.all(records.map(record => this._queueOpen(record, recoverInGap)));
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
                    this._restore(missing.filter(record => this._missing.has(record) && !record.queued), recoverInGap);
            },
        });
    }

    _queueOpen(record, recoverInGap) {
        // Only one outstanding launch per app can claim a newly mapped window.
        if (record.queued)
            return record.queued;
        const {appId} = record.profile.windows[0];
        const previous = this._launches.get(appId) ?? Promise.resolve();
        const job = previous.then(async () => {
            const wanted = record.tags.has(this._target?.key) || (recoverInGap && !this._target);
            if (this._ending || !this._missing.has(record) || !wanted)
                return;
            let opened;
            const state = await this._backend.reopen(record.profile, window => {
                if (!this._missing.has(record) || !this._bind(window, record.tags))
                    return false;
                this._missing.delete(record);
                record.queued = false;
                record.closeUntil = 0;
                record.away = false;
                this._track(window, record);
                this._save();
                opened = window;
                return true;
            });
            // A launch may have finished after a second switch. Only the
            // window positively identified by this launch can be closed.
            if (opened && this._live.get(opened) === record && this._target &&
                !record.tags.has(this._target.key) && !record.away)
                this._close(opened, record);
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
