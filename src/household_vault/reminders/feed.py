"""iCalendar (RFC 5545) feed and alarm-test rendering."""

from __future__ import annotations

import hashlib
import re
from collections.abc import Sequence
from datetime import UTC, date, datetime, timedelta

from household_vault.reminders.calendar import calendar_title
from household_vault.reminders.compute import Reminder, ReminderSettings
from household_vault.reminders.rules import RULES_BY_NAME, fire_date

PRODID = "-//Arca//Household Vault//EN"
ALARM_TEST_EVENT_LEAD = timedelta(minutes=30)
ALARM_TEST_EVENT_LENGTH = timedelta(minutes=15)
ALARM_TEST_ALARM_LEAD = timedelta(minutes=15)
ALARM_TEST_RING_AFTER = ALARM_TEST_EVENT_LEAD - ALARM_TEST_ALARM_LEAD
_MAX_OCTETS = 75
_CONTROL_CHARS = re.compile(r"[\x00-\x09\x0b\x0c\x0e-\x1f\x7f]")


def escape_text(value: str) -> str:
    """Escape TEXT property values per RFC 5545 section 3.3.11 and drop disallowed controls."""
    cleaned = _CONTROL_CHARS.sub("", value)
    return (
        cleaned.replace("\\", "\\\\")
        .replace("\r\n", "\\n")
        .replace("\r", "\\n")
        .replace("\n", "\\n")
        .replace(";", "\\;")
        .replace(",", "\\,")
    )


def fold_line(line: str) -> str:
    """Fold an iCalendar content line to at most 75 UTF-8 octets per physical line."""
    if len(line.encode("utf-8")) <= _MAX_OCTETS:
        return line
    parts: list[str] = []
    buf = bytearray()
    for ch in line:
        encoded = ch.encode("utf-8")
        if len(buf) + len(encoded) > _MAX_OCTETS:
            parts.append(buf.decode("utf-8"))
            buf = bytearray(b" ")
        buf.extend(encoded)
    if buf:
        parts.append(buf.decode("utf-8"))
    return "\r\n".join(parts)


def _render_calendar(lines: Sequence[str]) -> str:
    return "\r\n".join(fold_line(line) for line in lines) + "\r\n"


def _utc_stamp(dt: datetime) -> str:
    return dt.astimezone(UTC).strftime("%Y%m%dT%H%M%SZ")


def alarm_test_uid(token_hash: str) -> str:
    """Derive a stable VEVENT UID from `token_hash` without putting the DB key in the feed."""
    digest = hashlib.sha256(f"uid:{token_hash}".encode()).hexdigest()[:16]
    return f"arca-alarm-test-{digest}@arca"


def reminder_uid(key: str) -> str:
    """Derive a stable VEVENT UID from `key` without putting the document id in the feed."""
    digest = hashlib.sha256(f"reminder:{key}".encode()).hexdigest()[:16]
    return f"arca-reminder-{digest}@arca"


def _alarm_days(reminder: Reminder, today: date, settings: ReminderSettings | None) -> list[date]:
    """Sorted distinct alarm days in `today..due`, else `[due]`."""
    days: set[date] = set()
    if settings is not None and not reminder.custom and reminder.rule in RULES_BY_NAME:
        for lead in settings.leads_for(reminder.rule):
            try:
                day = fire_date(reminder.due, lead)
            except (ValueError, OverflowError):
                continue
            if today <= day <= reminder.due:
                days.add(day)
    return sorted(days) if days else [reminder.due]


def _alarm_trigger(due: date, alarm_day: date) -> str:
    """Duration relative to due midnight: 09:00 local on `alarm_day` (`alarm_day <= due`)."""
    assert alarm_day <= due
    delta_days = (due - alarm_day).days
    if delta_days == 0:
        return "PT9H"
    days = delta_days - 1
    return f"-P{days}DT15H" if days > 0 else "-PT15H"


def feed_ics(
    reminders: Sequence[Reminder],
    today: date,
    now: datetime,
    *,
    window_days: int = 365,
    alarm: bool = True,
    settings: ReminderSettings | None = None,
) -> str:
    """Render an iCalendar feed of non-overdue calendar reminders within `window_days`.

    With `alarm=True` and `settings=None`, every event gets one alarm at 09:00 on the due day.
    With `settings`, each event gets an alarm at 09:00 on every distinct lead day from `today`
    through `due`, or on the due day when none remains.
    """
    stamp = _utc_stamp(now)
    end_day = today + timedelta(days=window_days)
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        f"PRODID:{PRODID}",
        "CALSCALE:GREGORIAN",
        "X-WR-CALNAME:Arca",
        "REFRESH-INTERVAL;VALUE=DURATION:PT12H",
        "X-PUBLISHED-TTL:PT12H",
    ]
    for reminder in reminders:
        if not reminder.calendar or not (today <= reminder.due <= end_day):
            continue
        summary = escape_text(calendar_title(reminder.title))
        next_day = reminder.due + timedelta(days=1)
        lines.extend(
            [
                "BEGIN:VEVENT",
                f"UID:{reminder_uid(reminder.key)}",
                f"DTSTAMP:{stamp}",
                f"DTSTART;VALUE=DATE:{reminder.due:%Y%m%d}",
                f"DTEND;VALUE=DATE:{next_day:%Y%m%d}",
                f"SUMMARY:{summary}",
                "TRANSP:TRANSPARENT",
            ]
        )
        if alarm:
            for alarm_day in _alarm_days(reminder, today, settings):
                lines.extend(
                    [
                        "BEGIN:VALARM",
                        "ACTION:DISPLAY",
                        f"TRIGGER:{_alarm_trigger(reminder.due, alarm_day)}",
                        f"DESCRIPTION:{summary}",
                        "END:VALARM",
                    ]
                )
        lines.append("END:VEVENT")
    lines.append("END:VCALENDAR")
    return _render_calendar(lines)


def empty_feed_ics() -> str:
    """A valid empty calendar feed so a phone can subscribe before events are added."""
    return _render_calendar(
        [
            "BEGIN:VCALENDAR",
            "VERSION:2.0",
            f"PRODID:{PRODID}",
            "CALSCALE:GREGORIAN",
            "X-WR-CALNAME:Arca",
            "END:VCALENDAR",
        ]
    )


def alarm_test_ics(now: datetime, *, token_hash: str) -> str:
    """A calendar with one alarm-test event and a VALARM, using `token_hash` for a stable UID."""
    made_utc = now.astimezone(UTC)
    start = made_utc + ALARM_TEST_EVENT_LEAD
    end = start + ALARM_TEST_EVENT_LENGTH
    event_uid = alarm_test_uid(token_hash)
    alarm_minutes = int(ALARM_TEST_ALARM_LEAD.total_seconds() // 60)
    summary = escape_text("Arca alarm test")
    return _render_calendar(
        [
            "BEGIN:VCALENDAR",
            "VERSION:2.0",
            f"PRODID:{PRODID}",
            "CALSCALE:GREGORIAN",
            "X-WR-CALNAME:Arca alarm test",
            "BEGIN:VEVENT",
            f"UID:{event_uid}",
            f"DTSTAMP:{_utc_stamp(made_utc)}",
            f"DTSTART:{_utc_stamp(start)}",
            f"DTEND:{_utc_stamp(end)}",
            f"SUMMARY:{summary}",
            "BEGIN:VALARM",
            "ACTION:DISPLAY",
            f"TRIGGER:-PT{alarm_minutes}M",
            f"DESCRIPTION:{summary}",
            "END:VALARM",
            "END:VEVENT",
            "END:VCALENDAR",
        ]
    )
