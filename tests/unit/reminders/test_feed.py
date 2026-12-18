"""Unit tests for the iCalendar reminder feed (`feed_ics`)."""

from __future__ import annotations

import hashlib
import json
import re
from datetime import UTC, date, datetime, timedelta

from household_vault.reminders.compute import (
    MAX_HORIZON,
    Reminder,
    ReminderSettings,
    load_settings,
    reminders,
)
from household_vault.reminders.feed import escape_text, feed_ics, reminder_uid
from household_vault.reminders.rules import Days, Months
from tests.conftest import add_doc


def _unfold(ics: str) -> list[str]:
    return ics.replace("\r\n ", "").replace("\r\n\t", "").split("\r\n")


def _reminder(
    key: str,
    *,
    doc_id: str = "doc-secret-id",
    title: str = "Renew vehicle insurance policy, Tata AIG",
    due: date = date(2027, 3, 14),
    fire: date = date(2027, 2, 12),
    calendar: bool = True,
    custom: bool = False,
) -> Reminder:
    return Reminder(
        key=key,
        rule="custom" if custom else "policy_renewal",
        document_id=doc_id,
        person_ids=("p1",),
        title=title,
        due=due,
        fire=fire,
        part=None,
        calendar=calendar,
        custom=custom,
    )


def test_calendar_titles_never_carry_numbers(store):
    today = date(2027, 1, 1)
    now = datetime(2027, 1, 1, 9, 0, tzinfo=UTC)
    add_doc(
        store,
        "doc-rule",
        "vehicle_policy",
        {
            "insurer": "Tata AIG",
            "policy_number": "POL98765432",
            "premium_amount": 25000,
            "end_date": "2027-03-14",
        },
        ["x"],
    )
    add_doc(
        store,
        "doc-store-num",
        "extended_warranty",
        {"seller": "Croma 24x7 Store 1234", "period_end": "2027-03-14"},
        ["x"],
    )
    store.ensure_custom_reminder(
        "doc-rule",
        date(2027, 3, 20),
        "Check policy 12345678 Rs 45000 ref 356-938-035",
    )

    found = reminders(store, today, ReminderSettings(load_settings(store).leads, MAX_HORIZON))
    ics = feed_ics(found, today, now)
    lines = _unfold(ics)

    summaries = [line.removeprefix("SUMMARY:") for line in lines if line.startswith("SUMMARY:")]
    descriptions = [
        line.removeprefix("DESCRIPTION:") for line in lines if line.startswith("DESCRIPTION:")
    ]
    assert len(summaries) == 3
    assert descriptions == summaries

    for text in summaries + descriptions:
        assert not re.search(r"\d(?:[\s./-]?\d){3,}", text), text
        for forbidden in ("12345678", "45000", "356-938-035", "98765432", "25000", "1234"):
            assert forbidden not in text

    assert r"Renew vehicle insurance policy\, Tata AIG" in summaries
    assert r"Cover ends for extended warranty\, Croma 24x7 Store" in summaries
    assert "Check policy Rs ref" in summaries


def test_feed_covers_the_coming_year_and_skips_done(store):
    today = date(2026, 11, 20)
    now = datetime(2026, 11, 20, 9, 0, tzinfo=UTC)

    add_doc(
        store, "due-today", "vehicle_policy", {"insurer": "Acko", "end_date": "2026-11-20"}, ["x"]
    )
    add_doc(
        store,
        "due-365",
        "vehicle_policy",
        {"insurer": "Bajaj", "end_date": (today + timedelta(days=365)).isoformat()},
        ["x"],
    )
    # Passport has a 9-month lead, so fire is inside 365 days even when due is 366 days away.
    add_doc(
        store,
        "due-366",
        "passport",
        {"expiry_date": (today + timedelta(days=366)).isoformat()},
        ["x"],
    )
    add_doc(
        store,
        "due-yesterday",
        "vehicle_policy",
        {"insurer": "HDFC", "end_date": (today - timedelta(days=1)).isoformat()},
        ["x"],
    )
    add_doc(
        store, "done-doc", "vehicle_policy", {"insurer": "ICICI", "end_date": "2027-02-01"}, ["x"]
    )
    add_doc(
        store, "snooze-doc", "vehicle_policy", {"insurer": "SBI", "end_date": "2027-02-10"}, ["x"]
    )
    add_doc(
        store,
        "non-cal",
        "card_statement",
        {"bank": "Axis", "payment_due_date": "2026-11-22"},
        ["x"],
    )
    store.set_reminder_state("done-doc:policy_renewal::2027-02-01", "done", None)
    store.set_reminder_state("snooze-doc:policy_renewal::2027-02-10", "snoozed", date(2026, 12, 1))

    found = reminders(store, today, ReminderSettings(load_settings(store).leads, MAX_HORIZON))
    assert any(r.document_id == "due-366" for r in found)

    ics = feed_ics(found, today, now, window_days=MAX_HORIZON)
    lines = _unfold(ics)
    summaries = [line.removeprefix("SUMMARY:") for line in lines if line.startswith("SUMMARY:")]
    assert summaries == [
        r"Renew vehicle insurance policy\, Acko",
        r"Renew vehicle insurance policy\, Bajaj",
    ]
    assert "X-WR-CALNAME:Arca" in lines
    assert "REFRESH-INTERVAL;VALUE=DURATION:PT12H" in lines
    assert "X-PUBLISHED-TTL:PT12H" in lines

    # Empty window still produces a valid empty calendar.
    empty_ics = feed_ics([], today, now)
    empty_lines = _unfold(empty_ics)
    assert empty_lines[0] == "BEGIN:VCALENDAR"
    assert "X-WR-CALNAME:Arca" in empty_lines
    assert "REFRESH-INTERVAL;VALUE=DURATION:PT12H" in empty_lines
    assert "X-PUBLISHED-TTL:PT12H" in empty_lines
    assert "BEGIN:VEVENT" not in empty_lines
    assert empty_lines[-2] == "END:VCALENDAR"


def test_uids_are_stable_across_fetches():
    today = date(2027, 1, 1)
    t1 = datetime(2027, 1, 1, 9, 0, tzinfo=UTC)
    t2 = datetime(2027, 1, 1, 9, 1, tzinfo=UTC)
    key = "doc-private-99:policy_renewal::2027-03-14"
    rem = _reminder(key, doc_id="doc-private-99")

    ics1 = feed_ics([rem], today, t1)
    ics2 = feed_ics([rem], today, t2)
    lines1 = _unfold(ics1)
    lines2 = _unfold(ics2)

    expected_digest = hashlib.sha256(f"reminder:{key}".encode()).hexdigest()[:16]
    expected_uid = f"arca-reminder-{expected_digest}@arca"
    assert reminder_uid(key) == expected_uid

    uids1 = [line for line in lines1 if line.startswith("UID:")]
    uids2 = [line for line in lines2 if line.startswith("UID:")]
    assert uids1 == uids2 == [f"UID:{expected_uid}"]
    assert "DTSTAMP:20270101T090000Z" in lines1
    assert "DTSTAMP:20270101T090100Z" in lines2
    assert key not in ics1
    assert "doc-private-99" not in ics1


def test_ics_lines_are_folded_and_escaped():
    today = date(2027, 1, 1)
    now = datetime(2027, 1, 1, 9, 0, tzinfo=UTC)
    title = "Renew, Alpha; Beta, Gamma; Delta, Epsilon, Zeta; Eta, Theta"
    rem = _reminder("k1", title=title)

    ics = feed_ics([rem], today, now)
    assert "\r\n" in ics
    assert "\n" not in ics.replace("\r\n", "")

    physical = ics.split("\r\n")[:-1]
    assert all(len(line.encode("utf-8")) <= 75 for line in physical)

    # Ensure folding actually happened on the long escaped line.
    long_title = "Renew, " + "₹" * 25 + "; Alpha, Beta; Gamma"
    ics_utf8 = feed_ics([_reminder("k2", title=long_title)], today, now)
    physical_utf8 = ics_utf8.split("\r\n")[:-1]
    assert all(len(line.encode("utf-8")) <= 75 for line in physical_utf8)
    assert any(line.startswith(" ") for line in physical_utf8)

    lines = _unfold(ics)
    (summary_line,) = [line for line in lines if line.startswith("SUMMARY:")]
    (desc_line,) = [line for line in lines if line.startswith("DESCRIPTION:")]
    assert r"\," in summary_line
    assert r"\;" in summary_line
    assert desc_line.removeprefix("DESCRIPTION:") == summary_line.removeprefix("SUMMARY:")


def test_alarms_use_remaining_leads_or_due_day(store):
    today = date(2027, 1, 1)
    now = datetime(2027, 1, 1, 9, 0, tzinfo=UTC)
    default_settings = ReminderSettings()

    def triggers_for(rem: Reminder, settings: ReminderSettings | None) -> list[str]:
        ics = feed_ics([rem], today, now, settings=settings)
        return [line for line in _unfold(ics) if line.startswith("TRIGGER:")]

    due_45 = _reminder("k-45", due=today + timedelta(days=45), fire=today - timedelta(days=15))
    assert triggers_for(due_45, default_settings) == ["TRIGGER:-P29DT15H", "TRIGGER:-P6DT15H"]

    due_90 = _reminder("k-90", due=today + timedelta(days=90), fire=today + timedelta(days=30))
    assert triggers_for(due_90, default_settings) == [
        "TRIGGER:-P59DT15H",
        "TRIGGER:-P29DT15H",
        "TRIGGER:-P6DT15H",
    ]

    due_3 = _reminder("k-3", due=today + timedelta(days=3), fire=today - timedelta(days=4))
    assert triggers_for(due_3, default_settings) == ["TRIGGER:PT9H"]

    custom = _reminder(
        "k-custom", due=today + timedelta(days=45), fire=today + timedelta(days=45), custom=True
    )
    assert triggers_for(custom, default_settings) == ["TRIGGER:PT9H"]

    store.set_setting("reminder_leads", json.dumps({"policy_renewal": ["14d"]}))
    saved = load_settings(store)
    assert triggers_for(due_45, saved) == ["TRIGGER:-P13DT15H"]

    assert triggers_for(due_90, None) == ["TRIGGER:PT9H"]

    # Duplicate leads and 1-day leads produce distinct sorted triggers; out-of-range leads skip.
    dedup = ReminderSettings(leads={"policy_renewal": (Days(1), Days(1), Months(9999))})
    assert triggers_for(due_45, dedup) == ["TRIGGER:-PT15H"]

    # Boundary: lead whose fire day equals today is kept.
    due_30 = _reminder("k-30", due=today + timedelta(days=30), fire=today)
    on_today = ReminderSettings(leads={"policy_renewal": (Days(30),)})
    assert triggers_for(due_30, on_today) == ["TRIGGER:-P29DT15H"]

    # Boundary: 0-day lead fires once at 09:00 on the due day (whether due is future or today).
    zero_lead = ReminderSettings(leads={"policy_renewal": (Days(0), Days(0))})
    assert triggers_for(due_30, zero_lead) == ["TRIGGER:PT9H"]
    due_today = _reminder("k-today", due=today, fire=today)
    assert triggers_for(due_today, zero_lead) == ["TRIGGER:PT9H"]


def test_escape_text_and_feed_drop_disallowed_control_chars():
    assert escape_text("a\x00b\x07c\x1fd\x7fe\nf") == r"abcde\nf"
    today = date(2027, 1, 1)
    now = datetime(2027, 1, 1, 9, 0, tzinfo=UTC)
    rem = _reminder("k-ctrl", title="Renew\x00 policy\x07, Tata AIG")
    lines = _unfold(feed_ics([rem], today, now))
    assert r"SUMMARY:Renew policy\, Tata AIG" in lines
    assert r"DESCRIPTION:Renew policy\, Tata AIG" in lines


def test_no_alarm_when_alarm_false():
    today = date(2027, 1, 1)
    now = datetime(2027, 1, 1, 9, 0, tzinfo=UTC)
    rem = _reminder("k1", due=date(2027, 3, 14), fire=date(2027, 2, 12))

    ics = feed_ics([rem], today, now, alarm=False)
    lines = _unfold(ics)
    assert lines.count("BEGIN:VEVENT") == 1
    assert "BEGIN:VALARM" not in lines
    assert "END:VALARM" not in lines
    assert "ACTION:DISPLAY" not in lines
    assert not any(line.startswith("TRIGGER:") for line in lines)
    assert not any(line.startswith("DESCRIPTION:") for line in lines)


def test_events_are_all_day_and_transparent_without_extra_properties():
    today = date(2027, 3, 1)
    now = datetime(2027, 3, 1, 9, 0, tzinfo=UTC)
    rem = _reminder("k1", doc_id="secret-doc-id", due=date(2027, 3, 31), fire=date(2027, 3, 1))

    ics = feed_ics([rem], today, now)
    lines = _unfold(ics)
    assert "DTSTART;VALUE=DATE:20270331" in lines
    assert "DTEND;VALUE=DATE:20270401" in lines
    assert "TRANSP:TRANSPARENT" in lines

    # VEVENT itself has no DESCRIPTION, LOCATION, URL, ATTENDEE, or document id.
    vevent_only = lines[lines.index("BEGIN:VEVENT") : lines.index("BEGIN:VALARM")]
    for forbidden_prefix in ("DESCRIPTION:", "LOCATION:", "URL:", "ATTENDEE:"):
        assert not any(line.startswith(forbidden_prefix) for line in vevent_only)
    assert "secret-doc-id" not in ics
