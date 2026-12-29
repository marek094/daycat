"""Handle one new Brave tab-close prompt during a Daycat switch."""

import json
import signal
import sys
import time


def children(node):
    return [node.get_child_at_index(i) for i in range(node.get_child_count())]


def unique(nodes):
    return nodes[0] if len(nodes) == 1 else None


def child(parent, name):
    if not parent:
        return None
    return unique([node for node in children(parent)
                   if node and node.get_attributes().get('class') == name])


def matches(frame, target, api):
    if (frame.get_role() != api.Role.FRAME or
            frame.get_attributes().get('class') != 'BraveBrowserRootView' or
            frame.get_name() != target['title']):
        return False
    rect = frame.get_extents(api.CoordType.SCREEN)
    return [rect.width, rect.height] == target['size']


def find_frame(desktop, target, api):
    app = unique([app for app in children(desktop)
                  if app and app.get_process_id() == target['pid']])
    if app:
        return unique([frame for frame in children(app)
                       if frame and matches(frame, target, api)])
    return None


def dialogs(frame, api):
    return [node for node in children(frame) if node and node.get_role() == api.Role.DIALOG]


def close_button(dialog, api):
    # Follow the browser's native widget hierarchy only. Never search web
    # content for text or send a key to the currently focused window.
    if dialog.get_attributes().get('class') != 'RootView':
        return None
    bubble = child(child(dialog, 'NonClientView'), 'BubbleFrameView')
    client = child(bubble, 'DialogClientView')
    view = child(client, 'WindowClosingConfirmDialogView')
    checkbox = child(view, 'DontAskAgainCheckbox')
    if (not checkbox or checkbox.get_role() != api.Role.CHECK_BOX or
            checkbox.get_state_set().contains(api.StateType.CHECKED)):
        return None
    row = child(client, 'DialogClientView::ButtonRowContainer')
    if not row:
        return None
    # Brave exposes Close all as the default button in this two-button
    # dialog, even when its label is localized.
    buttons = [node for node in children(row) if node and node.get_role() == api.Role.PUSH_BUTTON]
    if len(buttons) != 2:
        return None
    button = unique([b for b in buttons if b.get_state_set().contains(api.StateType.IS_DEFAULT)])
    if button:
        attrs = button.get_attributes()
        if (attrs.get('class') == 'MdTextButton' and attrs.get('posinset') == '2' and
                button.get_state_set().contains(api.StateType.ENABLED)):
            return button
    return None


def exchange(status, expected):
    print(status, flush=True)
    return sys.stdin.readline().strip() == expected


def watch(target, api, glib):
    frame = find_frame(api.get_desktop(0), target, api)
    if not frame or dialogs(frame, api) or not exchange('ready', 'watch'):
        return
    # Keep the original accessible object even if other windows open or
    # close. A manual dialog already present at the handshake is ineligible.
    context = glib.MainContext.default()
    refresh = getattr(frame, 'clear_cache_single', frame.clear_cache)
    deadline = time.monotonic() + 1
    while time.monotonic() < deadline:
        while context.iteration(False):
            pass
        refresh()
        if not matches(frame, target, api):
            return
        opened = dialogs(frame, api)
        if opened:
            dialog = unique(opened)
            button = dialog and close_button(dialog, api)
            if not button:
                return
            # Brave ignores presses while its dialog is first appearing.
            time.sleep(0.6)
            while context.iteration(False):
                pass
            if not exchange('prompt', 'confirm'):
                return
            refresh()
            dialog.clear_cache()
            if (matches(frame, target, api) and unique(dialogs(frame, api)) == dialog and
                    close_button(dialog, api) == button):
                button.do_action(0)
            return
        time.sleep(0.04)


if __name__ == '__main__':
    # Bound even an unresponsive accessibility bus. A missing interface
    # leaves the normal window-manager close and all prompts intact.
    signal.alarm(2)
    try:
        import gi
        gi.require_version('Atspi', '2.0')
        from gi.repository import Atspi, GLib
    except (ImportError, ValueError):
        sys.exit()
    try:
        Atspi.init()
        Atspi.set_timeout(200, 400)
        watch(json.loads(sys.stdin.readline()), Atspi, GLib)
    except (GLib.Error, OSError, ValueError):
        pass  # The window or Shell may already have gone away.
