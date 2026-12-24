"""Read GNOME Pomodoro focus times without launching or controlling the timer."""

from contextlib import closing
from datetime import datetime, time, timedelta
from pathlib import Path
import sqlite3

from gi.repository import Gio, GLib

SERVICE = 'org.gnome.Pomodoro'


def history(path, day):
    """GNOME Pomodoro stores the original local start and elapsed seconds."""
    if not path.is_file():
        return []
    sessions = []
    try:
        # Use the normal read-only SQLite connection so committed WAL entries
        # are visible even while GNOME Pomodoro is still open.
        with closing(sqlite3.connect(path.as_uri() + '?mode=ro', uri=True, timeout=0.1)) as db:
            rows = db.execute('''
                SELECT "datetime-local-string", elapsed FROM entries
                WHERE "state-name" = 'pomodoro' AND elapsed > 0
                  AND "datetime-local-string" >= ? AND "datetime-local-string" < ?
                ORDER BY "datetime-local-string"
            ''', (day.isoformat(), (day + timedelta(days=1)).isoformat()))
            for stamp, elapsed in rows:
                try:
                    local = datetime.fromisoformat(stamp)
                    start = local.hour * 60 + local.minute + local.second / 60
                    end = min(1440, start + int(elapsed) / 60)
                    if end > start:
                        sessions.append(dict(start=start, end=end))
                except (TypeError, ValueError, OverflowError):
                    continue
    except sqlite3.Error:
        # History is optional, including on versions with a different schema.
        return []
    return sessions


def live_interval(day, start, end):
    """Project absolute timer timestamps onto the selected local day."""
    base = datetime.combine(day, time.min)
    left = max(0, (datetime.fromtimestamp(start) - base).total_seconds() / 60)
    right = min(1440, (datetime.fromtimestamp(end) - base).total_seconds() / 60)
    if left < right:
        return dict(start=left, end=right, active=True)
    return None


def timer_range(now, elapsed, duration, paused, previous, settings):
    # A zero-length paused state is waiting for activity after a break.
    if duration <= 0 or (paused and elapsed <= 0):
        return None
    if paused and previous:
        return previous
    start = previous[0] if previous else now - elapsed
    # The proxy only exposes elapsed work time. Recover the actual start and
    # pause timestamp if Daycat was enabled halfway through a session.
    if not previous and settings and settings.get_string('timer-state') == 'pomodoro':
        try:
            saved = datetime.fromisoformat(settings.get_string('timer-date')).timestamp()
            origin = datetime.fromisoformat(settings.get_string('timer-state-date')).timestamp()
            worked = settings.get_double('timer-elapsed')
            expected = worked if paused else worked + now - saved
            if settings.get_boolean('timer-paused') == paused and abs(expected - elapsed) < 3:
                start = origin if worked > 0 else saved
                if paused:
                    now = saved
        except (ValueError, OverflowError, OSError):
            pass
    return start, now + duration - elapsed


class Pomodoro:
    def __init__(self, notify):
        self.notify = notify
        self.day = None
        self.database = Path(GLib.get_user_data_dir()) / 'gnome-pomodoro/database.sqlite'
        self.monitor = None
        self.pending = 0
        self.active = None
        self.recorded = []
        schema = Gio.SettingsSchemaSource.get_default().lookup('org.gnome.pomodoro.state', True)
        keys = ('timer-state', 'timer-date', 'timer-state-date', 'timer-elapsed', 'timer-paused')
        self.settings = None
        if schema and all(schema.has_key(key) for key in keys):
            self.settings = Gio.Settings.new_full(schema, None, None)
        Gio.DBusProxy.new_for_bus(
            Gio.BusType.SESSION, Gio.DBusProxyFlags.DO_NOT_AUTO_START,
            None, SERVICE, '/org/gnome/Pomodoro', SERVICE, None, self.ready)

    def ready(self, source, result):
        try:
            self.proxy = Gio.DBusProxy.new_for_bus_finish(result)
        except GLib.Error:
            return
        self.proxy.connect('g-properties-changed', self.changed)
        self.proxy.connect('notify::g-name-owner', self.sync)
        self.sync()

    def watch(self, day):
        self.day = day
        self.recorded = history(self.database, day)
        self.watch_database()
        return self.intervals()

    def watch_database(self):
        if self.monitor is None and self.database.parent.is_dir():
            try:
                directory = Gio.File.new_for_path(str(self.database.parent))
                self.monitor = directory.monitor_directory(Gio.FileMonitorFlags.NONE, None)
                self.monitor.connect('changed', self.file_changed)
            except GLib.Error:
                pass

    def file_changed(self, monitor, file, other, event):
        if event == Gio.FileMonitorEvent.CHANGED and file.get_basename() in (
                self.database.name, self.database.name + '-wal'):
            self.schedule_refresh()

    def schedule_refresh(self):
        # The app commits its history asynchronously after the timer switches.
        if self.day and not self.pending:
            self.pending = GLib.timeout_add(200, self.refresh)

    def refresh(self):
        self.pending = 0
        self.recorded = history(self.database, self.day)
        self.publish()
        return GLib.SOURCE_REMOVE

    def intervals(self):
        current = live_interval(self.day, *self.active) if self.active else None
        if not current:
            return self.recorded
        return [*self.recorded, current]

    def publish(self):
        if self.day:
            self.notify(dict(day=str(self.day), pomodoros=self.intervals()))

    def changed(self, proxy, changed, invalidated):
        # Elapsed is broadcast every second. The range is fixed between
        # transitions, so no database queries or repaints are needed per tick.
        if invalidated or changed.unpack().keys() != {'Elapsed'}:
            self.sync()

    def sync(self, *_):
        def prop(name, default):
            value = self.proxy.get_cached_property(name)
            return value.unpack() if value is not None else default

        previous = self.active
        self.active = None
        if self.proxy.get_name_owner() and prop('State', '') == 'pomodoro':
            self.active = timer_range(GLib.get_real_time() / GLib.USEC_PER_SEC,
                                      prop('Elapsed', 0), prop('StateDuration', 0),
                                      prop('IsPaused', False), previous, self.settings)
        self.watch_database()
        if previous != self.active:
            if previous and not self.active:
                self.schedule_refresh()
            self.publish()
