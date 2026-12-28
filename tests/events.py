"""Integration with an independent EDS client on the test bus."""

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
from gi.repository import ECal, EDataServer as EDS, ICalGLib as ICal

if not (Path.home().name.startswith('daycat-calendar.') and
        str(Path.home()) == os.environ.get('XDG_RUNTIME_DIR') and
        Path.home().parent == Path('/tmp')):
    raise SystemExit('Use make test-calendar to run on a private session bus.')


def receive(condition):
    until = time.monotonic() + 6
    last = None
    while time.monotonic() < until:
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


def test_pomodoros():
    # Simulate GNOME Pomodoro committing a session while the agenda is open.
    path = Path.home() / '.local/share/gnome-pomodoro/database.sqlite'
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path)
    db.execute('PRAGMA journal_mode=WAL')
    db.execute('CREATE TABLE entries ("datetime-local-string", "state-name", elapsed)')
    assert send('watch')['pomodoros'] == []
    db.execute("INSERT INTO entries VALUES ('2027-01-15T12:15:00', 'pomodoro', 1500)")
    db.commit()
    update = receive(lambda data: bool(data.get('pomodoros')))
    assert update == dict(day='2027-01-15', pomodoros=[dict(start=735, end=760)])
    assert send('watch', day='2027-01-16')['pomodoros'] == []
    assert send('watch')['pomodoros'] == update['pomodoros']
    db.close()
    print('Pomodoro history updates passed')


registry = EDS.SourceRegistry.new_sync(None)
source = registry.ref_default_calendar()
assert source.get_uid() == 'system-calendar' and source.get_extension('Calendar').get_backend_name() == 'local'
client = ECal.Client.connect_sync(source, ECal.ClientSourceType.EVENTS, 1, None)
with subprocess.Popen(['/usr/bin/python3', 'extension/calendar.py'], stdin=subprocess.PIPE,
                      stdout=subprocess.PIPE, bufsize=0) as helper:
    try:
        test()
        test_pomodoros()
    finally:
        helper.stdin.close()
        helper.wait(timeout=5)
