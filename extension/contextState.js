import GLib from 'gi://GLib';

import {NO_CONTEXT} from './contexts.js';
import {validTiling} from './tiling.js';
import {appVersion, decodeApplication, encodeApplication} from './windowProtocols.js';

// This version covers the envelope and marks only. WindowKeep owns its
// layout schema. Each application has a separate, independently read version.
export const FORMAT = 1;

function check(ok) {
    if (!ok)
        throw new Error('Invalid Daycat context state');
}

function tag(key, label) {
    check(typeof label === 'string' && label.trim() && label.length <= 4096 &&
        !label.includes('\0') && key === label.toLowerCase());
    return {key, label};
}

function encodeWindow(record, sequence = null) {
    const {id, tags, pid, profile} = record;
    const live = sequence === null ? null : {sequence, pid};
    const row = {id, tags: [...tags], live, layout: null, application: null};
    if (profile) {
        const {content, windows, ...metadata} = profile;
        const [saved] = windows;
        check(windows.length === 1 && saved.command === null && validTiling(saved.tiling));
        // A window title can contain private text. It is never a binding key.
        row.layout = {...metadata, windows: [{...saved, title: ''}]};
        row.application = encodeApplication(saved.appId, content);
    }
    return row;
}

function decodeWindow(row) {
    const {id, tags: pairs, live, layout, application} = row;
    check(typeof id === 'string' && GLib.uuid_string_is_valid(id));
    check(Array.isArray(pairs) && pairs.length);
    const tags = new Map();
    for (const pair of pairs) {
        check(Array.isArray(pair) && pair.length === 2 && !tags.has(pair[0]));
        const {key, label} = tag(...pair);
        tags.set(key, label);
    }
    if (live !== null) {
        check(Number.isSafeInteger(live.sequence) && live.sequence >= 0 &&
            Number.isSafeInteger(live.pid));
    }
    let profile = null;
    if (layout !== null) {
        check(layout.schemaVersion === 1 && layout.provider === 'shell-heuristic-v1' &&
            Array.isArray(layout.windows) && layout.windows.length === 1 &&
            layout.windows[0].command === null && validTiling(layout.windows[0].tiling) && !('content' in layout));
        const content = decodeApplication(layout.windows[0].appId, application);
        profile = {...layout, content};
    } else {
        check(live !== null && application === null);
    }
    return {id, tags, profile, pid: live?.pid};
}

export function encodeSession(session, snapshot) {
    const {manual, windows, deferred = []} = snapshot;
    const records = [];
    for (const [sequence, record] of windows.live)
        records.push(encodeWindow(record, sequence));
    for (const record of windows.missing)
        records.push(encodeWindow(record));
    return JSON.stringify({
        version: FORMAT, session, savedAt: Date.now(), manual, target: windows.target,
        records, deferred,
    });
}

export function decodeSession(session, text) {
    const data = JSON.parse(text);
    check(data.version === FORMAT && data.session === session && Array.isArray(data.records) &&
        (data.deferred === undefined || Array.isArray(data.deferred)) &&
        Number.isSafeInteger(data.savedAt) && data.savedAt > 0 &&
        (data.target === null || typeof data.target === 'string'));
    const manual = data.manual === null ? null : data.manual.key === '' ? NO_CONTEXT :
        tag(data.manual.key, data.manual.label);
    if (manual?.key && typeof data.manual.marker === 'string' && /^[a-f0-9]{64}$/.test(data.manual.marker))
        manual.marker = data.manual.marker;
    const live = new Map();
    const missing = [];
    const deferred = [];
    const ids = new Set();
    let protectedSource = false;
    for (const [index, row] of data.records.concat(data.deferred ?? []).entries()) {
        try {
            const record = decodeWindow(row);
            // A successful migration still needs the old file for rollback.
            if (row.application && row.application.version !== appVersion(row.application.appId))
                protectedSource = true;
            check(!ids.has(record.id));
            if (row.live) {
                check(!live.has(row.live.sequence));
                live.set(row.live.sequence, record);
            } else {
                missing.push(record);
            }
            ids.add(record.id);
        } catch {
            // Carry unsupported or broken records through saves. In
            // particular, never downgrade unfamiliar content to a blank app.
            deferred.push(row);
            if (index < data.records.length)
                protectedSource = true;
        }
    }
    return {manual, savedAt: data.savedAt, windows: {live, missing, target: data.target}, deferred, protectedSource};
}
