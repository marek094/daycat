import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

// The on-disk key is (desktop ID, version). Apps sharing capture code can
// change their format independently. Keep old readers when adding a version.
// Readers return the current in-memory shape or reject the whole record.
function localFile(uri) {
    return typeof uri === 'string' && uri.startsWith('file:///') && !uri.includes('\0') &&
        Gio.File.new_for_uri(uri).get_path()?.startsWith('/');
}

function locations(state) {
    if (!localFile(state.uri) || (state.tabs !== undefined &&
        (!Array.isArray(state.tabs) || state.tabs.length > 256 || !state.tabs.every(localFile))))
        throw new Error('Invalid local folders');
    return state;
}

function document(extension) {
    return state => {
        if (!localFile(state.uri) || !state.uri.toLowerCase().endsWith(extension) || state.tabs !== undefined)
            throw new Error('Invalid document');
        return state;
    };
}

function browserUrl(url) {
    if (typeof url !== 'string' || /[\x00-\x1f]/.test(url))
        return false;
    if (localFile(url))
        return true;
    if (!/^https?:\/\//.test(url))
        return false;
    const uri = GLib.Uri.parse(url, GLib.UriFlags.PARSE_RELAXED);
    return !!uri.get_host() && uri.get_userinfo() === null;
}

export function isBrowser(kind) {
    return kind === 'brave' || kind === 'chrome' || kind === 'firefox';
}

function browser(state) {
    if (typeof state.profile !== 'string' || !Array.isArray(state.urls) || !state.urls.length ||
        state.urls.length > 256 || !state.urls.every(browserUrl) || state.urls.join('').length > 256 * 1024)
        throw new Error('Invalid browser tabs');
    if (state.kind === 'firefox') {
        if (!state.profile.trim() || state.profile.length > 200 ||
            state.profile.startsWith('-') || /[\x00-\x1f/]/.test(state.profile))
            throw new Error('Invalid Firefox profile');
    } else if (!/^(Default|Profile \d+)$/.test(state.profile) || !Number.isSafeInteger(state.id) ||
        (state.session !== undefined && (typeof state.session !== 'string' || !/^Session_\d+$/.test(state.session)))) {
        throw new Error('Invalid Chromium profile');
    }
    return state;
}

const apps = new Map();

function register(names, kind, version, readers) {
    for (const name of names)
        apps.set(name, {kind, version, readers});
}

register(['org.gnome.nautilus', 'nautilus'], 'files', 1, {1: locations});
register(['org.gnome.papers'], 'viewer', 1, {1: document('.pdf')});
register(['org.gnome.evince', 'evince'], 'viewer', 1, {1: document('.pdf')});
register(['com.github.xournalpp.xournalpp', 'xournalpp', 'xournalpp_xournalpp'], 'notes', 1, {1: document('.xopp')});
register(['com.microsoft.vscode', 'code', 'code_code'], 'code', 1, {1: locations});
register(['com.microsoft.vscodeinsiders', 'code-insiders'], 'code', 1, {1: locations});
register(['org.gnome.ptyxis', 'ptyxis'], 'terminal', 1, {1: locations});
register(['org.gnome.terminal', 'gnome-terminal', 'gnome-terminal-server'], 'terminal', 1, {1: locations});
register(['org.gnome.console', 'kgx'], 'terminal', 1, {1: locations});
register(['com.mitchellh.ghostty', 'ghostty'], 'terminal', 1, {1: locations});
register(['kitty'], 'terminal', 1, {1: locations});
register(['alacritty'], 'terminal', 1, {1: locations});
register(['brave-browser', 'brave-browser-stable', 'com.brave.browser', 'brave_brave',
    'brave-browser-beta', 'brave-browser-nightly'], 'brave', 1, {1: browser});
register(['google-chrome', 'google-chrome-stable', 'google-chrome-beta', 'google-chrome-unstable',
    'com.google.chrome'], 'chrome', 1, {1: browser});
register(['firefox', 'firefox-esr', 'firefox_firefox', 'org.mozilla.firefox'], 'firefox', 1, {1: browser});

function protocol(id) {
    return apps.get(id?.toLowerCase().replace(/\.desktop$/, ''));
}

export function appKind(...identities) {
    for (const id of identities) {
        const app = protocol(id);
        if (app)
            return app.kind;
    }
    return null;
}

// A plain launcher carries no app-specific arguments.
const launcher = {version: 1, readers: {1: () => null}};

export function appVersion(appId) {
    return (protocol(appId) ?? launcher).version;
}

export function encodeApplication(appId, content) {
    const encoded = {appId, version: appVersion(appId), data: content ?? null};
    decodeApplication(appId, encoded);
    return encoded;
}

export function decodeApplication(appId, saved) {
    const {kind, readers} = protocol(appId) ?? launcher;
    if (typeof appId !== 'string' || !/^[^/\0]+\.desktop$/.test(appId) || saved?.appId !== appId ||
        !Number.isSafeInteger(saved.version) || !Object.hasOwn(readers, saved.version))
        throw new Error('Unsupported application state');
    if (saved.data === null)
        return null;
    if (!kind || saved.data?.kind !== kind)
        throw new Error('Application state does not match the launcher');
    return readers[saved.version](saved.data);
}
