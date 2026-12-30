"""Integration with an independent EDS client on the test bus."""

from datetime import datetime
import json
import os
from pathlib import Path
import select
import sqlite3
import subprocess
import time

import gi

gi.require_version('ECal', '2.0')
gi.require_version('EDataServer', '1.2')
gi.require_version('ICalGLib', '3.0')
from gi.repository import ECal, EDataServer as EDS, Gio, GLib, ICalGLib as ICal

if not (Path.home().name.startswith('daycat-calendar.') and
        str(Path.home()) == os.environ.get('XDG_RUNTIME_DIR') and
        Path.home().parent == Path('/tmp')):
    raise SystemExit('Use make test-calendar to run on a private session bus.')


def receive(condition):
    until = time.monotonic() + 6
    last = None
    context = GLib.MainContext.default()
    while time.monotonic() < until:
        # Serve timer properties on the test bus while waiting for the helper.
        while context.pending():
            context.iteration(False)
        if select.select([helper.stdout], [], [], 0.3)[0]:
            line = helper.stdout.readline()
            assert line, 'Calendar helper exited'
            last = json.loads(line)
            if condition(last):
                return last
    raise AssertionError(f'No calendar response matched. Last response was {last}')


def send(op, day='2027-01-15', error=False, **kwargs):
    message = dict(op=op, day=day, request=1, **kwargs)
    helper.stdin.write((json.dumps(message) + '\n').encode())
    data = receive(lambda reply: reply.get('request') == 1)
    assert bool(data.get('error')) == error, data
    return data


def external(uid, start, end, extra=''):
    event = ICal.Component.new_from_string(
        f'BEGIN:VEVENT\r\nUID:{uid}\r\nSUMMARY:{uid}\r\nDTSTART:{start}\r\n'
        f'DTEND:{end}\r\n{extra}END:VEVENT\r\n')
    client.create_object_sync(event, ECal.OperationFlags.NONE, None)


def test():
    initial = send('watch')
    assert initial['events'] == [] and initial['target'] == 'system-calendar'
    default = initial['target']
    send('create', target=default, start=422.5, end=435, text='Invalid', error=True)
    send('create', target=default, start=420, end=420, text='Invalid', error=True)
    send('create', target=default, start=-15, end=15, text='Invalid', error=True)
    send('create', target=default, start=420, end=1455, text='Invalid', error=True)
    early = send('create', target=default, start=0, end=15, text='Sport: Run')['events'][0]
    assert (early['start'], early['end']) == (0, 15) and early['version']
    late = send('edit', id=early['id'], version=early['version'],
                start=1427, end=1440, text='Sport: Yoga')['events'][0]
    assert (late['start'], late['end']) == (1427, 1440) and late['version']
    send('delete', id=late['id'], version=late['version'])
    title = 'Meeting, tea & coffee 🐈'
    created = send('create', target=default, start=945, end=990, text=title)['events'][0]
    source, uid, rid = json.loads(created['id'])
    assert source == default and not rid
    _, real = client.get_object_sync(uid, None, None)
    assert real.get_summary() == title
    assert real.get_dtstart().as_ical_string() == '20270115T144500Z'
    assert real.get_dtend().as_ical_string() == '20270115T153000Z'
    edited = send('edit', id=created['id'], version=created['version'],
                  start=1305, end=1320, text='Rescheduled')['events'][0]
    assert (edited['start'], edited['end']) == (1305, 1320)
    send('delete', id=created['id'], version=created['version'], error=True)
    assert not send('delete', id=edited['id'], version=edited['version'])['events']
    assert send('undo')['events'][0]['text'] == 'Rescheduled'

    # Changes from Calendar itself must arrive without reopening Daycat.
    external('outside', '20270115T090500Z', '20270115T094000Z', 'CATEGORIES:Sport,Home\r\n')
    first = receive(lambda data: len(data['events']) == 2)['events'][0]
    assert (first['start'], first['end']) == (605, 640) and not first['version']
    assert first['category'] == 'Sport'
    send('delete', id=first['id'], version=None, error=True)
    _, item = client.get_object_sync('outside', None, None)
    item.set_summary('Updated externally')
    item.set_dtstart(ICal.Time.new_from_string('20270115T150000Z'))
    item.set_dtend(ICal.Time.new_from_string('20270115T155000Z'))
    client.modify_object_sync(item, ECal.ObjModType.ALL, ECal.OperationFlags.NONE, None)
    updated = receive(lambda data: data['events'][0]['text'] == 'Updated externally')
    assert (updated['events'][0]['start'], updated['events'][0]['end']) == (960, 1010)
    client.remove_object_sync('outside', None, ECal.ObjModType.ALL, ECal.OperationFlags.NONE, None)
    receive(lambda data: len(data['events']) == 1)

    external('allday', '20270115', '20270116')
    external('cancelled', '20270115T100000Z', '20270115T110000Z', 'STATUS:CANCELLED\r\n')
    external('overnight', '20270114T213000Z', '20270115T073000Z')
    external('series', '20270114T090000Z', '20270114T100000Z', 'RRULE:FREQ=DAILY;COUNT=3\r\n')
    events = send('watch')['events']
    assert [e['text'] for e in events] == ['overnight', 'series', 'Rescheduled'], events
    assert (events[0]['start'], events[0]['end']) == (0, 510)
    next_day = send('watch', day='2027-01-16')['events']
    assert len(next_day) == 1 and next_day[0]['id'] != events[1]['id']
    send('watch', day='2027-03-28')
    send('create', day='2027-03-28', target=default, start=120, end=135,
         text='Nonexistent hour', error=True)
    summer = send('create', day='2027-03-28', target=default, start=420, end=435, text='DST')
    _, real = client.get_object_sync(json.loads(summer['saved'])[1], None, None)
    assert real.get_dtstart().as_ical_string() == '20270328T050000Z'
    print('Calendar integration tests passed')


def test_reschedule():
    day = '2027-01-19'
    target = send('watch', day)['target']
    send('create', day, target=target, start=540, end=600, text='Research: Read')
    first, second = send('create', day, target=target, start=600, end=660, text='Class: Teach')['events']

    def adjust(changes, error=False):
        return send('reschedule', day, changes=changes, error=error)['events']

    borrow = [dict(first, end=610), dict(second, start=610)]
    external('new-conflict', '20270119T090500Z', '20270119T091000Z')
    assert adjust(borrow, error=True)[:2] == [first, second]
    client.remove_object_sync('new-conflict', None, ECal.ObjModType.ALL, ECal.OperationFlags.NONE, None)
    changes = adjust(borrow)
    assert [(e['start'], e['end']) for e in changes] == [(540, 610), (610, 660)]
    # A stale second event must reject the entire batch before any writes.
    assert adjust([dict(changes[0], end=620), dict(second, start=620)], error=True) == changes
    restored = adjust([dict(changes[0], end=600), dict(changes[1], start=600)])
    assert [(e['start'], e['end']) for e in restored] == [(540, 600), (600, 660)]
    shift = [dict(restored[0], end=610), dict(restored[1], start=610, end=670)]
    # Another event appeared after Daycat showed the preview.
    external('fixed-meeting', '20270119T100500Z', '20270119T110000Z')
    conflict = adjust(shift, error=True)
    assert conflict[:2] == restored
    assert adjust([dict(conflict[2], end=730)], error=True) == conflict
    client.remove_object_sync('fixed-meeting', None, ECal.ObjModType.ALL, ECal.OperationFlags.NONE, None)
    shifted = adjust(shift)
    assert [(e['start'], e['end']) for e in shifted] == [(540, 610), (610, 670)]
    assert adjust([dict(shifted[1], end=680)])[1]['end'] == 680
    print('Calendar extension, borrow, postpone and undo passed')


def test_contexts():
    # Today plus 29 previous local dates. UTC offset changes during this range.
    send('watch', day='2027-04-15')
    external('too-old', '20270316T220000Z', '20270316T230000Z', 'CATEGORIES:Old\r\n')
    external('first', '20270316T230000Z', '20270317T000000Z', 'CATEGORIES:Work,Other\r\n')
    external('Workshop: Paper', '20270401T100000Z', '20270401T110000Z')
    external('repeating', '20270405T090000Z', '20270405T100000Z',
             'CATEGORIES:Sport\r\nRRULE:FREQ=DAILY;COUNT=4\r\n')
    external('cancelled-context', '20270414T090000Z', '20270414T100000Z',
             'STATUS:CANCELLED\r\nCATEGORIES:Cancelled\r\n')
    external('today', '20270415T210000Z', '20270415T220000Z', 'CATEGORIES:Family\r\n')
    external('tomorrow', '20270415T220000Z', '20270415T230000Z', 'CATEGORIES:Future\r\n')
    # Browsing the agenda on another date must not change the history range.
    send('watch', day='2027-04-16')
    reply = send('contexts', day='2027-04-15')
    assert not reply['partial'] and 'events' not in reply
    assert reply['contexts'] == [
        {'category': 'Family'}, {'category': 'Sport'},
        {'text': 'Workshop: Paper'}, {'category': 'Work'},
    ], reply
    external('still-watched', '20270416T090000Z', '20270416T100000Z')
    receive(lambda data: data.get('day') == '2027-04-16' and len(data.get('events', [])) == 2)
    print('Calendar context history passed')


def show_timer(app, enabled):
    subprocess.run(['gsettings', 'set', 'org.gnome.shell.extensions.daycat.preferences',
                    'show-' + app, str(enabled).lower()], check=True)


def test_pomodoros():
    # Simulate GNOME Pomodoro committing a session while the agenda is open.
    path = Path.home() / '.local/share/gnome-pomodoro/database.sqlite'
    path.parent.mkdir(parents=True, exist_ok=True)
    gnome = sqlite3.connect(path)
    gnome.execute('PRAGMA journal_mode=WAL')
    gnome.execute('CREATE TABLE entries ("datetime-local-string", "state-name", elapsed)')
    assert send('watch')['pomodoros'] == []
    gnome.execute("INSERT INTO entries VALUES ('2027-01-15T12:15:00', 'pomodoro', 1500)")
    gnome.commit()
    update = receive(lambda data: bool(data.get('pomodoros')))
    assert update == dict(day='2027-01-15', pomodoros=[dict(start=735, end=760)])
    assert send('watch', day='2027-01-16')['pomodoros'] == []
    assert send('watch')['pomodoros'] == update['pomodoros']

    path = Path.home() / '.var/app/io.github.focustimerhq.FocusTimer/data/focus-timer/database.sqlite'
    path.parent.mkdir(parents=True)
    db = sqlite3.connect(path)
    db.execute('PRAGMA journal_mode=WAL')
    db.execute('CREATE TABLE stats (date, "offset", duration, category)')
    db.execute("INSERT INTO stats VALUES ('2027-01-15', 44100000000, 1500000000, 'pomodoro')")
    db.commit()
    assert send('watch')['pomodoros'] == update['pomodoros']
    db.execute("INSERT INTO stats VALUES ('2027-01-15', 46800000000, 1500000000, 'pomodoro')")
    db.commit()
    update = receive(lambda data: len(data.get('pomodoros', [])) == 2)
    assert update['pomodoros'][-1] == dict(start=780, end=805)
    db.close()

    # A native install has partially overlapping history alongside Flatpak.
    path = Path.home() / '.local/share/focus-timer/database.sqlite'
    path.parent.mkdir(parents=True)
    db = sqlite3.connect(path)
    db.execute('CREATE TABLE stats (date, "offset", duration, category)')
    db.execute("INSERT INTO stats VALUES ('2027-01-15', 45000000000, 900000000, 'pomodoro')")
    db.commit()
    db.close()
    # This GNOME session extends past the end of the Flatpak session.
    gnome.execute("INSERT INTO entries VALUES ('2027-01-15T13:20:00', 'pomodoro', 1200)")
    gnome.commit()
    gnome.close()
    both = [dict(start=735, end=765), dict(start=780, end=820)]
    assert send('watch')['pomodoros'] == both
    show_timer('focus-timer', False)
    receive(lambda data: data.get('pomodoros') == [dict(start=735, end=760), dict(start=800, end=820)])
    show_timer('gnome-pomodoro', False)
    receive(lambda data: data.get('pomodoros') == [])
    show_timer('focus-timer', True)
    receive(lambda data: data.get('pomodoros') == [dict(start=735, end=765), dict(start=780, end=805)])
    show_timer('gnome-pomodoro', True)
    receive(lambda data: data.get('pomodoros') == both)
    print('Timer history and source selection tests passed')


def test_live_timers():
    bus = Gio.bus_get_sync(Gio.BusType.SESSION)

    def serve(name, interface, properties):
        xml = ''.join(f'<property name="{key}" type="{value.get_type_string()}" access="read"/>'
                      for key, value in properties.items())
        node = Gio.DBusNodeInfo.new_for_xml(f'<node><interface name="{interface}">{xml}</interface></node>')
        register = getattr(bus, 'register_object_with_closures2', bus.register_object)
        register('/' + name.replace('.', '/'), node.interfaces[0], None,
                 lambda conn, sender, path, iface, key: properties[key], None)
        return Gio.bus_own_name_on_connection(bus, name, Gio.BusNameOwnerFlags.NONE, None, None)

    now = datetime.now()
    day = now.date().isoformat()
    send('watch', day=day)
    state = GLib.Variant('s', 'pomodoro')
    gnome = serve('org.gnome.Pomodoro', 'org.gnome.Pomodoro', {
        'State': state, 'Elapsed': GLib.Variant('d', 60), 'StateDuration': GLib.Variant('d', 1500),
        'IsPaused': GLib.Variant('b', False),
    })
    # Keep the second interval separate from the first at any time of day.
    start = now.replace(hour=6 if now.hour >= 12 else 18, minute=0, second=0, microsecond=0)
    focus = serve('io.github.focustimerhq.FocusTimer', 'io.github.focustimerhq.FocusTimer.Timer', {
        'State': state, 'StartedTime': GLib.Variant('x', int(start.timestamp() * 1_000_000)),
        'Duration': GLib.Variant('x', 1_500_000_000), 'Offset': GLib.Variant('x', 0),
        'PausedTime': GLib.Variant('x', -1), 'FinishedTime': GLib.Variant('x', -1),
    })
    live = receive(lambda data: sum(row.get('active', False) for row in data.get('pomodoros', [])) == 2)
    second = dict(start=start.hour * 60, end=start.hour * 60 + 25, active=True)
    assert second in live['pomodoros']
    first = next(row for row in live['pomodoros'] if row.get('active') and row != second)
    show_timer('gnome-pomodoro', False)
    receive(lambda data: data.get('pomodoros') == [second])
    show_timer('gnome-pomodoro', True)
    receive(lambda data: data.get('pomodoros') == live['pomodoros'])
    Gio.bus_unown_name(focus)
    receive(lambda data: data.get('pomodoros') == [first])
    Gio.bus_unown_name(gnome)
    receive(lambda data: data.get('pomodoros') == [])
    print('Simultaneous live timers passed')


registry = EDS.SourceRegistry.new_sync(None)
source = registry.ref_default_calendar()
assert source.get_uid() == 'system-calendar' and source.get_extension('Calendar').get_backend_name() == 'local'
client = ECal.Client.connect_sync(source, ECal.ClientSourceType.EVENTS, 1, None)
with subprocess.Popen(['/usr/bin/python3', 'extension/calendar.py'], stdin=subprocess.PIPE,
                      stdout=subprocess.PIPE, bufsize=0) as helper:
    try:
        test()
        test_reschedule()
        test_contexts()
        test_live_timers()
        test_pomodoros()
    finally:
        helper.stdin.close()
        try:
            helper.wait(timeout=5)
        except subprocess.TimeoutExpired:
            # Popen.__exit__ otherwise waits forever if the startup watch failed.
            helper.kill()
            raise
