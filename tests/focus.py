"""Exercise both timer readers without a desktop session or user data."""

from datetime import date, datetime, timedelta
from pathlib import Path
import sqlite3
import tempfile

from pomodoro import focus_range, history, live_interval, merge_intervals, timer_range


day = date(2026, 12, 24)
with tempfile.TemporaryDirectory() as tmp:
    path = Path(tmp) / 'database.sqlite'
    assert history(path, day) == [] and not path.exists()
    writer = sqlite3.connect(path)
    writer.execute('PRAGMA journal_mode=WAL')
    assert history(path, day) == []
    writer.execute('CREATE TABLE entries ("datetime-local-string", "state-name", elapsed)')
    writer.executemany('INSERT INTO entries VALUES (?, ?, ?)', [
        ('2026-12-24T11:00:00', 'pomodoro', 300),
        ('2026-12-23T09:00:00', 'pomodoro', 1500),
        ('2026-12-23T23:55:00', 'pomodoro', 600),
        ('2026-12-24T09:10:30', 'pomodoro', 1500),
        ('2026-12-24T09:35:30', 'short-break', 300),
        ('2026-12-24T09:40:30', 'long-break', 600),
        ('2026-12-24T10:00:00', 'pomodoro', 0),
        ('2026-12-24T11:11:11', 'pomodoro', -100),
        ('2026-12-24T23:50:00', 'pomodoro', 600),
        ('2026-12-25T00:00:00', 'pomodoro', 900),
    ])
    writer.commit()
    assert history(path, day) == [
        dict(start=0, end=5), dict(start=550.5, end=575.5),
        dict(start=660, end=665), dict(start=1430, end=1440)]
    assert history(path, day + timedelta(days=1)) == [dict(start=0, end=15)]
    writer.execute('CREATE TABLE stats (date, "offset", duration, category)')
    minute = 60_000_000
    writer.executemany('INSERT INTO stats VALUES (?, ?, ?, ?)', [
        ('2026-12-23', 1500 * minute, 25 * minute, 'pomodoro'),
        ('2026-12-24', 600 * minute, 5 * minute, 'break'),
        ('2026-12-24', 1430 * minute, 25 * minute, 'pomodoro'),
        ('2026-12-24', 1500 * minute, 25 * minute, 'pomodoro'),
    ])
    writer.commit()
    assert history(path, day) == [dict(start=60, end=85), dict(start=1430, end=1440)]
    assert history(path, day + timedelta(days=1)) == [dict(start=0, end=15), dict(start=60, end=85)]
    writer.close()

now = datetime(2026, 12, 24, 10, 5).timestamp()
running = timer_range(now, 300, 1500, False, None, None)
assert live_interval(day, *running) == dict(start=600, end=625, active=True)
assert live_interval(day - timedelta(days=1), *running) is None
assert timer_range(now, 0, 1500, True, None, None) is None
assert timer_range(now, 300, 0, False, None, None) is None
assert timer_range(now + 600, 300, 1500, True, running, None) == running
resumed = timer_range(now + 600, 300, 1500, False, running, None)
assert live_interval(day, *resumed) == dict(start=600, end=635, active=True)
midnight = datetime(2026, 12, 25).timestamp()
assert live_interval(day, midnight - 600, midnight + 900) == dict(start=1430, end=1440, active=True)
assert live_interval(day + timedelta(days=1), midnight - 600, midnight + 900) == dict(start=0, end=15, active=True)
timer = dict(StartedTime=int(now * 1_000_000), Duration=25 * minute, Offset=5 * minute)
assert live_interval(day, *focus_range(timer.get)) == dict(start=605, end=635, active=True)
timer['PausedTime'] = timer['StartedTime']
assert focus_range(timer.get) is None
timer.update(PausedTime=-1, FinishedTime=timer['StartedTime'] + 30 * minute)
assert focus_range(timer.get) is None

# Duplicate imports, partially overlapping live timers, and live stats updates
# should never paint the same part of the ruler twice.
recorded = dict(start=600, end=630)
assert merge_intervals([
    recorded, dict(start=640, end=655), dict(start=620, end=635),
    dict(start=610, end=625, active=True), recorded,
    dict(start=605, end=620, active=True),
]) == [dict(start=600, end=605), dict(start=605, end=625, active=True),
       dict(start=625, end=635), dict(start=640, end=655)]
assert recorded == dict(start=600, end=630)
assert merge_intervals([]) == []
print('Focus Timer and GNOME Pomodoro tests passed')
