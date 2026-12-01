"""A renewal on file retires the document it replaces (Task 50, review finding I5)."""

from datetime import date

import pytest

from household_vault.reminders.compute import ReminderSettings, reminders
from household_vault.reminders.renewal import replaced_by
from tests.conftest import add_doc

OLD, NEW = "2026-11-10", "2027-11-10"


def pair(store, kind, old_fields, new_fields, **kw):
    add_doc(store, "old", kind, {"end_date": OLD, **old_fields}, ["x"], **kw)
    add_doc(store, "new", kind, {"end_date": NEW, **new_fields}, ["x"], **kw)


def test_a_vehicle_policy_is_replaced_by_the_same_registration_whatever_the_insurer(store):
    pair(
        store,
        "vehicle_policy",
        {"registration_number": "KA 01 AB 1234", "insurer": "Tata AIG", "policy_number": "A1"},
        {"registration_number": "ka01ab1234", "insurer": "Acko", "policy_number": "B2"},
    )
    assert replaced_by(store) == {"old": "new"}


def test_two_cars_with_the_same_insurer_and_person_do_not_replace_each_other(store):
    pair(
        store,
        "vehicle_policy",
        {"registration_number": "KA01AB1234", "insurer": "Tata AIG"},
        {"registration_number": "KA05XY9999", "insurer": "Tata AIG"},
    )
    assert replaced_by(store) == {}


@pytest.mark.parametrize("kind", ["registration_certificate", "puc_certificate", "fastag"])
def test_vehicle_papers_are_replaced_by_registration_number(store, kind):
    for doc_id, end, reg in (("old", OLD, "KA01AB1234"), ("new", NEW, "KA 01 AB 1234")):
        add_doc(store, doc_id, kind, {"expiry_date": end, "registration_number": reg}, ["x"])
    add_doc(
        store,
        "other",
        kind,
        {"expiry_date": "2028-01-01", "registration_number": "KA09ZZ0001"},
        ["x"],
    )
    assert replaced_by(store) == {"old": "new"}


@pytest.mark.parametrize("kind", ["passport", "driving_licence"])
def test_an_id_is_replaced_by_a_later_one_of_the_same_owner(store, kind):
    add_doc(store, "old", kind, {"expiry_date": OLD, "number": "X1"}, ["x"])
    add_doc(store, "new", kind, {"expiry_date": NEW, "number": "Y2"}, ["x"])
    add_doc(store, "theirs", kind, {"expiry_date": "2030-01-01"}, ["x"], owner="p2")
    assert replaced_by(store) == {"old": "new"}


def test_a_policy_is_replaced_by_the_same_policy_number(store):
    pair(store, "health_policy", {"policy_number": "P/1/22", "insurer": "Star"},
         {"policy_number": "p-1-22", "insurer": "Care"})  # fmt: skip
    assert replaced_by(store) == {"old": "new"}


def test_a_policy_is_replaced_by_the_same_insurer_and_people(store):
    pair(store, "health_policy", {"insurer": "Star Health", "policy_number": "A"},
         {"insurer": "star health", "policy_number": "B"})  # fmt: skip
    assert replaced_by(store) == {"old": "new"}


def test_two_health_policies_from_different_insurers_both_stay(store):
    pair(store, "health_policy", {"insurer": "Star", "policy_number": "A"},
         {"insurer": "Care", "policy_number": "B"})  # fmt: skip
    assert replaced_by(store) == {}


def test_the_same_insurer_for_other_people_does_not_replace(store):
    add_doc(store, "old", "health_policy", {"end_date": OLD, "insurer": "Star"}, ["x"], owner="p1")
    add_doc(store, "new", "health_policy", {"end_date": NEW, "insurer": "Star"}, ["x"], owner="p2")
    assert replaced_by(store) == {}


def test_a_policy_with_nothing_to_match_on_is_never_replaced(store):
    pair(store, "health_policy", {}, {})
    assert replaced_by(store) == {}


def test_only_a_strictly_later_date_replaces_and_the_newest_wins(store):
    for doc_id, end in (("a", "2025-01-01"), ("b", "2026-01-01"), ("c", "2027-01-01")):
        add_doc(store, doc_id, "passport", {"expiry_date": end}, ["x"])
    add_doc(store, "aa", "passport", {"expiry_date": "2027-01-01"}, ["x"])
    assert replaced_by(store) == {"a": "c", "b": "c"}


def test_the_replaced_document_gets_no_reminder_and_the_new_one_does(store):
    pair(store, "vehicle_policy", {"registration_number": "KA01AB1234"},
         {"registration_number": "KA01AB1234"})  # fmt: skip
    found = reminders(store, date(2026, 11, 20), ReminderSettings())
    assert [r.document_id for r in found if r.rule == "policy_renewal"] == []
    near = reminders(store, date(2027, 10, 20), ReminderSettings())
    assert {r.document_id for r in near if r.rule == "policy_renewal"} == {"new"}


def test_an_expired_document_with_no_newer_match_keeps_its_reminder(store):
    add_doc(store, "old", "passport", {"expiry_date": "2026-11-10"}, ["x"])
    found = reminders(store, date(2026, 11, 20), ReminderSettings())
    assert [r.document_id for r in found] == ["old"]
