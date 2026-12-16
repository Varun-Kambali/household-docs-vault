"""iCalendar (RFC 5545) feed and alarm-test rendering."""

from __future__ import annotations

import hashlib
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta

PRODID = "-//Arca//Household Vault//EN"
ALARM_TEST_EVENT_LEAD = timedelta(minutes=30)
ALARM_TEST_ALARM_LEAD = timedelta(minutes=15)
ALARM_TEST_RING_AFTER = ALARM_TEST_EVENT_LEAD - ALARM_TEST_ALARM_LEAD
_MAX_OCTETS = 75


def escape_text(value: str) -> str:
    """Escape TEXT property values per RFC 5545 section 3.3.11."""
    return (
        value.replace("\\", "\\\\")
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


def alarm_test_ics(now: datetime, *, token_hash: str | None = None, uid: str | None = None) -> str:
    """A calendar with one alarm-test event 30 minutes after `now` and a 15-minute VALARM."""
    made_utc = now.astimezone(UTC)
    start = made_utc + ALARM_TEST_EVENT_LEAD
    end = start + timedelta(minutes=15)
    if token_hash is not None:
        event_uid = alarm_test_uid(token_hash)
    else:
        stamp = uid if uid else _utc_stamp(made_utc)
        event_uid = f"arca-alarm-test-{stamp}@arca"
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
            "TRIGGER:-PT15M",
            f"DESCRIPTION:{summary}",
            "END:VALARM",
            "END:VEVENT",
            "END:VCALENDAR",
        ]
    )
