"""Read the current entries of one regular Chromium-family window for Daycat."""

from collections import defaultdict
import json
import os
from pathlib import Path
import re
import struct

from ..browser_data import clean_url, match_title

# Chromium components/sessions/core/{session_service_commands,
# serialized_navigation_entry,command_storage_backend}.cc.
# Only handle plain version 3. Never search old sessions or the history DB.
HEADER = b'SNSS\x03\0\0\0'
EPOCH = 11644473600000000  # Windows timestamp epoch to Unix, in microseconds.
MAX_BYTES = 64 * 1024 * 1024


def profile_roots(kind):
    config = Path(os.environ.get('XDG_CONFIG_HOME') or Path.home() / '.config')
    if kind == 'brave':
        root = config / 'BraveSoftware'
        return {'stable': root / 'Brave-Browser', 'beta': root / 'Brave-Browser-Beta',
                'nightly': root / 'Brave-Browser-Nightly'}
    return {'stable': config / 'google-chrome', 'beta': config / 'google-chrome-beta',
            'unstable': config / 'google-chrome-unstable'}


def active_sessions(pid, kind):
    roots = profile_roots(kind).values()
    sessions = set()
    for fd in Path('/proc', str(int(pid)), 'fd').iterdir():
        try:
            path = fd.readlink()
        except OSError:
            continue
        if (path.parent.name == 'Sessions' and path.parent.parent.parent in roots
                and re.fullmatch(r'Session_\d+', path.name)
                and re.fullmatch(r'Default|Profile \d+', path.parent.parent.name)):
            sessions.add(path)
    return sessions


def startup_tabs(request):
    """Check only the session the selected profile will reopen on a normal start."""
    roots = profile_roots(request['kind'])
    channel = request['executable'].rsplit('-', 1)[-1]
    if not re.fullmatch(r'Default|Profile \d+', request['profile']):
        return None
    directory = roots.get(channel, roots['stable']) / request['profile']
    prefs = directory / 'Preferences'
    if not prefs.is_file() or prefs.stat().st_size > MAX_BYTES:
        return None
    with prefs.open(encoding='utf-8') as stream:
        settings = json.load(stream)
    # Brave defaults to continuing the session. Chrome defaults to a new tab.
    default = 1 if request['kind'] == 'brave' else 5
    if (settings.get('session', {}).get('restore_on_startup', default) != 1 or
            settings.get('profile', {}).get('exit_type') == 'Crashed'):
        return None
    sessions = (p for p in (directory / 'Sessions').iterdir() if re.fullmatch(r'Session_\d+', p.name))
    latest = max(sessions, key=lambda p: int(p.name[8:]), default=None)
    if not latest or not latest.is_file():
        return None
    with latest.open('rb') as stream:
        # No title or previous ID. Require exactly one window in this session.
        result = read_tabs(stream, [{}], 0)
    return result[1] if result else None


def url_at(stream, offset):
    stream.seek(offset)
    url = stream.read(struct.unpack('<I', stream.read(4))[0]).decode('utf-8')
    return clean_url(url)


def title_at(stream, entry):
    # The UTF-16 title follows the four-byte-aligned URL in the pickle.
    offset, end = entry
    stream.seek(offset)
    length, = struct.unpack('<I', stream.read(4))
    pos = offset + 4 + ((length + 3) & ~3)
    if pos + 4 > end:
        return None
    stream.seek(pos)
    units, = struct.unpack('<I', stream.read(4))
    if not units or pos + 4 + units * 2 > end:
        return None
    return stream.read(units * 2).decode('utf-16-le', errors='replace')


def read_tabs(stream, windows, target, previous=None):
    """Index record offsets first. Only decode URLs for the requested window."""
    size = stream.seek(0, 2)
    stream.seek(0)
    if size > MAX_BYTES or stream.read(8) != HEADER:
        return None
    owner, order, selected, bounds, activity = {}, {}, {}, {}, {}
    active = {}
    entries = defaultdict(dict)
    closed = set()
    while stream.tell() < size:
        length, command = struct.unpack('<HB', stream.read(3))
        start = stream.tell()
        end = start + length - 1
        if length < 1 or end > size:
            return None
        payload = stream.read(min(20, length - 1))
        stream.seek(end)
        if command in (0, 2, 7, 8):
            first, second = struct.unpack_from('<ii', payload)
            if command == 0:
                owner[second] = first
            elif command == 2:
                order[first] = second
            elif command == 7:
                selected[first] = second
            else:
                active[first] = second
        elif command == 6:  # navigation entry: pickle size, tab, index, URL
            _, tab, index, count = struct.unpack_from('<IiiI', payload)
            if count <= end - start - 16:
                entries[tab][index] = (start + 12, end)
        elif command in (5, 11, 24):  # navigation history pruned
            tab, index = struct.unpack_from('<ii', payload)
            if command == 5:
                entries[tab] = {i: p for i, p in entries[tab].items() if i < index}
                continue
            if command == 11:
                index, count = 0, index
            else:
                count = struct.unpack_from('<i', payload, 8)[0]
            entries[tab] = {i if i < index else i - count: p for i, p in entries[tab].items()
                            if i < index or i >= index + count}
            if selected.get(tab, -1) >= index + count:
                selected[tab] -= count
        elif command == 14:
            win, _, _, width, height = struct.unpack_from('<iiiii', payload)
            bounds[win] = [width, height]
        elif command == 16:
            owner.pop(struct.unpack_from('<i', payload)[0], None)
        elif command == 17:
            closed.add(struct.unpack_from('<i', payload)[0])
        elif command == 21:
            tab, timestamp = struct.unpack_from('<i4xq', payload)
            activity[tab] = (timestamp - EPOCH) // 1000

    groups = defaultdict(list)
    for tab, win in owner.items():
        if win not in closed and tab in entries:
            groups[win].append(tab)

    def navigation(tab):
        return entries[tab].get(selected.get(tab, 0))

    # Maximized windows often have identical bounds. Match the selected tab
    # before trying geometry. Never persist page titles in the checkpoint.
    chosen = previous if previous in groups else None
    if chosen is None and windows[target].get('title'):
        titles = {}
        for win, group in groups.items():
            current = next((tab for tab in group if order.get(tab, 0) == active.get(win, 0)), None)
            entry = navigation(current) if current is not None else None
            if entry:
                titles[win] = title_at(stream, entry)
        chosen = match_title(titles, windows, target)
    if chosen is None:
        chosen = identify(groups, bounds, activity, windows, target)
    if chosen is None:
        return None
    result = []
    tabs = sorted(groups[chosen], key=lambda tab: order.get(tab, 0))
    for tab in tabs:
        entry = navigation(tab)
        url = url_at(stream, entry[0]) if entry else None
        if url:
            result.append(url)
    if not result or len(result) > 256 or sum(len(s) for s in result) > 256 * 1024:
        return None
    return chosen, result


def identify(groups, bounds, activity, windows, target):
    # Private windows have no corresponding session. Never assign another
    # window's tabs on a count mismatch, ambiguous size or ambiguous timestamp.
    if len(groups) != len(windows):
        return None
    if len(groups) == 1:
        return next(iter(groups))
    matches_by_window = {}
    for index, window in enumerate(windows):
        sizes = [window['size'], window.get('frame', window['size'])]
        matches = [win for win in groups if bounds.get(win) in sizes]
        if len(matches) != 1 or sum(w['size'] == window['size'] for w in windows) != 1:
            matches = [win for win, tabs in groups.items()
                       if abs(max(activity.get(tab, 0) for tab in tabs) - window['time']) < 150]
        if len(matches) == 1:
            matches_by_window[index] = matches[0]
    remaining = set(groups) - set(matches_by_window.values())
    if len(matches_by_window) + len(remaining) != len(groups):
        return None
    if target in matches_by_window:
        return matches_by_window[target]
    return remaining.pop() if len(remaining) == 1 else None


def capture(request):
    sessions = active_sessions(request['pid'], request['kind'])
    previous = request.get('previous') or {}
    candidates = []
    for path in sessions:
        profile = path.parent.parent.name
        same = previous.get('profile') == profile
        if previous and not same:
            continue
        with path.open('rb') as stream:
            result = read_tabs(stream, request['windows'], request['target'],
                               previous.get('id') if same else None)
        if result:
            window_id, urls = result
            candidates.append(dict(kind=request['kind'], profile=profile, id=window_id, urls=urls))
    return candidates[0] if len(candidates) == 1 else None
