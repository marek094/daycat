"""Read Firefox's live recovery snapshot for one normal window."""

from configparser import ConfigParser, Error
import ctypes
import json
from pathlib import Path
import struct

from ..browser_data import clean_url, match_title

MAX_BYTES = 64 * 1024 * 1024


def active_profile(pid):
    # Only use a profile actually held by this process. Do not select the
    # last-used profile or inspect the contents of the browsing history.
    home = Path.home()
    roots = {home / suffix for suffix in (
        '.mozilla/firefox', '.config/mozilla/firefox', 'snap/firefox/common/.mozilla/firefox',
        '.var/app/org.mozilla.firefox/.mozilla/firefox')}
    active = set()
    for fd in Path('/proc', str(int(pid)), 'fd').iterdir():
        try:
            path = fd.readlink()
        except OSError:
            continue
        if path.name in ('.parentlock', 'places.sqlite') and path.parent.parent in roots:
            active.add(path.parent)
    if len(active) != 1:
        return None
    directory = active.pop()
    profiles = ConfigParser(interpolation=None)
    try:
        profiles.read(directory.parent / 'profiles.ini', encoding='utf8')
    except Error:
        return None
    for name in profiles.sections():
        section = profiles[name]
        if (name.startswith('Profile') and section.get('Name') and
                directory.parent / section.get('Path', '') == directory):
            return directory, section['Name']
    return None


def read_session(path):
    with path.open('rb') as stream:
        if stream.read(8) != b'mozLz40\0':
            return None
        size, = struct.unpack('<I', stream.read(4))
        if not 0 < size <= MAX_BYTES:
            return None
        compressed = stream.read(MAX_BYTES + 1)
    if len(compressed) > MAX_BYTES:
        return None
    # Firefox stores a size-prefixed raw LZ4 block, not an LZ4 frame.
    decompress = ctypes.CDLL('liblz4.so.1').LZ4_decompress_safe
    decompress.argtypes = [ctypes.c_char_p, ctypes.c_void_p, ctypes.c_int, ctypes.c_int]
    decompress.restype = ctypes.c_int
    buffer = ctypes.create_string_buffer(size)
    if decompress(compressed, buffer, len(compressed), size) != size:
        return None
    return json.loads(buffer.raw)


def current(tab):
    entries = tab.get('entries', [])
    index = tab.get('index', len(entries)) - 1
    return entries[index] if 0 <= index < len(entries) else {}


def read_tabs(session, windows, target):
    normal = [w for w in session.get('windows', []) if w.get('tabs') and not w.get('isPrivate')]
    titles = {}
    for i, win in enumerate(normal):
        selected = win.get('selected', 1) - 1
        if 0 <= selected < len(win['tabs']):
            titles[i] = current(win['tabs'][selected]).get('title')
    match = match_title(titles, windows, target)
    if match is None:
        if len(normal) != len(windows):
            return None
        if len(normal) == 1:
            match = 0
        else:
            # Firefox on Wayland can include client-side shadows in its
            # saved dimensions. Mutter excludes them from the visible frame.
            sizes = [[w.get('width'), w.get('height')] for w in normal]
            peers = [(w.get('size'), w.get('frame')) for w in windows]
            matches = [i for i, size in enumerate(sizes) if size in peers[target]]
            if len(matches) != 1:
                return None
            match = matches[0]
            if sum(sizes[match] in pair for pair in peers) != 1:
                return None
    urls = [clean_url(current(tab).get('url')) for tab in normal[match]['tabs']
            if not tab.get('isPrivate')]
    return [url for url in urls if url]


def capture(request):
    profile = active_profile(request['pid'])
    if not profile:
        return None
    directory, name = profile
    session = read_session(directory / 'sessionstore-backups/recovery.jsonlz4')
    if not session:
        return None
    urls = read_tabs(session, request['windows'], request['target'])
    if urls and len(urls) <= 256 and sum(map(len, urls)) <= 256 * 1024:
        return dict(kind='firefox', profile=name, urls=urls)
    return None
