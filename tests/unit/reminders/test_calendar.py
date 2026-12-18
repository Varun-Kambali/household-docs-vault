import re
from datetime import date
from urllib.parse import parse_qs, urlsplit

from household_vault.api.reminders import CUSTOM_RULE
from household_vault.db import DocumentRow
from household_vault.doctypes import DocType
from household_vault.reminders import calendar
from household_vault.reminders.calendar import calendar_link, calendar_title, title_of
from household_vault.reminders.compute import ReminderSettings, reminders
from household_vault.reminders.rules import RULES_BY_NAME
from tests.conftest import add_doc


def doc_of(store, doc_id) -> DocumentRow:
    return store.document(doc_id)


def test_calendar_titles_never_carry_numbers(store, monkeypatch):
    add_doc(
        store, "r", "registration_certificate",
        {"registration_number": "KA01AB1234", "expiry_date": "2027-03-14"}, ["x"],
    )  # fmt: skip
    add_doc(store, "w", "extended_warranty",
            {"seller": "Croma 24x7 Store 1234", "end_date": "2027-03-14"}, ["x"])  # fmt: skip
    # A registration certificate names no place, so the identifier is only kept out because no
    # place field points at it: name one that does, and the private-kind skip must hold.
    monkeypatch.setitem(calendar.PLACE_FIELDS, DocType.registration_certificate,
                        ("registration_number", "person_name"))  # fmt: skip
    for doc_id, rule in (("r", "licence_rc_puc"), ("w", "period_end")):
        title = title_of(RULES_BY_NAME[rule], doc_of(store, doc_id), None)
        assert not re.search(r"\d{4}", title)
        assert "KA01" not in title and "AB1234" not in title
    assert title_of(RULES_BY_NAME["period_end"], doc_of(store, "w"), None) == (
        "Cover ends for extended warranty, Croma 24x7 Store"
    )


def test_a_digit_run_split_by_separators_is_dropped_too(store):
    add_doc(store, "w", "warranty_card",
            {"seller": "Croma", "purchase_date": "2026-01-01"}, ["x"])  # fmt: skip
    rule = RULES_BY_NAME["warranty_end"]
    for part in ("SN 356-938-035", "SN 356 938 035", "SN 356.938.035", "tag 12/34/56"):
        title = title_of(rule, doc_of(store, "w"), part)
        assert not re.search(r"\d(?:[\s./-]?\d){3,}", title), title
        assert title.endswith(", Croma")


def test_a_type_with_no_schema_still_gets_a_title(store):
    add_doc(store, "v", "visit_recording", {}, ["x"])
    from household_vault.api.reminders import CUSTOM_RULE

    assert title_of(CUSTOM_RULE, doc_of(store, "v"), None) == "Check doctor visit recording"


def test_a_title_has_the_verb_label_part_and_place(store):
    add_doc(store, "v", "vehicle_policy", {"insurer": "Tata AIG", "end_date": "2027-03-14"}, ["x"])
    add_doc(store, "p", "passport", {"expiry_date": "2027-03-14"}, ["x"])
    add_doc(store, "w", "warranty_card",
            {"seller": "LG", "purchase_date": "2024-03-14"}, ["x"])  # fmt: skip
    assert title_of(RULES_BY_NAME["policy_renewal"], doc_of(store, "v"), None) == (
        "Renew vehicle insurance policy, Tata AIG"
    )
    assert title_of(RULES_BY_NAME["passport_expiry"], doc_of(store, "p"), None) == "Renew passport"
    assert title_of(RULES_BY_NAME["warranty_end"], doc_of(store, "w"), "compressor") == (
        "Warranty ends for warranty card, compressor, LG"
    )


def test_a_type_name_inside_a_title_is_lower_case_unless_it_is_a_name(store):
    add_doc(store, "h", "health_policy",
            {"insurer": "Care Health", "end_date": "2027-03-14"}, ["x"])  # fmt: skip
    add_doc(store, "a", "aadhaar", {}, ["x"])
    premium = title_of(RULES_BY_NAME["premium_due"], doc_of(store, "h"), None)
    assert premium == "Pay premium for health insurance policy, Care Health"
    assert title_of(CUSTOM_RULE, doc_of(store, "a"), None) == "Check Aadhaar card"


def test_a_title_is_clipped_to_60_characters_on_a_word_boundary(store):
    add_doc(store, "v", "vehicle_policy",
            {"insurer": "The Oriental Insurance Company of Greater Bengaluru"}, ["x"])  # fmt: skip
    title = title_of(RULES_BY_NAME["policy_renewal"], doc_of(store, "v"), None)
    assert len(title) <= 60 and not title.endswith((" ", ","))
    assert title == "Renew vehicle insurance policy, The Oriental Insurance"[: len(title)]


def test_a_custom_reminder_title_keeps_the_place(store):
    from household_vault.api.reminders import CUSTOM_RULE

    add_doc(store, "v", "vehicle_policy", {"insurer": "Tata AIG General"}, ["x"])  # fmt: skip
    title = title_of(CUSTOM_RULE, doc_of(store, "v"), None)
    assert title == "Check vehicle insurance policy, Tata AIG General"


def test_the_link_is_an_all_day_event_on_the_due_date(store):
    add_doc(store, "v", "vehicle_policy", {"insurer": "Tata AIG", "end_date": "2027-03-14"}, ["x"])
    (rem,) = [
        r for r in reminders(store, date(2027, 3, 9), ReminderSettings())
        if r.rule == "policy_renewal"
    ]  # fmt: skip
    url = calendar_link(rem)
    assert url is not None
    parts = urlsplit(url)
    assert (parts.scheme, parts.netloc, parts.path) == (
        "https", "calendar.google.com", "/calendar/render",
    )  # fmt: skip
    q = parse_qs(parts.query)
    assert sorted(q) == ["action", "dates", "text"]
    assert q["action"] == ["TEMPLATE"] and q["dates"] == ["20270314/20270315"]
    assert q["text"] == [rem.title]


def test_the_day_after_rolls_over_a_month_end(store):
    add_doc(store, "p", "passport", {"expiry_date": "2027-03-31"}, ["x"])
    (rem,) = reminders(store, date(2026, 12, 1), ReminderSettings())
    assert "dates=20270331%2F20270401" in (calendar_link(rem) or "")


def test_a_due_without_a_calendar_rule_has_no_link(store):
    add_doc(store, "c", "card_statement", {"bank": "HDFC", "payment_due_date": "2027-03-14"}, ["x"])
    found = [r for r in reminders(store, date(2027, 3, 12), ReminderSettings())
             if r.rule == "card_payment_due"]  # fmt: skip
    assert found and calendar_link(found[0]) is None
    assert DocType.card_statement in RULES_BY_NAME["card_payment_due"].types


def test_calendar_titles_drop_digit_runs_in_any_script(store):
    add_doc(store, "d", "extended_warranty",
            {"seller": "Croma Store १२३४", "end_date": "2027-03-14"}, ["x"])  # fmt: skip
    title = title_of(RULES_BY_NAME["period_end"], doc_of(store, "d"), None)
    assert not re.search(r"\d{4}", title)
    assert title == "Cover ends for extended warranty, Croma Store"


def test_title_never_repeats_its_paper(store):
    samples = {
        "policy_renewal": ("life_policy", {"insurer": "LIC", "end_date": "2027-03-14"}, None),
        "premium_due": (
            "health_policy",
            {"insurer": "Care Health", "premium_due_date": "2027-03-14"},
            None,
        ),
        "warranty_end": ("warranty_card", {"seller": "LG"}, "compressor"),
        "period_end": ("amc", {"seller": "Croma", "period_end": "2027-03-14"}, None),
        "passport_expiry": ("passport", {"expiry_date": "2027-12-14"}, None),
        "licence_rc_puc": ("driving_licence", {"expiry_date": "2027-03-14"}, None),
        "rent_end": ("rent_agreement", {"expiry_date": "2027-03-14"}, None),
        "card_expiry": ("card_front", {"bank": "HDFC", "expiry": "03/27"}, None),
        "card_payment_due": (
            "card_statement",
            {"bank": "HDFC", "payment_due_date": "2027-03-14"},
            None,
        ),
        "next_checkup": ("prescription", {"hospital": "Manipal", "next_visit": "2027-03-14"}, None),
    }
    assert set(samples) == set(RULES_BY_NAME)
    expected = {
        "policy_renewal": "Renew life insurance policy, LIC",
        "premium_due": "Pay premium for health insurance policy, Care Health",
        "warranty_end": "Warranty ends for warranty card, compressor, LG",
        "period_end": "Cover ends for annual maintenance contract, Croma",
        "passport_expiry": "Renew passport",
        "licence_rc_puc": "Renew driving licence",
        "rent_end": "Rent agreement ends",
        "card_expiry": "Card expires, HDFC",
        "card_payment_due": "Pay card statement, HDFC",
        "next_checkup": "Checkup due: prescription, Manipal",
    }
    for rule_name, (doc_type, fields, part) in samples.items():
        add_doc(store, f"doc-{rule_name}", doc_type, fields, ["x"])
        got = title_of(RULES_BY_NAME[rule_name], doc_of(store, f"doc-{rule_name}"), part)
        assert got == expected[rule_name], rule_name
    assert title_of(CUSTOM_RULE, doc_of(store, "doc-rent_end"), None) == "Check rent agreement"


def test_calendar_title_tidies_and_clips():
    assert calendar_title("Check policy 12345678, Tata AIG") == "Check policy, Tata AIG"
    assert calendar_title("Premium Rs 1,25,000 due") == "Premium Rs due"
    assert calendar_title("Rs 45,000") == "Rs"
    assert calendar_title("Unit 12, 34 Road") == "Unit 12, 34 Road"
    assert calendar_title("Ref 12  3456  78 due") == "Ref due"
    long_text = (
        "Renew vehicle insurance policy, The Oriental Insurance Company of Greater Bengaluru"
    )
    clipped = calendar_title(long_text)
    assert len(clipped) <= 60 and not clipped.endswith((" ", ","))
