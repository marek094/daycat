"""Synthetic browser session records only. Never open a real browser profile."""

from io import BytesIO
from struct import pack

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

print('Browser tab restore tests passed')
