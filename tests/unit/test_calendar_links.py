import hashlib
import re
import sqlite3
from datetime import UTC, datetime, timedelta

import pytest

from household_vault.access.links import ALARM_TEST_TTL, CalendarLinks
from household_vault.access.sessions import SessionStore
from household_vault.reminders.feed import (
    ALARM_TEST_ALARM_LEAD,
    ALARM_TEST_EVENT_LENGTH,
    ALARM_TEST_RING_AFTER,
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
    sessions = SessionStore(store, clock)
    links = CalendarLinks(store, clock)
    _, sess = sessions.create("a@x", ANDROID)

    raw, made = links.make(sess.device_id, "a@x", "feed", "Android phone")
    raw_other, made_other = links.make(sess.device_id, "a@x", "alarm-test", "Android phone")
    assert raw != raw_other
    assert made.device_id == sess.device_id
    assert made.device_name == "Android phone"
    assert made.rings_at is None
    assert made_other.kind == "alarm-test"
    assert made_other.rings_at == made_other.created_at + ALARM_TEST_RING_AFTER

    rows = store.conn.execute("select * from calendar_links").fetchall()
    assert len(rows) == 2
    expected_hash = hashlib.sha256(raw.encode()).hexdigest()
    assert made.token_hash == expected_hash
    assert any(r["token_hash"] == expected_hash for r in rows)
    for row in rows:
        assert raw not in tuple(row)
        assert raw_other not in tuple(row)

    # Bound to the login it was made under (and None for Mac-made links).
    found = links.find(raw, "a@x")
    assert found is not None
    assert found.device_id == sess.device_id
    assert found.device_name == "Android phone"
    assert found.kind == "feed"
    assert found.expires_at is None
    assert links.find(raw, "b@x") is None
    assert links.find(raw, None) is None
    assert links.find("unknown-token", "a@x") is None

    mac_raw, _ = links.make("mac", None, "feed", "This Mac")
    assert links.find(mac_raw, None) is not None
    assert links.find(mac_raw, "a@x") is None


def test_alarm_test_expires_after_two_hours_and_cancel_revokes(store, clock):
    sessions = SessionStore(store, clock)
    links = CalendarLinks(store, clock)
    _, sess = sessions.create("a@x", ANDROID)
    assert ALARM_TEST_TTL.total_seconds() == 7200

    feed_raw, _ = links.make(sess.device_id, "a@x", "feed", "Android phone")
    alarm_raw, _ = links.make(sess.device_id, "a@x", "alarm-test", "Android phone")

    found_alarm = links.find(alarm_raw, "a@x")
    assert found_alarm is not None
    assert found_alarm.expires_at == clock() + timedelta(hours=2)
    assert len(links.of_device(sess.device_id)) == 2

    clock.advance(7199)
    assert links.find(alarm_raw, "a@x") is not None
    clock.advance(1)
    assert links.find(alarm_raw, "a@x") is None
    # Feed links do not expire at 2 hours; expired alarm-test links drop out of of_device.
    assert links.find(feed_raw, "a@x") is not None
    remaining = links.of_device(sess.device_id)
    assert len(remaining) == 1 and remaining[0].kind == "feed"

    links.cancel(remaining[0].token_hash)
    assert links.find(feed_raw, "a@x") is None
    assert links.of_device(sess.device_id) == []


def test_make_without_a_live_session_raises_and_creates_no_row(store, clock):
    sessions = SessionStore(store, clock)
    links = CalendarLinks(store, clock)

    with pytest.raises(LookupError):
        links.make("missing-device", "a@x", "feed", "Phone")

    _, sess = sessions.create("a@x", ANDROID)
    sessions.end_device(sess.device_id)
    with pytest.raises(LookupError):
        links.make(sess.device_id, "a@x", "feed", "Android phone")
    assert store.conn.execute("select count(*) from calendar_links").fetchone()[0] == 0


def test_signing_a_device_out_cancels_its_links(store, clock):
    sessions = SessionStore(store, clock)
    links = CalendarLinks(store, clock)

    _, sess_a = sessions.create("a@x", ANDROID)
    raw_b, sess_b = sessions.create("a@x", IPHONE)

    link_a1, _ = links.make(sess_a.device_id, "a@x", "feed", "Android phone")
    link_a2, _ = links.make(sess_a.device_id, "a@x", "alarm-test", "Android phone")
    link_b, _ = links.make(sess_b.device_id, "a@x", "feed", "iPhone")

    sessions.end_device(sess_a.device_id)
    assert links.find(link_a1, "a@x") is None
    assert links.find(link_a2, "a@x") is None
    assert links.of_device(sess_a.device_id) == []
    assert links.find(link_b, "a@x") is not None

    # Signing out via SessionStore.end also cancels the device's links when its last session ends.
    sessions.end(raw_b)
    assert links.find(link_b, "a@x") is None


def test_end_all_cancels_every_link(store, clock):
    sessions = SessionStore(store, clock)
    links = CalendarLinks(store, clock)
    _, sess_a = sessions.create("a@x", ANDROID)
    _, sess_b = sessions.create("b@x", IPHONE)

    tok_a, _ = links.make(sess_a.device_id, "a@x", "feed", "Android phone")
    tok_b, _ = links.make(sess_b.device_id, "b@x", "feed", "iPhone")
    tok_mac, _ = links.make("mac", None, "feed", "This Mac")

    sessions.end_all()
    assert links.find(tok_a, "a@x") is None
    assert links.find(tok_b, "b@x") is None
    assert links.find(tok_mac, None) is None
    assert links.earlier() == []


def test_links_outlive_session_expiry_and_appear_in_earlier(store, clock):
    sessions = SessionStore(store, clock)
    links = CalendarLinks(store, clock)
    _, sess = sessions.create("a@x", ANDROID)
    sessions.rename(sess.device_id, "Rohan phone")
    tok, made = links.make(sess.device_id, "a@x", "feed", "Rohan phone")
    links.make("mac", None, "feed", "This Mac")

    assert links.earlier() == []

    clock.advance(31 * 86400)
    assert sessions.devices() == []
    assert links.find(tok, "a@x") is not None
    earlier = links.earlier()
    assert [e.token_hash for e in earlier] == [made.token_hash]
    assert earlier[0].device_name == "Rohan phone"

    # Signing in again purges the old device row; the link stays live and listed under earlier.
    _, sess_new = sessions.create("a@x", ANDROID)
    assert sess_new.device_id != sess.device_id
    assert links.find(tok, "a@x") is not None
    assert links.of_device(sess_new.device_id) == []
    assert [e.token_hash for e in links.earlier()] == [made.token_hash]

    assert links.cancel(made.token_hash) is True
    assert links.find(tok, "a@x") is None
    assert links.earlier() == []


def test_rename_updates_active_links_only_and_missing_device_leaves_earlier_unchanged(store, clock):
    sessions = SessionStore(store, clock)
    links = CalendarLinks(store, clock)
    _, sess = sessions.create("a@x", ANDROID)
    raw_active, active = links.make(sess.device_id, "a@x", "feed", "Android phone")
    _, revoked = links.make(sess.device_id, "a@x", "feed", "Android phone")
    links.cancel(revoked.token_hash)

    sessions.rename(sess.device_id, "Rohan phone")
    assert [lnk.device_name for lnk in links.of_device(sess.device_id)] == ["Rohan phone"]
    revoked_row = store.conn.execute(
        "select device_name from calendar_links where token_hash = ?", (revoked.token_hash,)
    ).fetchone()
    assert revoked_row["device_name"] == "Android phone"

    clock.advance(31 * 86400)
    sessions.create("a@x", ANDROID)
    with pytest.raises(KeyError):
        sessions.rename(sess.device_id, "Stale phone")
    assert [lnk.device_name for lnk in links.earlier()] == ["Rohan phone"]
    found = links.find(raw_active, "a@x")
    assert found is not None
    assert found.token_hash == active.token_hash
    assert found.device_name == "Rohan phone"


def test_invalid_kind_is_refused(store, clock):
    sessions = SessionStore(store, clock)
    links = CalendarLinks(store, clock)
    _, sess = sessions.create("a@x", ANDROID)
    with pytest.raises((ValueError, sqlite3.Error)):
        links.make(sess.device_id, "a@x", "other", "Android phone")  # type: ignore[arg-type]


def test_alarm_test_has_one_event_with_a_valarm():
    made_at = datetime(2026, 12, 16, 10, 0, tzinfo=UTC)
    token_hash = "b" * 64
    ics = alarm_test_ics(made_at, token_hash=token_hash)
    assert "\r\n" in ics
    assert "\n" not in ics.replace("\r\n", "")
    assert ALARM_TEST_RING_AFTER.total_seconds() == 900
    assert ALARM_TEST_ALARM_LEAD.total_seconds() == 900
    assert ALARM_TEST_EVENT_LENGTH.total_seconds() == 900
    with pytest.raises(TypeError):
        alarm_test_ics(made_at, token_hash=token_hash, uid="legacy")  # type: ignore[call-arg]

    lines = _unfold(ics)
    assert lines[0] == "BEGIN:VCALENDAR"
    assert lines[-2] == "END:VCALENDAR"
    assert lines[-1] == ""
    assert "VERSION:2.0" in lines
    assert "CALSCALE:GREGORIAN" in lines
    assert "X-WR-CALNAME:Arca alarm test" in lines
    assert any(line.startswith("PRODID:") for line in lines)

    assert lines.count("BEGIN:VEVENT") == 1
    assert lines.count("END:VEVENT") == 1
    assert "SUMMARY:Arca alarm test" in lines
    dtstamp_lines = [line for line in lines if line.startswith("DTSTAMP:")]
    assert len(dtstamp_lines) == 1
    assert re.fullmatch(r"DTSTAMP:\d{8}T\d{6}Z", dtstamp_lines[0])
    assert "DTSTART:20261216T103000Z" in lines
    assert "DTEND:20261216T104500Z" in lines

    expected_digest = hashlib.sha256(f"uid:{token_hash}".encode()).hexdigest()[:16]
    uid_lines = [line for line in lines if line.startswith("UID:")]
    assert uid_lines == [f"UID:arca-alarm-test-{expected_digest}@arca"]
    assert token_hash not in ics

    assert lines.count("BEGIN:VALARM") == 1
    assert "ACTION:DISPLAY" in lines
    assert "TRIGGER:-PT15M" in lines
    assert "DESCRIPTION:Arca alarm test" in lines
    assert lines.count("END:VALARM") == 1


def test_empty_feed_and_rfc5545_folding_and_escaping():
    feed = empty_feed_ics()
    assert "\n" not in feed.replace("\r\n", "")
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
