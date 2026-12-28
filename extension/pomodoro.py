"""Read Focus Timer and GNOME Pomodoro focus times without launching or controlling the timer."""

from contextlib import closing
from datetime import datetime, time, timedelta
from pathlib import Path
import sqlite3

from gi.repository import Gio, GLib

GNOME = 'org.gnome.Pomodoro'
FOCUS = 'io.github.focustimerhq.FocusTimer'
MINUTE = 60 * GLib.USEC_PER_SEC
SWITCHES = {FOCUS: 'show-focus-timer', GNOME: 'show-gnome-pomodoro'}


def focus_history(db, day):
    # Focus Timer groups early morning work with the previous date, using
    # offsets beyond 24 hours. Convert both buckets to local calendar minutes.
    previous = (day - timedelta(days=1)).isoformat()
    rows = db.execute('''
        SELECT date, "offset", duration FROM stats
        WHERE category = 'pomodoro' AND duration > 0 AND date IN (?, ?)
        ORDER BY date, "offset"
    ''', (previous, day.isoformat()))
    sessions = []
    for stamp, offset, duration in rows:
        if not isinstance(offset, int) or not isinstance(duration, int):
            continue
        start = offset - (1440 * MINUTE if stamp == previous else 0)
        end = min(1440 * MINUTE, start + duration)
        if end > max(0, start):
            sessions.append(dict(start=max(0, start) / MINUTE, end=end / MINUTE))
    return sessions


def focus_range(prop):
    start = prop('StartedTime', -1)
    duration = prop('Duration', 0)
    if start < 0 or duration <= 0 or prop('FinishedTime', -1) >= 0:
        return None
    if prop('PausedTime', -1) == start:
        return None
    end = start + duration + prop('Offset', 0)
    return start / GLib.USEC_PER_SEC, end / GLib.USEC_PER_SEC


def history(path, day):
    """Read either timer schema without creating a database."""
    if not path.is_file():
        return []
    sessions = []
    try:
        # Use the normal read-only SQLite connection so committed WAL entries
        # are visible even while the timer is still open.
        with closing(sqlite3.connect(path.as_uri() + '?mode=ro', uri=True, timeout=0.1)) as db:
            if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='stats'").fetchone():
                return focus_history(db, day)
            # Include sessions that started before midnight and continued today.
            rows = db.execute('''
                SELECT "datetime-local-string", elapsed FROM entries
                WHERE "state-name" = 'pomodoro' AND elapsed > 0
                  AND "datetime-local-string" >= ? AND "datetime-local-string" < ?
                ORDER BY "datetime-local-string"
            ''', ((day - timedelta(days=1)).isoformat(), (day + timedelta(days=1)).isoformat()))
            for stamp, elapsed in rows:
                try:
                    local = datetime.fromisoformat(stamp)
                    start = ((local.date() - day).days * 86400 +
                             local.hour * 3600 + local.minute * 60 + local.second)
                    end = min(86400, start + int(elapsed))
                    if end > max(0, start):
                        sessions.append(dict(start=max(0, start) / 60, end=end / 60))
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


def merge_intervals(sessions):
    """Cover each minute once, with live color only where a timer is active."""
    edges = []
    for row in sessions:
        live = int(row.get('active', False))
        edges.append((row['start'], 1, live))
        edges.append((row['end'], -1, -live))

    result = []
    count = active = 0
    left = 0
    for right, change, live_change in sorted(edges):
        if count and left < right:
            if (result and result[-1]['end'] == left and
                    result[-1].get('active', False) == bool(active)):
                result[-1]['end'] = right
            else:
                row = dict(start=left, end=right)
                if active:
                    row['active'] = True
                result.append(row)
        count += change
        active += live_change
        left = right
    return result


class Pomodoro:
    def __init__(self, notify):
        self.notify = notify
        self.day = None
        data = Path(GLib.get_user_data_dir())
        self.paths = {
            FOCUS: [Path.home() / '.var/app' / FOCUS / 'data/focus-timer/database.sqlite',
                    data / 'focus-timer/database.sqlite'],
            GNOME: [data / 'gnome-pomodoro/database.sqlite'],
        }
        self.monitors = {}
        self.proxies = {}
        self.pending = 0
        self.active = {}
        self.recorded = []
        schemas = Gio.SettingsSchemaSource.get_default()
        schema = schemas.lookup('org.gnome.pomodoro.state', True)
        keys = ('timer-state', 'timer-date', 'timer-state-date', 'timer-elapsed', 'timer-paused')
        self.gnome_settings = None
        if schema and all(schema.has_key(key) for key in keys):
            self.gnome_settings = Gio.Settings.new_full(schema, None, None)

        # The launcher exposes Daycat's local schema to the helper process.
        schema = schemas.lookup('org.gnome.shell.extensions.daycat.preferences', True)
        self.preferences = Gio.Settings.new_full(schema, None, None) if schema else None
        if self.preferences:
            for key in SWITCHES.values():
                self.preferences.connect('changed::' + key, self.configure)
        self.configure()
        for service in SWITCHES:
            interface = FOCUS + '.Timer' if service == FOCUS else GNOME
            Gio.DBusProxy.new_for_bus(
                Gio.BusType.SESSION, Gio.DBusProxyFlags.DO_NOT_AUTO_START,
                None, service, '/' + service.replace('.', '/'), interface, None, self.ready)

    def configure(self, *_):
        self.enabled = {service for service, key in SWITCHES.items()
                        if not self.preferences or self.preferences.get_boolean(key)}
        self.databases = {path for service in self.enabled for path in self.paths[service]}
        for path in self.monitors.keys() - self.databases:
            self.monitors.pop(path).cancel()
        if self.day:
            self.watch_database()
            self.schedule_refresh()

    def ready(self, source, result):
        try:
            proxy = Gio.DBusProxy.new_for_bus_finish(result)
        except GLib.Error:
            return
        self.proxies[proxy.get_name()] = proxy
        proxy.connect('g-properties-changed', self.changed)
        proxy.connect('notify::g-name-owner', self.sync)
        self.sync(proxy)

    def watch(self, day):
        self.day = day
        self.watch_database()
        self.recorded = self.read_history()
        return self.intervals()

    def read_history(self):
        return [row for path in self.databases for row in history(path, self.day)]

    def watch_database(self):
        for path in self.databases:
            if path in self.monitors or not path.parent.is_dir():
                continue
            try:
                directory = Gio.File.new_for_path(str(path.parent))
                monitor = directory.monitor_directory(Gio.FileMonitorFlags.NONE, None)
                monitor.connect('changed', self.file_changed)
                self.monitors[path] = monitor
            except GLib.Error:
                pass

    def file_changed(self, monitor, file, other, event):
        if event == Gio.FileMonitorEvent.CHANGED and file.get_basename() in (
                'database.sqlite', 'database.sqlite-wal'):
            self.schedule_refresh()

    def schedule_refresh(self):
        # The app commits its history asynchronously after the timer switches.
        if self.day and not self.pending:
            self.pending = GLib.timeout_add(200, self.refresh)

    def refresh(self):
        self.pending = 0
        self.recorded = self.read_history()
        self.publish()
        return GLib.SOURCE_REMOVE

    def intervals(self):
        sessions = self.recorded.copy()
        for service in self.enabled:
            if service in self.active:
                current = live_interval(self.day, *self.active[service])
                if current:
                    sessions.append(current)
        return merge_intervals(sessions)

    def publish(self):
        if self.day:
            self.notify(dict(day=str(self.day), pomodoros=self.intervals()))

    def changed(self, proxy, changed, invalidated):
        # Elapsed is broadcast every second. The range is fixed between
        # transitions, so no database queries or repaints are needed per tick.
        if invalidated or changed.unpack().keys() != {'Elapsed'}:
            self.sync(proxy)

    def sync(self, proxy, *_):
        def prop(name, default):
            value = proxy.get_cached_property(name)
            return value.unpack() if value is not None else default

        # Keep each timer's start and pause state independent, even when hidden.
        service = proxy.get_name()
        previous = self.active.pop(service, None)
        current = None
        if proxy.get_name_owner() and prop('State', '') == 'pomodoro':
            if service == FOCUS:
                current = focus_range(prop)
            else:
                current = timer_range(GLib.get_real_time() / GLib.USEC_PER_SEC,
                                      prop('Elapsed', 0), prop('StateDuration', 0),
                                      prop('IsPaused', False), previous, self.gnome_settings)
        if current:
            self.active[service] = current
        if service in self.enabled:
            self.watch_database()
            if previous != current:
                if previous and not current:
                    self.schedule_refresh()
                self.publish()
