"""Synthetic browser session records only. Never open a real browser profile."""

from io import BytesIO
import os
from pathlib import Path
from struct import pack
from tempfile import TemporaryDirectory
from unittest.mock import patch

from specializations.browser import handle
from specializations.chromium.tabs import EPOCH, HEADER, read_tabs
from specializations.firefox.tabs import read_tabs as firefox_tabs


def record(command, *args, data=b''):
    payload = pack('<' + 'i' * len(args), *args) + data
    return pack('<HB', len(payload) + 1, command) + payload


def page(tab, index, url, title=''):
    encoded = url.encode('utf8')
    text = title.encode('utf-16-le')
    data = encoded + bytes(-len(encoded) % 4) + pack('<I', len(text) // 2) + text
    return record(6, 12 + len(data), tab, index, len(encoded), data=data)


def tab(win, number, order, url):
    return record(0, win, number) + record(2, number, order) + page(number, 0, url)


first = {'size': [800, 600], 'time': 1000}
second = {'size': [800, 600], 'time': 3000}
windows = [first, second]
session = (HEADER + tab(1, 101, 2, 'file:///tmp/Day%20one.pdf')
           + tab(1, 102, 0, 'https://example.org/previous')
           + page(102, 1, 'https://example.org/current') + record(7, 102, 1)
           + tab(1, 103, 1, 'https://example.org/closed') + record(16, 103)
           + tab(2, 201, 0, 'https://example.com/unmarked')
           + record(21, 101, 0, data=pack('<q', EPOCH + 1000000))
           + record(21, 201, 0, data=pack('<q', EPOCH + 3000000)))
expected = (1, ['https://example.org/current', 'file:///tmp/Day%20one.pdf'])
assert read_tabs(BytesIO(session), windows, 0) == expected
assert read_tabs(BytesIO(session), windows, 1) == (2, ['https://example.com/unmarked'])
assert read_tabs(BytesIO(session), [first], 0) is None
assert read_tabs(BytesIO(session), [first, first], 0) is None
assert read_tabs(BytesIO(session), [first, first], 0, previous=1) == expected
named = session + record(8, 1, 2) + page(101, 0, 'file:///tmp/Day%20one.pdf', 'Day one')
peer = dict(first, title='Day one - Brave')
assert read_tabs(BytesIO(named), [first, peer], 1) == expected
assert read_tabs(BytesIO(named), [peer, peer], 1) is None
assert read_tabs(BytesIO(session + record(17, 2)), [second], 0) == expected
assert read_tabs(BytesIO(session + record(7, 102, 0)), windows, 0)[1][0].endswith('/previous')
assert read_tabs(BytesIO(session + record(24, 102, 0, 1)), windows, 0) == expected
assert read_tabs(BytesIO(session[:-2]), windows, 0) is None
assert read_tabs(BytesIO(b'SNSS\x05\0\0\0' + session[8:]), windows, 0) is None
for unsafe in ['javascript:alert(1)', 'data:text/plain,abc', '--private', 'file://example.com/a',
               'https://user:password@example.org/', 'https://example.org/\0bad', 'brave://settings']:
    assert read_tabs(BytesIO(HEADER + tab(1, 101, 0, unsafe)), [first], 0) is None

regular = {'selected': 1, 'tabs': [
    {'index': 2, 'entries': [{'url': 'https://example.org/old'},
                             {'url': 'https://example.org/current', 'title': 'Work'}]},
    {'entries': [{'url': 'file:///tmp/notes.pdf'}]},
    {'entries': [{'url': 'about:config'}]},
]}
private = {'isPrivate': True, 'tabs': [{'entries': [{'url': 'https://example.com/private'}]}]}
assert firefox_tabs({'windows': [private, regular]}, [{'title': 'Work — Mozilla Firefox'}], 0) == [
    'https://example.org/current', 'file:///tmp/notes.pdf']

# On Wayland Firefox saves the buffer size including shadows. The visible
# frame is smaller. A page title shared by both windows cannot identify one.
peers = [
    {'title': 'Work — Mozilla Firefox', 'frame': [997, 673], 'size': [1049, 725]},
    {'title': 'Work — Mozilla Firefox', 'frame': [1280, 900], 'size': [1332, 952]},
]
both = {'windows': [
    {'width': 1332, 'height': 952, 'tabs': [{'entries': [
        {'title': 'Work', 'url': 'https://example.com/unmarked'}]}]},
    dict(regular, width=1049, height=725),
]}
assert firefox_tabs(both, peers, 0) == ['https://example.org/current', 'file:///tmp/notes.pdf']
assert firefox_tabs(both, [peers[0], peers[0]], 0) is None

# On a cold start, passing the same URLs as the browser's own session
# doubles the tabs. Compare the full ordered list, including repeats.
with TemporaryDirectory() as home, patch.dict(os.environ, HOME=home, XDG_CONFIG_HOME=home):
    urls = ['https://example.org/a', 'https://example.org/b', 'https://example.org/b']
    single = HEADER + b''.join(tab(1, i + 1, i, url) for i, url in enumerate(urls))
    for kind, executable, root in [
        ('brave', 'brave-browser-stable', 'BraveSoftware/Brave-Browser'),
        ('brave', 'brave-browser-beta', 'BraveSoftware/Brave-Browser-Beta'),
        ('chrome', 'google-chrome', 'google-chrome'),
    ]:
        request = dict(op='startup', kind=kind, executable=executable, profile='Profile 2', urls=urls)
        directory = Path(home, root, 'Profile 2')
        sessions = directory / 'Sessions'
        sessions.mkdir(parents=True)
        prefs = directory / 'Preferences'
        prefs.write_text('{}')
        (sessions / 'Session_9').write_bytes(session)
        latest = sessions / 'Session_10'
        latest.write_bytes(single)
        assert handle(request) == ('resume' if kind == 'brave' else None)
        prefs.write_text('{"session":{"restore_on_startup":1}}')
        assert handle(request) == 'resume'
        assert handle(dict(request, urls=urls[:2])) == 'separate'
        assert handle(dict(request, urls=urls[::-1])) == 'separate'
        assert handle(dict(request, profile='Default')) is None
        prefs.write_text('{"session":{"restore_on_startup":5}}')
        assert handle(request) is None
        prefs.write_text('{"session":{"restore_on_startup":1},"profile":{"exit_type":"Crashed"}}')
        assert handle(request) is None
        prefs.write_text('{"session":{"restore_on_startup":1}}')
        latest.write_bytes(single + tab(2, 20, 0, 'https://example.com/other'))
        assert handle(request) is None
        latest.write_bytes(b'unknown')
        assert handle(request) is None

    root = Path(home, '.config/mozilla/firefox')
    directory = root / 'test.default'
    directory.mkdir(parents=True)
    (root / 'profiles.ini').write_text('[Profile0]\nName=work\nPath=test.default\n')
    prefs = directory / 'prefs.js'
    path = directory / 'sessionstore.jsonlz4'
    request = dict(op='startup', kind='firefox', profile='work', urls=urls)
    prefs.write_text('user_pref("browser.startup.page", 3);\n')
    assert handle(request) is None
    path.touch()
    window = {'tabs': [{'entries': [{'url': url}]} for url in urls]}
    with patch('specializations.firefox.tabs.read_session', return_value={'windows': [window]}) as read:
        assert handle(request) == 'resume'
        read.assert_called_once_with(path)
        assert handle(dict(request, profile='personal')) is None
        assert handle(dict(request, urls=urls[::-1])) == 'separate'
        prefs.write_text('user_pref("browser.startup.page", 1);\n')
        assert handle(request) is None

print('Browser tab restore tests passed')
