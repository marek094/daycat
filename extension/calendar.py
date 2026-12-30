"""GNOME Calendar backend for Daycat. EDS calls run outside GNOME Shell."""

from datetime import date, datetime, time, timedelta, timezone
from hashlib import sha256
import json
import os
import sys
import uuid

import gi

gi.require_version('ECal', '2.0')
gi.require_version('EDataServer', '1.2')
gi.require_version('ICalGLib', '3.0')
from gi.repository import ECal, EDataServer as EDS, GLib, GObject, ICalGLib as ICal
from pomodoro import Pomodoro

CALENDAR = EDS.SOURCE_EXTENSION_CALENDAR
UTC = ICal.Timezone.get_utc_timezone()
FLAGS = ECal.OperationFlags.CONFLICT_FAIL | ECal.OperationFlags.DISABLE_ITIP_MESSAGE
KIND = ICal.PropertyKind


def stamp(value):
    return ICal.Time.new_from_timet_with_zone(int(value.timestamp()), False, UTC)


def version(component):
    return sha256(component.as_ical_string().encode()).hexdigest()


def standalone(component):
    # Meetings and repeating series are edited in GNOME Calendar.
    return (component.get_uid().endswith('@daycat.local') and
            not any(component.get_first_property(kind) for kind in (
                KIND.RRULE_PROPERTY, KIND.RDATE_PROPERTY, KIND.RECURRENCEID_PROPERTY,
                KIND.ATTENDEE_PROPERTY, KIND.ORGANIZER_PROPERTY)))


def cancelled(component):
    # Older libical returns an invalid enum when STATUS is absent.
    status = component.get_first_property(KIND.STATUS_PROPERTY)
    return status is not None and status.get_status() == ICal.PropertyStatus.CANCELLED


def category(component):
    # libical expands comma-separated categories into individual properties.
    prop = component.get_first_property(KIND.CATEGORIES_PROPERTY)
    while prop:
        name = (prop.get_categories() or '').strip()
        if name:
            return name
        prop = component.get_next_property(KIND.CATEGORIES_PROPERTY)
    return None


def valid_times(start, end):
    return type(start) is int and type(end) is int and 0 <= start < end <= 1440


def interval(day, request):
    start, end = request['start'], request['end']
    text = request['text'].strip()
    if not (valid_times(start, end) and 0 < len(text) <= 256 and '\0' not in text):
        raise ValueError('Check the title and time range.')
    base = datetime.combine(day, time.min)
    begin, finish = (base + timedelta(minutes=t) for t in (start, end))
    if any(datetime.fromtimestamp(t.timestamp()) != t for t in (begin, finish)):
        raise ValueError('That time does not exist on this date.')
    return text, stamp(begin), stamp(finish)


class Calendar:
    def __init__(self, notify):
        self.registry = EDS.SourceRegistry.new_sync(None)
        self.notify = notify
        self.day = None
        self.target = None
        self.clients = {}
        self.views = []
        self.pending = 0
        self.deleted = None
        for signal in ('source-added', 'source-removed', 'source-changed',
                       'source-enabled', 'source-disabled'):
            self.registry.connect(signal, self.sources_changed)
        self.registry.connect('notify::default-calendar', self.sources_changed)

    def sources_changed(self, registry, source):
        if isinstance(source, EDS.Source) and not source.has_extension(CALENDAR):
            return
        if self.day:
            self.watch(self.day)
            self.changed()

    def changed(self, *_):
        if not self.pending:
            self.pending = GLib.timeout_add(120, self.publish)

    def publish(self):
        self.pending = 0
        self.notify(self.snapshot())
        return GLib.SOURCE_REMOVE

    def watch(self, day):
        for view in self.views:
            try:
                view.stop()
            except GLib.Error:
                pass
        self.views.clear()
        if self.day != day:
            self.deleted = None
        self.day = day
        self.begin = datetime.combine(day, time.min)
        self.finish = self.begin + timedelta(days=1)
        self.zone = ICal.Timezone.get_builtin_timezone(GLib.TimeZone.new_local().get_identifier()) or UTC
        self.unavailable = False
        old_clients, self.clients = self.clients, {}
        start, end = (t.astimezone(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
                      for t in (self.begin, self.finish))
        query = f'(occur-in-time-range? (make-time "{start}") (make-time "{end}"))'
        for source in self.registry.list_enabled(CALENDAR):
            spec = source.get_extension(CALENDAR)
            if not spec.get_selected():
                continue
            uid = source.get_uid()
            try:
                client = old_clients.get(uid)
                if not client:
                    # ECal's unsigned -1 skips the per-source network wait.
                    # Read the local data now and follow updates as EDS syncs.
                    client = ECal.Client.connect_sync(
                        source, ECal.ClientSourceType.EVENTS, GLib.MAXUINT32, None)
                    GObject.Object.connect(client, 'notify::online', self.changed)
                    GObject.Object.connect(client, 'notify::readonly', self.changed)
                client.set_default_timezone(self.zone)
                self.clients[uid] = client
                _, view = client.get_view_sync(query, None)
                # The initial snapshot below already includes recurring instances.
                view.set_flags(ECal.ClientViewFlags(0))
                for signal in ('objects-added', 'objects-modified', 'objects-removed'):
                    view.connect(signal, self.changed)
                view.start()
                self.views.append(view)
            except GLib.Error:
                self.unavailable = True

    def minutes(self, value):
        instant = value.as_timet_with_zone(value.get_timezone() or self.zone)
        return int((datetime.fromtimestamp(instant) - self.begin).total_seconds() // 60)

    def contexts(self, today):
        # A separate, read-only range query leaves the live agenda view alone.
        if not self.day:
            return dict(contexts=[], partial=True)
        first = datetime.combine(today - timedelta(days=29), time.min)
        until = datetime.combine(today + timedelta(days=1), time.min)
        begin, finish = int(first.timestamp()), int(until.timestamp())
        latest = {}
        failed = self.unavailable

        def instance(component, start, end, *_):
            if cancelled(component):
                return True
            when = start.as_timet_with_zone(start.get_timezone() or self.zone)
            if when >= finish or end.as_timet_with_zone(end.get_timezone() or self.zone) <= begin:
                return True
            name = category(component)
            # Use the same title parser as the ruler. Skip ordinary titles.
            text = component.get_summary() or ''
            if name or ':' in text:
                candidate = ('category', name) if name else ('text', text)
                latest[candidate] = max(when, latest.get(candidate, when))
            return True

        for client in self.clients.values():
            try:
                client.generate_instances_sync(begin, finish, None, instance, None)
            except GLib.Error:
                failed = True
        ordered = sorted(latest, key=latest.get, reverse=True)
        return dict(contexts=[{key: value} for key, value in ordered], partial=failed)

    def snapshot(self):
        events = []
        failed = self.unavailable
        for source, client in self.clients.items():
            def instance(component, start, end, *_):
                if start.is_date() or cancelled(component):
                    return True
                a, b = self.minutes(start), self.minutes(end)
                if a >= 1440 or b <= 0:
                    return True
                uid = component.get_uid()
                rid = component.get_first_property(KIND.RECURRENCEID_PROPERTY)
                key = json.dumps([source, uid, rid.get_value_as_string() if rid else ''])
                editable = (not client.is_readonly() and standalone(component)
                            and valid_times(a, b))
                events.append(dict(id=key, source=source, start=max(0, a), end=min(1440, b),
                                   category=category(component),
                                   text=component.get_summary() or 'Untitled event',
                                   version=version(component) if editable else None))
                return True

            try:
                client.generate_instances_sync(int(self.begin.timestamp()),
                                               int(self.finish.timestamp()), None, instance, None)
            except GLib.Error:
                failed = True
        events.sort(key=lambda e: (e['start'], e['end']))
        # A remote calendar can become writable after the first snapshot.
        default = self.registry.ref_default_calendar()
        target = self.clients.get(default.get_uid()) if default else None
        self.target = default.get_uid() if target and not target.is_readonly() else None
        name = default.get_display_name() if self.target else None
        return dict(day=str(self.day), events=events, target=self.target, name=name, partial=failed)

    def reschedule(self, changes):
        """Validate the entire preview again, then submit one EDS batch."""
        snapshot = self.snapshot()
        if snapshot['partial'] or len(changes) not in (1, 2):
            raise ValueError('Check that all calendars are available.')
        events = {e['id']: e for e in snapshot['events']}
        ids = {change['id'] for change in changes}
        if len(ids) != len(changes):
            raise ValueError('Select distinct events.')
        updates = []
        source = None
        previous_end = None
        for change in changes:
            saved = events[change['id']]
            calendar, uid, rid = json.loads(saved['id'])
            if (rid or not saved['version'] or saved['version'] != change['version']
                    or (source and source != calendar)):
                raise ValueError('The schedule changed. Review the times again.')
            source = calendar
            start, end = change['start'], change['end']
            _, begin, finish = interval(self.day, dict(start=start, end=end, text=saved['text']))
            if previous_end is not None and start != previous_end:
                raise ValueError('Check the new times.')
            previous_end = end
            for other in events.values():
                if other['id'] in ids:
                    continue
                # Only test newly occupied minutes. Existing overlaps outside
                # the edit should not prevent shrinking or undoing a block.
                left, right = max(start, other['start']), min(end, other['end'])
                if left < right and (left < saved['start'] or right > saved['end']):
                    raise ValueError('Another calendar event now occupies that time.')
            client = self.clients[source]
            _, event = client.get_object_sync(uid, None, None)
            if not standalone(event) or version(event) != saved['version']:
                raise ValueError('This event changed. Select it again.')
            event.set_dtstart(begin)
            event.set_dtend(finish)
            event.set_dtstamp(ICal.Time.new_current_with_zone(UTC))
            event.set_sequence(event.get_sequence() + 1)
            updates.append(event)
        if not client.modify_objects_sync(updates, ECal.ObjModType.ALL, FLAGS, None):
            raise ValueError('Calendar could not update the schedule.')

    def change(self, request):
        if request['day'] != str(self.day):
            raise ValueError('Select the date again.')
        op = request['op']
        if op == 'reschedule':
            return self.reschedule(request['changes'])
        if op == 'undo':
            if not self.deleted:
                raise ValueError('There is no event to restore.')
            source, event = self.deleted
            client = self.clients[source]
            _, uid = client.create_object_sync(event, FLAGS, None)
        elif op == 'create':
            if not self.target or self.target != request['target']:
                raise ValueError('Check your default calendar in GNOME Calendar.')
            source = self.target
            client = self.clients[source]
            event = ICal.Component.new_vevent()
            event.set_uid(f'{uuid.uuid4()}@daycat.local')
        elif op in ('edit', 'delete'):
            source, uid, rid = json.loads(request['id'])
            client = self.clients[source]
            _, event = client.get_object_sync(uid, None, None)
            if rid or not standalone(event) or version(event) != request['version']:
                raise ValueError('This event changed. Select it again.')
            if op == 'delete':
                client.remove_object_sync(uid, None, ECal.ObjModType.ALL, FLAGS, None)
                self.deleted = (source, event)
                return None
        else:
            raise ValueError('Unknown calendar action.')

        if op in ('create', 'edit'):
            text, start, end = interval(self.day, request)
            event.set_summary(text)
            event.set_dtstamp(ICal.Time.new_current_with_zone(UTC))
            event.set_dtstart(start)
            event.set_dtend(end)
            if op == 'create':
                _, uid = client.create_object_sync(event, FLAGS, None)
            else:
                event.set_sequence(event.get_sequence() + 1)
                client.modify_object_sync(event, ECal.ObjModType.ALL, FLAGS, None)
        self.deleted = None
        return json.dumps([source, uid, ''])


def send(message):
    print(json.dumps(message), flush=True)


def main():
    calendar = Calendar(send)
    pomodoro = Pomodoro(send)
    loop = GLib.MainLoop()
    buffer = bytearray()

    def receive(fd, condition):
        data = os.read(fd, 8192)
        if not data:
            loop.quit()
            return GLib.SOURCE_REMOVE
        buffer.extend(data)
        while b'\n' in buffer:
            line, _, rest = buffer.partition(b'\n')
            buffer[:] = rest
            request = json.loads(line)
            reply = {'request': request['request']}
            try:
                if request['op'] == 'contexts':
                    reply.update(calendar.contexts(date.fromisoformat(request['day'])))
                elif request['op'] == 'watch':
                    day = date.fromisoformat(request['day'])
                    reply['pomodoros'] = pomodoro.watch(day)
                    calendar.watch(day)
                else:
                    reply['saved'] = calendar.change(request)
            except ValueError as exc:
                reply['error'] = str(exc)
            except (GLib.Error, KeyError):
                reply['error'] = 'Calendar could not save the change.'
            if calendar.day and request['op'] != 'contexts':
                reply.update(calendar.snapshot())
            send(reply)
        return GLib.SOURCE_CONTINUE

    GLib.io_add_watch(0, GLib.PRIORITY_DEFAULT, GLib.IO_IN | GLib.IO_HUP, receive)
    loop.run()


if __name__ == '__main__':
    main()
