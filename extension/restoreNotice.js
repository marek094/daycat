import Gio from 'gi://Gio';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

function applicationName(id) {
    const app = Shell.AppSystem.get_default().lookup_app(id);
    if (app)
        return app.get_name();
    // The launcher may have been uninstalled since the window was saved.
    return /^[\w.-]+\.desktop$/.test(id) ? id.slice(0, -8) : 'Unknown application';
}

function openIssue(apps) {
    // Only the app names go into the draft. A restore error can contain
    // document titles, local paths or URLs from a private browser session.
    const title = encodeURIComponent(`Incomplete window restoration for ${apps}`);
    const uri = `https://github.com/marek094/daycat/issues/new?title=${title}`;
    Gio.AppInfo.launch_default_for_uri_async(uri, global.create_app_launch_context(0, -1), null,
        (_source, result) => {
            try {
                Gio.AppInfo.launch_default_for_uri_finish(result);
            } catch {
                Main.notifyError('Daycat', 'Could not open GitHub in your browser.');
            }
        });
}

export function showRestoreNotice(context, {total, appIds, missing, retry}) {
    const apps = [...new Set(appIds.map(applicationName))].join(', ');
    const restored = total - appIds.length;
    let body;
    if (total > 1)
        body = `Restored ${restored} of ${total} windows. Check ${apps}.`;
    else if (missing)
        body = `Could not reopen ${apps}.`;
    else
        body = `${apps} reopened with an incomplete layout.`;

    const source = MessageTray.getSystemSource();
    const notice = new MessageTray.Notification({
        source, title: context ? `Daycat · ${context.label}` : 'Daycat window recovery', body,
        iconName: 'dialog-warning-symbolic',
    });
    if (missing)
        notice.addAction(missing === 1 ? 'Retry missing window' : 'Retry missing windows', retry);
    notice.addAction('Report issue…', () => openIssue(apps));
    source.addNotification(notice);
    return notice;
}

// A close outside Daycat may have come from the app itself. Never treat it
// as an instruction to forget a mark, even if a close preference used to.
export function showClosedNotice({appId, labels, reopen}) {
    const source = MessageTray.getSystemSource();
    const context = labels.join(', ');
    const notice = new MessageTray.Notification({
        source, title: appId ? `${applicationName(appId)} window closed` : 'Marked window closed',
        body: appId ? `Saved for ${context}.` : `No saved layout for ${context}. Daycat can’t reopen this window.`,
        iconName: appId ? 'window-close-symbolic' : 'dialog-warning-symbolic',
        isTransient: true,
    });
    if (reopen)
        notice.addAction('Undo', reopen);
    source.addNotification(notice);
    return notice;
}
