"""Digest counting and padded Web Push payload tests."""

import json
from datetime import date, timedelta

from household_vault.doctypes import DocType
from household_vault.push.digest import PUSH_PAYLOAD_BYTES, build_payload, due_soon_count
from tests.conftest import item_id, row

TODAY = date(2026, 12, 18)


def _add_policy(store, doc_id: str, expiry: date, description: str = "Secret Health Policy"):
    iid = item_id(store)
    store.add_document(
        row(
            doc_id,
            item_id=iid,
            doc_type=DocType.health_policy,
            description=description,
            fields={
                "policy_number": f"POL-{doc_id}",
                "insurer": "Care Health",
                "end_date": expiry.isoformat(),
            },
        ),
        [("p1", "owner")],
        [],
    )


def test_digest_names_counts_never_what(store):
    _add_policy(store, "doc-overdue", TODAY - timedelta(days=2), "Secret Overdue Policy")
    _add_policy(store, "doc-soon", TODAY + timedelta(days=7), "Secret Week Policy")
    _add_policy(store, "doc-later", TODAY + timedelta(days=8), "Far Policy")
    store.add_custom_reminder("doc-later", TODAY + timedelta(days=3), "Call agent privately")

    assert due_soon_count(store, TODAY) == 3
    raw = build_payload(3, "mac.tail.ts.net")
    assert raw is not None
    parsed = json.loads(raw.decode("utf-8"))
    assert parsed["web_push"] == 8030
    assert parsed["notification"]["title"] == "Arca"
    assert parsed["notification"]["body"] == "3 things are due soon."
    assert parsed["notification"]["tag"] == "arca-digest"
    assert parsed["notification"]["navigate"] == "https://mac.tail.ts.net/coming-up"
    assert parsed["notification"]["lang"] == "en"
    assert parsed["notification"]["dir"] == "ltr"

    text = raw.decode("utf-8")
    for secret in (
        "Secret Overdue Policy",
        "Secret Week Policy",
        "Call agent privately",
        "doc-overdue",
        "doc-soon",
        "doc-later",
        "Care Health",
        "POL-doc-overdue",
        "POL-doc-soon",
        (TODAY - timedelta(days=2)).isoformat(),
        (TODAY + timedelta(days=7)).isoformat(),
    ):
        assert secret not in text


def test_digest_excludes_done_and_snoozed(store):
    _add_policy(store, "doc-1", TODAY + timedelta(days=1))
    _add_policy(store, "doc-2", TODAY + timedelta(days=2))
    cid = store.add_custom_reminder("doc-2", TODAY + timedelta(days=3), "Custom task")
    assert due_soon_count(store, TODAY) == 3

    key_1 = f"doc-1:policy_renewal::{(TODAY + timedelta(days=1)).isoformat()}"
    store.set_reminder_state(key_1, "done", None)
    key_c = f"doc-2:custom::{(TODAY + timedelta(days=3)).isoformat()}:c{cid}"
    store.set_reminder_state(key_c, "snoozed", TODAY + timedelta(days=5))
    assert due_soon_count(store, TODAY) == 1

    raw = build_payload(1, "mac.tail.ts.net")
    assert raw is not None
    assert json.loads(raw)["notification"]["body"] == "1 thing is due soon."


def test_digest_skips_a_day_with_nothing_due(store):
    _add_policy(store, "doc-far", TODAY + timedelta(days=10))
    assert due_soon_count(store, TODAY) == 0
    assert build_payload(0, "mac.tail.ts.net") is None

    # `vault push test` explicitly allows 0 with a dedicated message.
    test_payload = build_payload(0, "mac.tail.ts.net", include_zero=True)
    assert test_payload is not None
    assert len(test_payload) == PUSH_PAYLOAD_BYTES
    assert json.loads(test_payload)["notification"]["body"] == "Nothing is due soon."


def test_payload_is_padded_to_a_fixed_size():
    assert PUSH_PAYLOAD_BYTES == 1024
    for count, expected_body in (
        (1, "1 thing is due soon."),
        (99, "99 things are due soon."),
    ):
        payload = build_payload(count, "mac.tail.ts.net")
        assert payload is not None
        assert len(payload) == 1024
        assert payload.endswith(b" ")
        parsed = json.loads(payload.decode("utf-8"))
        assert parsed["web_push"] == 8030
        assert parsed["notification"]["body"] == expected_body
