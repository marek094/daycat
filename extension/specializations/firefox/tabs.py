"""Read Firefox's live recovery snapshot for one normal window."""

from configparser import ConfigParser, Error
import ctypes
import json
from pathlib import Path
import re
import struct

from ..browser_data import clean_url, match_title

MAX_BYTES = 64 * 1024 * 1024


def profile_roots():
    home = Path.home()
    return {home / suffix for suffix in (
        '.mozilla/firefox', '.config/mozilla/firefox', 'snap/firefox/common/.mozilla/firefox',
        '.var/app/org.mozilla.firefox/.mozilla/firefox')}


def named_profiles(root):
    path = root / 'profiles.ini'
    if not path.is_file() or path.stat().st_size > MAX_BYTES:
        return
    profiles = ConfigParser(interpolation=None)
    try:
        profiles.read(path, encoding='utf8')
    except Error:
        return
    for key in profiles.sections():
        section = profiles[key]
        if key.startswith('Profile') and section.get('Name') and section.get('Path'):
            directory = root / section['Path']
            if directory.parent == root and directory.name != '..':
                yield directory, section['Name']


def active_profile(pid):
    # Only use a profile actually held by this process. Do not select the
    # last-used profile or inspect the contents of the browsing history.
    roots = profile_roots()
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
    return next((pair for pair in named_profiles(directory.parent) if pair[0] == directory), None)


def startup_tabs(request):
    """Firefox moves the clean shutdown file to backups once startup begins."""
    matches = {path.resolve() for root in profile_roots() for path, name in named_profiles(root)
               if name == request['profile'] and path.is_dir()}
    if len(matches) != 1:
        return None
    directory = matches.pop()
    prefs = directory / 'prefs.js'
    if not prefs.is_file() or prefs.stat().st_size > MAX_BYTES:
        return None
    with prefs.open(encoding='utf-8') as stream:
        if not any(re.fullmatch(r'user_pref\("browser\.startup\.page",\s*3\);', line.strip())
                   for line in stream):
            return None
    path = directory / 'sessionstore.jsonlz4'
    if not path.is_file():
        return None
    session = read_session(path)
    return read_tabs(session, [{}], 0) if session else None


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
