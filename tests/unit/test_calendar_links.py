import hashlib
import sqlite3
from datetime import UTC, datetime, timedelta

import pytest

from household_vault.access.links import ALARM_TEST_TTL, CalendarLinks
from household_vault.access.sessions import SessionStore
from household_vault.reminders.feed import (
    alarm_test_ics,
    empty_feed_ics,
    escape_text,
    fold_line,
)

ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel) Chrome/130 Mobile Safari/537.36"
IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/605"


def _unfold(ics: str) -> list[str]:
    return ics.replace("\r\n ", "").replace("\r\n\t", "").split("\r\n")


def test_tokens_are_stored_hashed_and_bound_to_the_login(store, clock):
    links = CalendarLinks(store, clock)
    raw = links.make("d1", "a@x", "feed")
    raw_other = links.make("d1", "a@x", "alarm-test")
    assert raw != raw_other

    rows = store.conn.execute("select * from calendar_links").fetchall()
    assert len(rows) == 2
    expected_hash = hashlib.sha256(raw.encode()).hexdigest()
    assert any(r["token_hash"] == expected_hash for r in rows)
    for row in rows:
        assert raw not in tuple(row)
        assert raw_other not in tuple(row)

    # Bound to the login it was made under (and None for Mac-made links).
    found = links.find(raw, "a@x")
    assert found is not None
    assert found.device_id == "d1"
    assert found.kind == "feed"
    assert found.expires_at is None
    assert links.find(raw, "b@x") is None
    assert links.find(raw, None) is None
    assert links.find("unknown-token", "a@x") is None

    mac_raw = links.make("mac", None, "feed")
    assert links.find(mac_raw, None) is not None
    assert links.find(mac_raw, "a@x") is None


def test_alarm_test_expires_after_two_hours_and_cancel_revokes(store, clock):
    links = CalendarLinks(store, clock)
    assert ALARM_TEST_TTL.total_seconds() == 7200

    feed_raw = links.make("d1", "a@x", "feed")
    alarm_raw = links.make("d1", "a@x", "alarm-test")

    found_alarm = links.find(alarm_raw, "a@x")
    assert found_alarm is not None
    assert found_alarm.expires_at == clock() + timedelta(hours=2)
    assert len(links.of_device("d1")) == 2

    clock.advance(7199)
    assert links.find(alarm_raw, "a@x") is not None
    clock.advance(1)
    assert links.find(alarm_raw, "a@x") is None
    # Feed links do not expire at 2 hours; expired alarm-test links drop out of of_device.
    assert links.find(feed_raw, "a@x") is not None
    remaining = links.of_device("d1")
    assert len(remaining) == 1 and remaining[0].kind == "feed"

    links.cancel(remaining[0].token_hash)
    assert links.find(feed_raw, "a@x") is None
    assert links.of_device("d1") == []


def test_signing_a_device_out_cancels_its_links(store, clock):
    sessions = SessionStore(store, clock)
    links = CalendarLinks(store, clock)

    raw_a, sess_a = sessions.create("a@x", ANDROID)
    raw_b, sess_b = sessions.create("a@x", IPHONE)

    link_a = links.make(sess_a.device_id, "a@x", "feed")
    link_b = links.make(sess_b.device_id, "a@x", "feed")

    sessions.end_device(sess_a.device_id)
    assert links.find(link_a, "a@x") is None
    assert links.of_device(sess_a.device_id) == []
    assert links.find(link_b, "a@x") is not None

    # Signing out via SessionStore.end also cancels the device's links when its last session ends.
    sessions.end(raw_b)
    assert links.find(link_b, "a@x") is None
    assert links.find(raw_a, "a@x") is None


def test_invalid_kind_is_refused(store, clock):
    links = CalendarLinks(store, clock)
    with pytest.raises((ValueError, sqlite3.Error)):
        links.make("d1", "a@x", "other")  # type: ignore[arg-type]


def test_alarm_test_has_one_event_with_a_valarm():
    made_at = datetime(2026, 12, 16, 10, 0, tzinfo=UTC)
    ics = alarm_test_ics(made_at, uid="abc123")
    assert "\r\n" in ics
    lines = _unfold(ics)
    assert lines[0] == "BEGIN:VCALENDAR"
    assert lines[-2] == "END:VCALENDAR"
    assert lines[-1] == ""
    assert "VERSION:2.0" in lines
    assert "CALSCALE:GREGORIAN" in lines
    assert "X-WR-CALNAME:Arca" in lines
    assert any(line.startswith("PRODID:") for line in lines)

    assert lines.count("BEGIN:VEVENT") == 1
    assert lines.count("END:VEVENT") == 1
    assert "SUMMARY:Arca alarm test" in lines
    assert "DTSTART:20261216T103000Z" in lines
    assert "DTEND:20261216T104500Z" in lines
    uid_lines = [line for line in lines if line.startswith("UID:")]
    assert len(uid_lines) == 1
    second_uids = [
        line for line in _unfold(alarm_test_ics(made_at, uid="abc123")) if line.startswith("UID:")
    ]
    assert uid_lines == second_uids

    assert lines.count("BEGIN:VALARM") == 1
    assert "ACTION:DISPLAY" in lines
    assert "TRIGGER:-PT15M" in lines
    assert "DESCRIPTION:Arca alarm test" in lines
    assert lines.count("END:VALARM") == 1


def test_empty_feed_and_rfc5545_folding_and_escaping():
    feed = empty_feed_ics()
    lines = _unfold(feed)
    assert "BEGIN:VCALENDAR" in lines
    assert "VERSION:2.0" in lines
    assert "CALSCALE:GREGORIAN" in lines
    assert "X-WR-CALNAME:Arca" in lines
    assert "END:VCALENDAR" in lines
    assert "BEGIN:VEVENT" not in lines

    escaped = escape_text("a\\b;c,d\ne\r\nf")
    assert escaped == r"a\\b\;c\,d\ne\nf"

    # Folding at 75 octets must not split multi-byte UTF-8 characters.
    long_line = "SUMMARY:" + "₹" * 30 + " end"
    folded = fold_line(long_line)
    physical = folded.split("\r\n")
    assert len(physical) > 1
    assert all(len(part.encode("utf-8")) <= 75 for part in physical)
    assert all(part.startswith(" ") for part in physical[1:])
    assert physical[0] + "".join(part[1:] for part in physical[1:]) == long_line
