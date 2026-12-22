"""What leaves the Mac for the Google calendar: which events, and what their words may say."""

from datetime import date, timedelta

import pytest

from household_vault.db import Store
from household_vault.doctypes import AREA, Area, DocType
from household_vault.gcal.events import MAX_EVENTS, GcalEvent, build_events
from household_vault.reminders.calendar import title_of
from household_vault.reminders.compute import ReminderSettings, reminders
from household_vault.reminders.rules import RULES, Days
from household_vault.schemas import SCHEMAS
from household_vault.search.vocab import DATE_ROLES
from tests.conftest import HOUSEHOLD, add_doc

TODAY = date(2027, 1, 1)
DUE = date(2027, 3, 14)
HOST = "mac.example.ts.net"


def events_of(store: Store, *, today: date = TODAY, host: str | None = HOST) -> list[GcalEvent]:
    return build_events(store, HOUSEHOLD, today, ReminderSettings(), link_host=host)


def add_policy(store: Store, doc_id: str = "d1", due: date = DUE, **fields: object) -> None:
    add_doc(
        store,
        doc_id,
        "vehicle_policy",
        {"insurer": "Tata AIG", "end_date": due.isoformat(), **fields},
        ["x"],
    )


def test_each_lead_day_is_an_event_with_its_own_days_left(store):
    add_policy(store)
    events = events_of(store)
    assert [e.day for e in events] == [DUE - timedelta(days=n) for n in (60, 30, 7)]
    assert [e.title for e in events] == [
        f"Renew vehicle insurance policy, Tata AIG, {n} days left" for n in (60, 30, 7)
    ]
    assert len({e.id for e in events}) == 3
    for event in events:
        assert event.id.startswith("arca") and len(event.id) == 36
        assert set(event.id[4:]) <= set("0123456789abcdef")


def test_the_details_say_whose_what_where_and_what_to_do(store):
    add_policy(store)
    store.set_notes("d1", "Blue folder,\n top shelf", "ravi@example.com")
    assert events_of(store)[1].details.split("\n") == [
        f"Whose: {HOUSEHOLD.by_id('p1').name}",
        "Paper: vehicle insurance policy",
        "From: Tata AIG",
        "Due: 14 Mar 2027, 30 days left",
        "To do: Renew the policy by this date.",
        "Kept: Blue folder, top shelf",
        f"Open in Arca: https://{HOST}/doc/d1",
    ]


def test_no_host_leaves_the_link_out(store):
    add_policy(store)
    for host in (None, ""):
        for event in events_of(store, host=host):
            assert "http" not in event.details and "Arca" not in event.details


def test_a_lead_already_past_is_left_out_and_the_due_day_stands_in_when_none_remain(store):
    add_policy(store)
    assert [e.day for e in events_of(store, today=date(2027, 2, 20))] == [date(2027, 3, 7)]
    last = events_of(store, today=date(2027, 3, 10))
    assert [e.day for e in last] == [DUE]
    assert last[0].title == "Renew vehicle insurance policy, Tata AIG, due today"
    assert events_of(store, today=DUE + timedelta(days=1)) == []


def test_one_day_left_is_singular(store):
    add_doc(store, "s", "card_statement", {"bank": "HDFC", "payment_due_date": "2027-03-14"}, ["x"])
    assert [e.title for e in events_of(store)] == [
        "Pay card statement, HDFC, 5 days left",
        "Pay card statement, HDFC, 1 day left",
    ]


def test_ids_stay_the_same_until_the_date_changes(store):
    add_policy(store)
    first = {e.id for e in events_of(store)}
    assert {e.id for e in events_of(store, today=TODAY + timedelta(days=1))} == first
    add_policy(store, "d2", DUE + timedelta(days=1))
    assert first < {e.id for e in events_of(store)}


def test_a_check_up_says_nothing_about_the_paper(store):
    role = DATE_ROLES[DocType.prescription]["due"]
    add_doc(store, "h", "prescription", {"hospital": "Apollo", role: "2027-03-14"}, ["x"])
    store.set_notes("h", "Cardiology file", "")
    events = events_of(store)
    assert [e.day for e in events] == [date(2027, 3, 11), date(2027, 3, 13)]
    for event in events:
        assert event.title == "Health check-up due"
        assert event.details == f"Due: 14 Mar 2027\nOpen in Arca: https://{HOST}/doc/h"


def test_a_remind_me_on_a_health_paper_is_just_as_quiet(store):
    add_doc(store, "h", "scan_report", {"hospital": "Apollo"}, ["x"])
    store.set_notes("h", "Cardiology file", "")
    store.add_custom_reminder("h", DUE, "Check scan report, Apollo")
    (event,) = events_of(store)
    assert event.title == "Health reminder"
    assert event.details == f"Due: 14 Mar 2027\nOpen in Arca: https://{HOST}/doc/h"


def test_every_rule_has_a_what_to_do_line(store):
    from household_vault.gcal.events import TO_DO

    assert set(TO_DO) == {r.name for r in RULES if r.name != "next_checkup"} | {"custom"}


POISON = "ABCDE1234F 2345 6789 0123 4111-1111-1111-1111 KA01AB1234 Rs 1,25,000 12/04/1988"
NEVER = ("ABCDE1234F", "1234", "6789", "4111", "1111", "AB1234", "1,25,000", "125000", "1988")


@pytest.mark.parametrize("kind", [t for t in DocType if t in SCHEMAS], ids=lambda t: t.value)
def test_no_field_of_any_type_leaks_a_number(store, kind):
    fields: dict[str, object] = {name: POISON for name in SCHEMAS[kind].model_fields}
    for name in DATE_ROLES[kind].values():
        fields[name] = DUE.isoformat()
    if kind is DocType.warranty_card:
        fields |= {
            "purchase_date": "2025-03-14",
            "warranty_parts": [{"part": POISON, "years": 2}],
        }
    if kind is DocType.card_front:
        fields["expiry"] = "03/27"
    add_doc(store, "d", kind.value, fields, ["x"])
    title = title_of(RULES[0], store.document("d"), POISON)
    store.add_custom_reminder("d", DUE, title)
    store.set_notes("d", f"Shelf 2 {POISON.split(' Rs')[0]}", POISON)
    events = events_of(store)
    assert events
    if any(kind in r.types for r in RULES):
        assert len(events) > 1, "the rule's own reminder is covered too"
    for event in events:
        text = f"{event.title}\n{event.details.replace('Due: 14 Mar 2027', '')}"
        kept = next((line for line in text.split("\n") if line.startswith("Kept: ")), "")
        # The typed note keeps the last four of a number, as the summary page and its PDF do.
        for never in NEVER:
            assert never not in text.replace(kept, "") if kept else never not in text, text
        for whole in ("ABCDE1234F", "2345 6789 0123", "4111-1111-1111-1111"):
            assert whole not in kept
        if AREA.get(kind) is Area.medical:
            assert not kept


def test_a_card_number_typed_into_a_note_keeps_only_its_last_four(store):
    add_policy(store, policy_number="POL98765432")
    store.set_notes("d1", "Shelf 2, with card 4111 1111 1111 1111 and POL98765432", "")
    for event in events_of(store):
        assert "4111" not in event.details and "POL98765432" not in event.details
        assert "Kept: Shelf 2, with card" in event.details


def test_text_in_kannada_and_devanagari_arrives_whole(store):
    add_policy(store, insurer="ನ್ಯಾಷನಲ್ ವಿಮೆ")
    store.set_notes("d1", "अलमारी की दूसरी दराज", "")
    event = events_of(store)[0]
    assert "ನ್ಯಾಷನಲ್ ವಿಮೆ" in event.title and "From: ನ್ಯಾಷನಲ್ ವಿಮೆ" in event.details
    assert "Kept: अलमारी की दूसरी दराज" in event.details


def test_a_long_title_still_ends_with_the_days_left(store):
    add_policy(store, insurer="The Very Long Named Insurance Company Of India")
    for event in events_of(store):
        assert len(event.title) <= 75
        assert event.title.endswith(" days left")


def test_nothing_is_longer_than_the_script_accepts(store):
    # The script counts UTF-16 units, so a character outside the basic plane counts twice.
    add_policy(store, insurer="\U0001f3e0" * 80)
    store.set_notes("d1", "\U0001f3e0" * 500, "")
    for event in events_of(store):
        assert 0 < len(event.title.encode("utf-16-le")) // 2 <= 100
        assert len(event.details.encode("utf-16-le")) // 2 <= 1500
        assert event.details.endswith(f"Open in Arca: https://{HOST}/doc/d1")


def test_two_parts_with_the_same_name_and_end_make_one_event(store):
    part = {"part": "compressor", "years": 2}
    add_doc(
        store,
        "w",
        "warranty_card",
        {"seller": "LG", "purchase_date": "2025-03-14", "warranty_parts": [part, dict(part)]},
        ["x"],
    )
    events = events_of(store)
    assert len(events) == len({e.id for e in events}) == 1


def test_the_soonest_events_win_when_there_are_too_many(store):
    for n in range(MAX_EVENTS // 3 + 2):
        add_policy(store, f"d{n:03}", DUE + timedelta(days=n % 200))
    events = events_of(store)
    assert len(events) == MAX_EVENTS
    assert [e.day for e in events] == sorted(e.day for e in events)
    found = reminders(store, TODAY, ReminderSettings(horizon_days=365))
    assert len(found) * 3 > MAX_EVENTS


def test_a_reminder_marked_done_or_snoozed_has_no_events(store):
    add_policy(store)
    (found,) = reminders(store, TODAY, ReminderSettings(horizon_days=365))
    store.set_reminder_state(found.key, "snoozed", TODAY + timedelta(days=3))
    assert events_of(store) == []
    assert len(events_of(store, today=TODAY + timedelta(days=3))) == 3
    store.set_reminder_state(found.key, "done", None)
    assert events_of(store) == []


def test_leads_from_the_settings_are_used(store):
    add_policy(store)
    settings = ReminderSettings({"policy_renewal": (Days(10),)})
    (event,) = build_events(store, HOUSEHOLD, TODAY, settings, link_host=None)
    assert event.day == date(2027, 3, 4)
