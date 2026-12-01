"""Which papers can run out or be expired, and what a renewal does to the old one (Task 50)."""

from datetime import date

import pytest

from household_vault.doctypes import DocType
from household_vault.reminders.rules import RULES, RUNS_OUT_TYPES
from household_vault.search.vocab import DATE_ROLES
from household_vault.summary.model import SummarySettings, summarise
from tests.conftest import add_doc

TODAY = date(2026, 11, 20)


def rows_of(store, person="p1", today=TODAY):
    s = summarise(store, person, today, SummarySettings())
    return s, {r.document_id: r for _a, rs in s.groups for r in rs}


def test_the_types_that_run_out_are_the_rule_types_ids_rent_and_vehicle_papers():
    assert {
        DocType.passport,
        DocType.driving_licence,
        DocType.rent_agreement,
        DocType.registration_certificate,
        DocType.puc_certificate,
        DocType.fastag,
        DocType.card_front,
        DocType.warranty_card,
    } <= RUNS_OUT_TYPES
    for rule in RULES:
        if rule.date in {"renewal", "expiry", "warranty_parts", "card_expiry"}:
            assert rule.types <= RUNS_OUT_TYPES
    for kind in RUNS_OUT_TYPES:  # each one has a date to run out on
        roles = DATE_ROLES[kind]
        assert (
            roles.get("expiry")
            or roles.get("renewal")
            or kind
            in {
                DocType.warranty_card,
                DocType.card_front,
            }
        )
    assert DocType.utility_bill not in RUNS_OUT_TYPES
    assert DocType.payslip not in RUNS_OUT_TYPES


def test_paid_utility_bills_stay_on_file_with_their_date_as_a_detail(store):
    for month in range(1, 11):
        add_doc(
            store,
            f"bill{month}",
            "utility_bill",
            {"provider": "BESCOM", "expiry_date": f"2026-{month:02d}-15"},
            ["x"],
            owner="home",
        )
    s, got = rows_of(store, "home")
    assert s.attention == []
    assert {r.status for r in got.values()} == {"on file"}
    assert got["bill3"].due == date(2026, 3, 15) and not got["bill3"].date_missing


def test_a_light_type_with_a_bad_date_is_not_date_missing(store):
    add_doc(store, "b", "utility_bill", {"expiry_date": "junk"}, ["x"], owner="home")
    _s, got = rows_of(store, "home")
    assert not got["b"].date_missing


@pytest.mark.parametrize("kind", ["rent_agreement", "registration_certificate", "fastag"])
def test_rent_and_vehicle_papers_still_expire(store, kind):
    add_doc(store, "d", kind, {"expiry_date": "2026-10-01"}, ["x"])
    s, _ = rows_of(store)
    assert [(r.document_id, r.status) for r in s.attention] == [("d", "expired")]


def test_a_renewed_policy_leaves_attention_and_says_renewed(store):
    fields = {"insurer": "Tata AIG", "policy_number": "VP-7788", "nominee": "Asha"}
    add_doc(store, "old", "vehicle_policy", {"end_date": "2026-11-10", **fields}, ["x"])
    add_doc(store, "new", "vehicle_policy", {"end_date": "2027-11-10", **fields}, ["x"])
    s, got = rows_of(store)
    assert s.attention == []
    assert got["old"].status == "renewed" and got["old"].reason is None
    assert got["new"].status == "on file"
    later, _ = rows_of(store, today=date(2028, 1, 5))  # two years on: only the lapsed one
    assert [(r.document_id, r.status) for r in later.attention] == [("new", "expired")]


def test_a_renewed_policy_without_a_nominee_is_not_flagged(store):
    add_doc(store, "old", "life_policy", {"end_date": "2025-11-10", "policy_number": "L1"}, ["x"])
    add_doc(store, "new", "life_policy", {"end_date": "2026-12-10", "policy_number": "L1"}, ["x"])
    s, got = rows_of(store)
    assert got["old"].status == "renewed"
    assert [r.document_id for r in s.attention] == ["new"]


def test_an_expired_document_with_no_newer_match_stays_in_attention(store):
    add_doc(store, "old", "passport", {"expiry_date": "2026-10-01"}, ["x"])
    add_doc(store, "other", "health_policy", {"end_date": "2027-10-01", "nominee": "A"}, ["x"])
    s, _ = rows_of(store)
    assert [(r.document_id, r.status) for r in s.attention] == [("old", "expired")]


def test_a_renewal_filed_for_another_person_does_not_retire_it(store):
    add_doc(store, "old", "passport", {"expiry_date": "2026-10-01"}, ["x"], owner="p1")
    add_doc(store, "new", "passport", {"expiry_date": "2036-10-01"}, ["x"], owner="p2")
    s, _ = rows_of(store, "p1")
    assert [(r.document_id, r.status) for r in s.attention] == [("old", "expired")]


@pytest.mark.parametrize("kind", ["gadget_policy", "travel_policy", "home_policy"])
def test_no_nominee_is_flagged_only_on_life_health_accident_and_vehicle(store, kind):
    add_doc(store, "d", kind, {"end_date": "2028-01-10"}, ["x"])
    s, _ = rows_of(store)
    assert s.attention == []


@pytest.mark.parametrize(
    "kind", ["life_policy", "health_policy", "accident_policy", "vehicle_policy"]
)
def test_no_nominee_is_flagged_on_these_policies(store, kind):
    add_doc(store, "d", kind, {"end_date": "2028-01-10"}, ["x"])
    s, _ = rows_of(store)
    assert [r.reason for r in s.attention] == ["No nominee found"]
