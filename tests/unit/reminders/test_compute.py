import json
from datetime import date

from household_vault.doctypes import DocType
from household_vault.reminders.compute import ReminderSettings, load_settings, reminders
from household_vault.reminders.rules import RULES, Days, Months
from tests.conftest import add_doc


def fires(found, rule=None):
    return [(r.fire, r.due) for r in found if rule is None or r.rule == rule]


def test_a_policy_ending_on_14_mar_2027_fires_60_30_and_7_days_before(store):
    add_doc(store, "d1", "health_policy", {"insurer": "Star", "end_date": "2027-03-14"}, ["x"])
    pol = lambda today: [  # noqa: E731
        r for r in reminders(store, today, ReminderSettings()) if r.rule == "policy_renewal"
    ]
    assert [r.fire for r in pol(date(2026, 12, 1))] == [date(2027, 1, 13)]
    assert [r.fire for r in pol(date(2027, 1, 20))] == [date(2027, 1, 13)]
    assert [r.fire for r in pol(date(2027, 2, 20))] == [date(2027, 2, 12)]
    assert [r.fire for r in pol(date(2027, 3, 9))] == [date(2027, 3, 7)]
    first = pol(date(2027, 3, 9))[0]
    assert first.due == date(2027, 3, 14)
    assert first.key == "d1:policy_renewal::2027-03-14"
    assert first.person_ids == ("p1",) and first.calendar and not first.custom
    assert first.part is None and first.document_id == "d1"
    assert first.title == "Renew health insurance policy, Star"


def test_month_leads_clamp_to_the_month_end(store):
    add_doc(store, "a", "passport", {"expiry_date": "2027-05-31"}, ["x"])
    add_doc(store, "b", "passport", {"expiry_date": "2027-11-30"}, ["x"], owner="p2")
    found = reminders(store, date(2026, 8, 1), ReminderSettings())
    assert [(r.document_id, r.fire) for r in found] == [("a", date(2026, 8, 31))]
    assert found[0].key == "a:passport_expiry::2027-05-31"
    later = reminders(store, date(2027, 2, 1), ReminderSettings())
    assert (date(2027, 2, 28), date(2027, 11, 30)) in fires(later)


def test_each_warranty_part_reminds_on_its_own_end(store):
    fields = {
        "purchase_date": "2024-03-14",
        "warranty_parts": [
            {"part": "Compressor", "years": 10},
            {"part": "Comprehensive", "years": 1},
        ],
    }
    add_doc(store, "w", "warranty_card", fields, ["x"])
    found = reminders(store, date(2025, 3, 1), ReminderSettings())
    assert [(r.part, r.due, r.fire) for r in found] == [
        ("Comprehensive", date(2025, 3, 13), date(2025, 2, 11))
    ]
    assert found[0].key == "w:warranty_end:Comprehensive:2025-03-13"
    wide = reminders(store, date(2034, 2, 1), ReminderSettings())
    assert [(r.part, r.due) for r in wide] == [("Compressor", date(2034, 3, 13))]


def test_a_card_expiry_of_06_31_reminds_on_1_jun_2031(store):
    add_doc(store, "c", "card_front", {"bank": "HDFC", "expiry": "06/31"}, ["x"])
    found = reminders(store, date(2031, 5, 1), ReminderSettings())
    assert [(r.rule, r.due, r.fire) for r in found] == [
        ("card_expiry", date(2031, 6, 30), date(2031, 5, 31))
    ]
    assert fires(reminders(store, date(2031, 5, 31), ReminderSettings()))


def test_unreadable_dates_make_no_reminder(store):
    for i, bad in enumerate(["6/31x", "", None, "June"]):
        add_doc(store, f"c{i}", "card_front", {"expiry": bad}, ["x"])
    add_doc(store, "p", "health_policy", {"insurer": "Star"}, ["x"])
    add_doc(store, "q", "health_policy", {"end_date": "not a date"}, ["x"])
    add_doc(store, "w", "warranty_card", {"warranty_parts": [{"part": "A", "years": 1}]}, ["x"])
    add_doc(
        store,
        "w2",
        "warranty_card",
        {"purchase_date": "2024-01-01", "warranty_parts": [{"part": "A", "years": "x"}, 5, {}]},
        ["x"],
    )
    assert reminders(store, date(2027, 1, 1), ReminderSettings(horizon_days=4000)) == []


def test_reminders_follow_the_filed_documents(store):
    add_doc(store, "old", "vehicle_policy", {"end_date": "2027-03-14"}, ["x"])
    today = date(2027, 3, 1)
    assert {r.document_id for r in reminders(store, today, ReminderSettings())} == {"old"}
    store.remove_document("old")
    assert reminders(store, today, ReminderSettings()) == []
    add_doc(store, "new", "vehicle_policy", {"end_date": "2028-03-14"}, ["x"])
    add_doc(store, "old", "vehicle_policy", {"end_date": "2027-03-14"}, ["x"])
    keys = {r.key for r in reminders(store, today, ReminderSettings())}
    assert keys == {"old:policy_renewal::2027-03-14"}
    later = reminders(store, date(2028, 3, 1), ReminderSettings())
    assert {r.document_id for r in later if r.due > date(2028, 1, 1)} == {"new"}


def test_changed_leads_from_settings_replace_the_defaults(store):
    add_doc(store, "d1", "health_policy", {"end_date": "2027-03-14"}, ["x"])
    store.set_setting("reminder_leads", json.dumps({"policy_renewal": ["14d", "2m"]}))
    settings = load_settings(store)
    assert settings.leads["policy_renewal"] == (Days(14), Months(2))
    found = reminders(store, date(2027, 3, 1), settings)
    assert [r.fire for r in found if r.rule == "policy_renewal"] == [date(2027, 2, 28)]
    assert settings.leads_for("passport_expiry") == (Months(9),)


def test_bad_lead_settings_keep_the_defaults(store):
    for raw in ["{", "[]", json.dumps({"policy_renewal": ["x"], "nope": ["3d"]}), "null"]:
        store.set_setting("reminder_leads", raw)
        assert load_settings(store).leads_for("policy_renewal") == (Days(60), Days(30), Days(7))


def test_the_window_runs_from_30_days_past_to_the_horizon(store):
    add_doc(store, "d1", "health_policy", {"end_date": "2027-03-14"}, ["x"])
    pol = lambda today, **kw: [  # noqa: E731
        r for r in reminders(store, today, ReminderSettings(**kw)) if r.rule == "policy_renewal"
    ]
    assert pol(date(2027, 4, 13))  # 30 days past
    assert not pol(date(2027, 4, 14))  # 31 days past
    assert not pol(date(2026, 11, 13))  # first fire 13 Jan is 61 days ahead
    assert pol(date(2026, 11, 14))
    assert len(pol(date(2026, 11, 1), horizon_days=100)) >= 1


def test_done_and_snoozed_reminders_drop_out_until_their_date(store):
    add_doc(
        store,
        "d1",
        "health_policy",
        {"end_date": "2027-03-14", "premium_due_date": "2027-03-14"},
        ["x"],
    )
    today = date(2027, 3, 1)
    done, snoozed = "d1:policy_renewal::2027-03-14", "d1:premium_due::2027-03-14"
    store.set_reminder_state(done, "done", None)
    store.set_reminder_state(snoozed, "snoozed", date(2027, 3, 5))
    keys = {r.key for r in reminders(store, today, ReminderSettings())}
    assert done not in keys and snoozed not in keys
    keys = {r.key for r in reminders(store, date(2027, 3, 5), ReminderSettings())}
    assert snoozed in keys and done not in keys


def test_a_renewal_with_a_new_end_date_is_not_marked_done(store):
    add_doc(store, "d1", "health_policy", {"end_date": "2027-03-14"}, ["x"])
    store.set_reminder_state("d1:policy_renewal::2027-03-14", "done", None)
    store.remove_document("d1")
    add_doc(store, "d1", "health_policy", {"end_date": "2028-03-14"}, ["x"])
    found = reminders(store, date(2028, 3, 1), ReminderSettings())
    assert [(r.due, r.fire) for r in found] == [(date(2028, 3, 14), date(2028, 2, 13))]


def test_custom_reminders_are_included(store):
    add_doc(store, "d1", "tax_invoice", {"seller": "Croma"}, ["x"])
    cid = store.add_custom_reminder("d1", date(2027, 3, 14), "Check the bill")
    found = reminders(store, date(2027, 3, 1), ReminderSettings())
    assert len(found) == 1
    r = found[0]
    assert r.custom and r.rule == "custom" and r.title == "Check the bill"
    assert r.fire == r.due == date(2027, 3, 14) and r.calendar
    assert r.key == f"d1:custom::2027-03-14:c{cid}"
    store.set_reminder_state(r.key, "done", None)
    assert reminders(store, date(2027, 3, 1), ReminderSettings()) == []


def test_results_sort_by_fire_then_due(store):
    add_doc(
        store,
        "a",
        "health_policy",
        {"end_date": "2027-03-14", "premium_due_date": "2027-03-10"},
        ["x"],
    )
    found = reminders(store, date(2027, 3, 1), ReminderSettings())
    assert fires(found) == sorted(fires(found))


def test_people_are_the_owner_then_the_linked(store):
    add_doc(store, "d1", "health_policy", {"end_date": "2027-03-14"}, ["x"], owner="p2")
    assert reminders(store, date(2027, 3, 1), ReminderSettings())[0].person_ids[0] == "p2"


def test_every_rule_can_fire(store):
    docs = {
        "policy_renewal": ("life_policy", {"end_date": "2027-03-14"}),
        "premium_due": ("home_policy", {"premium_due_date": "2027-03-14"}),
        "warranty_end": (
            "warranty_card",
            {"purchase_date": "2026-03-15", "warranty_parts": [{"part": "All", "years": 1}]},
        ),
        "period_end": ("amc", {"period_end": "2027-03-14"}),
        "passport_expiry": ("passport", {"expiry_date": "2027-12-14"}),
        "licence_rc_puc": ("puc_certificate", {"expiry_date": "2027-03-14"}),
        "rent_end": ("rent_agreement", {"expiry_date": "2027-03-14"}),
        "card_expiry": ("card_front", {"expiry": "03/27"}),
        "card_payment_due": ("card_statement", {"payment_due_date": "2027-03-14"}),
        "next_checkup": ("prescription", {"next_visit": "2027-03-14"}),
    }
    assert {r.name for r in RULES} == set(docs)
    for name, (kind, fields) in docs.items():
        add_doc(store, name, kind, fields, ["x"])
    found = reminders(store, date(2027, 3, 10), ReminderSettings())
    assert {r.rule for r in found} == set(docs)
    assert DocType.puc_certificate


def test_one_bad_document_does_not_hide_the_others(store):
    add_doc(store, "good", "health_policy", {"end_date": "2027-03-14"}, ["x"])
    add_doc(
        store,
        "w",
        "warranty_card",
        {
            "purchase_date": "2024-03-14",
            "warranty_parts": [{"part": "Huge", "years": 100000}, {"part": "Ok", "years": 1}],
        },
        ["x"],
    )
    add_doc(store, "pp", "passport", {"expiry_date": "0001-01-01"}, ["x"])
    add_doc(store, "pp2", "driving_licence", {"expiry_date": "0001-01-01"}, ["x"])
    found = reminders(store, date(2025, 3, 1), ReminderSettings(horizon_days=4000))
    assert {r.document_id for r in found} >= {"w"}
    assert {r.part for r in found if r.document_id == "w"} == {"Ok"}
    found = reminders(store, date(2027, 3, 1), ReminderSettings())
    assert {r.document_id for r in found} == {"good"}


def test_a_snooze_without_a_date_counts_as_expired(store):
    add_doc(store, "d1", "health_policy", {"end_date": "2027-03-14"}, ["x"])
    store.set_reminder_state("d1:policy_renewal::2027-03-14", "snoozed", None)
    found = reminders(store, date(2027, 3, 1), ReminderSettings())
    assert [r.key for r in found if r.rule == "policy_renewal"] == ["d1:policy_renewal::2027-03-14"]


def test_a_policy_past_its_first_two_leads_shows_once_with_the_latest_lead(store):
    add_doc(store, "d1", "health_policy", {"end_date": "2027-03-14"}, ["x"])
    found = reminders(store, date(2027, 3, 1), ReminderSettings())
    renewals = [r for r in found if r.rule == "policy_renewal"]
    assert [(r.key, r.fire) for r in renewals] == [
        ("d1:policy_renewal::2027-03-14", date(2027, 2, 12))
    ]


def test_before_any_lead_the_next_one_inside_the_horizon_is_used(store):
    add_doc(store, "d1", "health_policy", {"end_date": "2027-03-14"}, ["x"])
    found = reminders(store, date(2027, 1, 1), ReminderSettings(horizon_days=20))
    assert [r.fire for r in found if r.rule == "policy_renewal"] == [date(2027, 1, 13)]


def test_done_hides_the_reminder_and_a_later_lead_does_not_bring_it_back(store):
    add_doc(store, "d1", "health_policy", {"end_date": "2027-03-14"}, ["x"])
    store.set_reminder_state("d1:policy_renewal::2027-03-14", "done", None)
    for today in (date(2027, 3, 1), date(2027, 3, 8), date(2027, 3, 14)):
        assert not [r for r in reminders(store, today, ReminderSettings())
                    if r.rule == "policy_renewal"]  # fmt: skip


def test_a_snoozed_reminder_returns_after_its_date_with_the_lead_then(store):
    add_doc(store, "d1", "health_policy", {"end_date": "2027-03-14"}, ["x"])
    store.set_reminder_state("d1:policy_renewal::2027-03-14", "snoozed", date(2027, 3, 8))
    pol = lambda today: [  # noqa: E731
        r for r in reminders(store, today, ReminderSettings()) if r.rule == "policy_renewal"
    ]
    assert not pol(date(2027, 3, 7))
    assert [r.fire for r in pol(date(2027, 3, 8))] == [date(2027, 3, 7)]


def test_a_non_ascii_digit_lead_is_not_parsed(store):
    store.set_setting("reminder_leads", json.dumps({"policy_renewal": ["٣d"]}))
    assert load_settings(store).leads_for("policy_renewal") == (Days(60), Days(30), Days(7))


def test_a_snooze_brings_an_old_reminder_back_whatever_its_due_date(store):
    add_doc(store, "v", "vehicle_policy", {"end_date": "2026-11-10"}, ["x"])
    key = "v:policy_renewal::2026-11-10"
    store.set_reminder_state(key, "snoozed", date(2026, 12, 20))

    def listed(today):
        return key in {r.key for r in reminders(store, today, ReminderSettings())}

    assert not listed(date(2026, 12, 19))  # still snoozed
    assert listed(date(2026, 12, 20)) and listed(date(2026, 12, 31))
    assert listed(date(2027, 1, 19))  # 30 days after the snooze ended
    assert not listed(date(2027, 1, 20))
    store.set_reminder_state(key, "done", None)
    assert not listed(date(2026, 12, 25))


def test_a_snoozed_custom_reminder_comes_back_too(store):
    add_doc(store, "d1", "tax_invoice", {"seller": "Croma"}, ["x"])
    cid = store.add_custom_reminder("d1", date(2026, 11, 10), "Check the bill")
    key = f"d1:custom::2026-11-10:c{cid}"
    store.set_reminder_state(key, "snoozed", date(2026, 12, 20))
    assert not reminders(store, date(2026, 12, 19), ReminderSettings())
    assert [r.key for r in reminders(store, date(2026, 12, 21), ReminderSettings())] == [key]


def test_a_fastag_that_runs_out_is_reminded_like_the_other_vehicle_papers(store):
    """What we have lists a FASTag as running out, so Coming up has to agree."""
    add_doc(store, "tag", "fastag",
            {"expiry_date": "2026-12-01", "registration_number": "KA01AB1234"}, ["x"])  # fmt: skip
    found = reminders(store, date(2026, 11, 20), ReminderSettings())
    assert [(r.document_id, r.rule) for r in found] == [("tag", "licence_rc_puc")]
