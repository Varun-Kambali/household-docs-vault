import hashlib
import json
import logging
from datetime import date, datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from starlette.formparsers import MultiPartParser
from vault_synth.household import HOUSEHOLD

from household_vault.access.password import PASSWORD_KEY, hash_password
from household_vault.api.app import _MAX_BODY_BYTES, MAX_UPLOAD_BYTES, create_app
from household_vault.api.who_may import ROUTES
from household_vault.app_state import AppState, build_app_state
from household_vault.doctypes import DocType
from household_vault.logging_setup import configure
from household_vault.reading.engines import Engines
from household_vault.reasons import Reason
from household_vault.vaultroot import SECRETS_FILE
from tests.conftest import MASTER_PASSWORD, drop, fileable
from tests.fakes import TruthModels, TruthPages


@pytest.fixture
def state(settings, tmp_path, clock):
    people = tmp_path / "household.json"
    people.write_text(HOUSEHOLD.model_dump_json())
    ready = settings.model_copy(update={"household_path": people, "settle_seconds": 0.0})
    s = build_app_state(ready, engines=Engines(TruthPages(), TruthModels()), clock=clock)
    yield s
    s.gate.lock()
    s.store.conn.close()


@pytest.fixture
def client(state):
    return TestClient(create_app(state, start_worker=False), base_url="http://localhost")


@pytest.fixture
def filed_doc(state):
    drop(state.vault, "policy.pdf", fileable(DocType.health_policy).data)
    state.worker.drain()
    (doc,) = state.store.documents_of_type(DocType.health_policy)
    return doc


@pytest.fixture
def duplicate_item(state):
    data = fileable(DocType.tax_invoice).data
    for name in ("a.pdf", "a (1).pdf"):
        drop(state.vault, name, data)
    state.worker.drain()
    (item,) = state.store.items(["asked"])
    assert item.reasons == [Reason.duplicate]
    return item


@pytest.fixture
def outsider_prescription(state):
    state.engines.models.patch = {"patient": "Anita Sharma"}
    drop(state.vault, "rx.pdf", fileable(DocType.prescription).data)
    state.worker.drain()
    (item,) = state.store.items(["asked"])
    return item


@pytest.fixture
def locked_item(state):
    d = fileable(DocType.health_policy, variant="locked")
    drop(state.vault, "locked.pdf", d.data)
    state.worker.drain()
    (item,) = state.store.items(["asked"])
    assert item.reasons == [Reason.locked]
    return item


def test_healthz(client):
    body = client.get("/healthz").json()
    assert body["status"] == "ok" and body["reader"] == "stand-in" and body["version"]


def test_activity_offers_the_right_actions(client, state, filed_doc, duplicate_item):
    acts = {e["file"]: e["actions"] for e in client.get("/v1/activity").json()}
    assert acts[filed_doc.rel_path] == ["open", "undo"]
    assert set(acts[duplicate_item.rel_path]) >= {"discard", "keep_both"}


def test_activity_names_the_document_an_open_action_opens(client, filed_doc, duplicate_item):
    entries = client.get("/v1/activity").json()
    opens = {e["item_id"]: e["document_id"] for e in entries if "open" in e["actions"]}
    assert opens[filed_doc.item_id] == filed_doc.id
    assert opens[duplicate_item.id] is None  # not filed: its pages open from the item
    assert all(e["document_id"] is None for e in entries if "open" not in e["actions"])


def test_a_filing_that_was_undone_later_says_so(client, state, filed_doc, duplicate_item):
    """The row of an older day kept saying Filed after the paper had gone back to the Inbox."""

    def filings():
        rows = client.get("/v1/activity").json()
        return [
            (e["step"], e["undone_later"])
            for e in rows
            if e["item_id"] == filed_doc.item_id and e["step"] in ("filed", "undone")
        ]

    assert filings() == [("filed", False)]
    assert client.post(f"/v1/documents/{filed_doc.id}/undo").status_code < 300
    assert filings() == [("undone", False), ("filed", True)]
    assert client.post(f"/v1/items/{filed_doc.item_id}/retry").status_code < 300
    state.worker.drain()
    assert filings() == [("filed", False), ("undone", False), ("filed", True)]


def test_activity_offers_unlock_and_retry(client, state, locked_item, filed_doc):
    state.actions.undo_document(filed_doc.id)
    entries = client.get("/v1/activity").json()
    by_item = {e["item_id"]: e["actions"] for e in entries if e["actions"]}
    assert "unlock" in by_item[locked_item.id]
    assert by_item[filed_doc.item_id] == ["retry", "discard"]


def test_activity_pages_by_id(client, filed_doc):
    everything = client.get("/v1/activity", params={"limit": 100}).json()
    assert len(everything) >= 3
    first = client.get("/v1/activity", params={"limit": 2}).json()
    rest = client.get("/v1/activity", params={"before": first[-1]["id"]}).json()
    assert [e["id"] for e in first + rest] == [e["id"] for e in everything]
    assert client.get("/v1/activity", params={"limit": 0}).status_code == 422


def test_activity_days_empty(client):
    assert client.get("/v1/activity/days").json() == {"days": [], "more": False}


def test_activity_days_groups_by_local_day_counts_and_pages(client, state, clock):
    from datetime import datetime

    from household_vault.activity import Step
    from tests.conftest import csv_rows

    # Day 1: 2026-12-07 — one filed paper (multiple steps) and one standalone event (no item_id).
    clock.set(datetime(2026, 12, 7, 10, 0).astimezone())
    drop(state.vault, "d1.pdf", fileable(DocType.health_policy).data)
    state.worker.drain()
    (d1_doc,) = state.store.documents_of_type(DocType.health_policy)
    state.activity.record(None, Step.waiting, "waiting", "Nightly summary paused")

    # Day 2: 2026-12-08 — one Needs a look, one waiting_secrets, one undone (not a problem).
    clock.set(datetime(2026, 12, 8, 9, 0).astimezone())
    state.engines.models.patch = {"patient": "Anita Sharma"}
    drop(state.vault, "d2_ask.pdf", fileable(DocType.prescription).data)
    state.worker.drain()
    state.engines.models.patch = {}
    (asked_item,) = state.store.items(["asked"])

    state.vault.write_atomic("Inbox/card.jpg", b"card")
    card_item = state.store.add_item("c" * 64, "card.jpg", "Inbox/card.jpg", clock())
    state.store.update_item(card_item.id, state="waiting_secrets")
    state.activity.record(
        card_item.id, Step.waiting, "waiting", "Unlock secrets", file="Inbox/card.jpg"
    )

    drop(state.vault, "d2_undo.pdf", fileable(DocType.tax_invoice).data)
    state.worker.drain()
    (tax_doc,) = state.store.documents_of_type(DocType.tax_invoice)
    state.actions.undo_document(tax_doc.id)

    # Day 3: 2026-12-09 — one read_failed item (asked) and one held-after-error item.
    clock.set(datetime(2026, 12, 9, 8, 0).astimezone())
    failed_item = state.store.add_item("f" * 64, "bad.pdf", "Inbox/bad.pdf", clock())
    state.store.update_item(failed_item.id, state="asked", reasons=[Reason.read_failed])
    state.activity.record(
        failed_item.id,
        Step.error,
        "read_failed",
        "Could not read this file: RuntimeError",
        file="Inbox/bad.pdf",
    )
    held_err_item = state.store.add_item("e" * 64, "err.pdf", "Inbox/err.pdf", clock())
    state.store.update_item(held_err_item.id, state="held")
    state.activity.record(held_err_item.id, Step.error, "held", "Held after an error: OSError")

    page1 = client.get("/v1/activity/days", params={"limit": 2}).json()
    assert page1["more"] is True
    assert [d["day"] for d in page1["days"]] == ["2026-12-09", "2026-12-08"]
    day9, day8 = page1["days"]
    assert day9 == {
        "day": "2026-12-09",
        "papers": 2,
        "events": 2,
        "filed": 0,
        "needs_you": 0,
        "problems": 2,
    }
    assert day8["papers"] == 3
    assert day8["filed"] == 0
    assert day8["needs_you"] == 2
    assert day8["problems"] == 0

    page2 = client.get("/v1/activity/days", params={"before": "2026-12-08", "limit": 2}).json()
    assert page2["more"] is False
    assert page2["days"] == [
        {
            "day": "2026-12-07",
            "papers": 1,
            "events": state.store.conn.execute(
                "select count(*) from activity where substr(time, 1, 10) = '2026-12-07'"
            ).fetchone()[0],
            "filed": 1,
            "needs_you": 0,
            "problems": 0,
        }
    ]
    assert d1_doc.id

    # Answering the asked item drops needs_you on 2026-12-08 from 2 to 1.
    clock.set(datetime(2026, 12, 8, 12, 0).astimezone())
    state.actions.answer(asked_item.id, "person", "p2")
    state.worker.drain()
    refreshed = client.get("/v1/activity/days", params={"limit": 3}).json()["days"]
    day8_after = next(d for d in refreshed if d["day"] == "2026-12-08")
    assert day8_after["needs_you"] == 1

    assert client.get("/v1/activity/days", params={"limit": 0}).status_code == 422
    assert client.get("/v1/activity/days", params={"limit": 91}).status_code == 422
    assert client.get("/v1/activity/days", params={"before": "not-a-date"}).status_code == 422
    assert csv_rows(state.vault, "_system/log/2026-12.csv")


def test_activity_days_needs_you_and_problems_do_not_overlap(client, state, clock):
    from datetime import datetime

    from household_vault.activity import Step

    clock.set(datetime(2026, 12, 9, 10, 0).astimezone())
    asked_item = state.store.add_item("a" * 64, "ask.pdf", "Inbox/ask.pdf", clock())
    state.store.update_item(asked_item.id, state="asked", reasons=[Reason.person_unknown])
    state.activity.record(
        asked_item.id, Step.needs_a_look, "needs_a_look", "Whose is this?", file="Inbox/ask.pdf"
    )

    secrets_item = state.store.add_item("b" * 64, "card.jpg", "Inbox/card.jpg", clock())
    state.store.update_item(secrets_item.id, state="waiting_secrets")
    state.activity.record(
        secrets_item.id, Step.waiting, "waiting", "Unlock secrets", file="Inbox/card.jpg"
    )

    failed_item = state.store.add_item("c" * 64, "bad.pdf", "Inbox/bad.pdf", clock())
    state.store.update_item(failed_item.id, state="asked", reasons=[Reason.read_failed])
    state.activity.record(
        failed_item.id,
        Step.error,
        "read_failed",
        "Could not read this file: RuntimeError",
        file="Inbox/bad.pdf",
    )

    days = client.get("/v1/activity/days").json()["days"]
    assert days == [
        {
            "day": "2026-12-09",
            "papers": 3,
            "events": 3,
            "filed": 0,
            "needs_you": 2,
            "problems": 1,
        }
    ]


def test_activity_day_filter_orders_by_time_newest_first_then_id(client, state):
    from household_vault.activity import Step

    with state.store.lock:
        # Insert newer time first (lower id) and older time second (higher id).
        state.store.conn.execute(
            "insert into activity (time, item_id, step, outcome, file, detail, csv_pending)"
            " values (?, ?, ?, ?, ?, ?, 0)",
            ("2026-12-09T06:41:00+05:30", None, Step.noticed.value, "ok", None, "Later time"),
        )
        state.store.conn.execute(
            "insert into activity (time, item_id, step, outcome, file, detail, csv_pending)"
            " values (?, ?, ?, ?, ?, ?, 0)",
            ("2026-12-09T05:48:00+05:30", None, Step.noticed.value, "ok", None, "Earlier time"),
        )
        state.store.conn.execute(
            "insert into activity (time, item_id, step, outcome, file, detail, csv_pending)"
            " values (?, ?, ?, ?, ?, ?, 0)",
            ("2026-12-09T06:41:00+05:30", None, Step.noticed.value, "ok", None, "Tie newer id"),
        )

    entries = client.get("/v1/activity", params={"day": "2026-12-09"}).json()
    assert [e["detail"] for e in entries] == ["Tie newer id", "Later time", "Earlier time"]


def test_activity_day_filter_returns_entries_of_that_local_day(client, state, clock):
    from datetime import datetime

    from household_vault.activity import Step

    # Late evening in +05:30 (would be next day if compared in UTC) stays on 2026-12-08.
    with state.store.lock:
        state.store.conn.execute(
            "insert into activity (time, item_id, step, outcome, file, detail, csv_pending)"
            " values (?, ?, ?, ?, ?, ?, 0)",
            ("2026-12-08T23:45:00+05:30", None, Step.waiting.value, "waiting", None, "Late note"),
        )
        state.store.conn.execute(
            "insert into activity (time, item_id, step, outcome, file, detail, csv_pending)"
            " values (?, ?, ?, ?, ?, ?, 0)",
            (
                "2026-12-09T00:15:00+05:30",
                None,
                Step.waiting.value,
                "waiting",
                None,
                "Morning note",
            ),
        )
    # Also verify > 100 entries on one day are returned (cap 2000, not default limit 100).
    clock.set(datetime(2026, 12, 8, 10, 0).astimezone())
    for idx in range(105):
        state.activity.record(None, Step.noticed, "ok", f"Step {idx}")

    day_entries = client.get("/v1/activity", params={"day": "2026-12-08"}).json()
    assert len(day_entries) == 106
    assert day_entries[0]["detail"] == "Late note"
    assert day_entries[1]["detail"] == "Step 104"
    assert day_entries[-1]["detail"] == "Step 0"
    assert all(e["time"].startswith("2026-12-08") for e in day_entries)
    assert client.get("/v1/activity", params={"day": "not-a-date"}).status_code == 422


def test_activity_read_omits_seconds_and_strips_old_rows(client, state, filed_doc, clock):
    from household_vault.activity import Step
    from tests.conftest import csv_rows

    read_entries = [e for e in client.get("/v1/activity").json() if e["step"] == "read"]
    assert read_entries
    assert all(" in " not in e["detail"] for e in read_entries)

    # Older stored rows keep seconds in DB and CSV, while the API strips trailing " in <number> s".
    with state.store.lock:
        state.store.conn.execute(
            "insert into activity (time, item_id, step, outcome, file, detail, csv_pending)"
            " values (?, ?, ?, ?, ?, ?, 1)",
            (
                clock().isoformat(timespec="seconds"),
                filed_doc.item_id,
                Step.read.value,
                "health_policy",
                filed_doc.rel_path,
                "Read as Health policy in 12.3 s",
            ),
        )
    state.activity.backfill_csv()
    rows = csv_rows(state.vault, f"_system/log/{clock():%Y-%m}.csv")
    assert any(r[4] == "Read as Health policy in 12.3 s" for r in rows[1:])

    api_rows = client.get("/v1/activity").json()
    assert api_rows[0]["detail"] == "Read as Health policy"


def test_progress(client, state, filed_doc):
    body = client.get("/v1/inbox/progress").json()
    assert body["waiting"] == 0 and body["total_in_batch"] == 1 and body["done_in_batch"] == 1


def test_answering_through_the_api_files_it(client, state, outsider_prescription):
    state.worker.drain()
    (item,) = client.get("/v1/needs-a-look").json()
    assert item["question"]["answer_kind"] == "person"
    r = client.post(f"/v1/needs-a-look/{item['id']}/answer", json={"kind": "person", "value": "p2"})
    assert r.status_code == 200
    state.worker.drain()
    assert client.get("/v1/needs-a-look").json() == []


def test_a_question_keeps_the_time_it_was_asked_when_the_family_changes(
    client, state, clock, outsider_prescription
):  # ctx-14: adding someone rewrites the choices, and the paper looked newly arrived
    (before,) = client.get("/v1/needs-a-look").json()
    clock.advance(15 * 86_400)
    state.store.set_setting(PASSWORD_KEY, hash_password("correct horse battery"))
    body = {"name": "Meera Rao", "aliases": [], "password": "correct horse battery"}
    assert client.post("/v1/people", json=body).status_code == 201
    (after,) = client.get("/v1/needs-a-look").json()
    assert "Meera Rao" in [o["label"] for o in after["question"]["options"]]
    assert after["since"] == before["since"]


def test_a_paper_asked_about_again_waits_from_the_new_question(
    client, state, clock, outsider_prescription
):
    (before,) = client.get("/v1/needs-a-look").json()
    clock.advance(2 * 86_400)
    state.store.requeue(before["id"], "refile", from_states=["asked"])
    state.worker.drain()
    (after,) = client.get("/v1/needs-a-look").json()
    waited = datetime.fromisoformat(after["since"]) - datetime.fromisoformat(before["since"])
    assert waited == timedelta(days=2)


def test_answer_many_names_the_files_that_were_refused(client, state, outsider_prescription):
    r = client.post(
        "/v1/needs-a-look/answer-many",
        json={"item_ids": [outsider_prescription.id, 9999], "value": "p2"},
    )
    assert r.status_code == 409
    assert r.json()["refused"] == {"9999": "That file is not in the list any more"}
    assert r.json()["answered"] == [outsider_prescription.id]


def test_an_answer_the_actions_refuse_is_a_409_with_their_words(client, outsider_prescription):
    r = client.post(
        f"/v1/needs-a-look/{outsider_prescription.id}/answer",
        json={"kind": "person", "value": "p99"},
    )
    assert r.status_code == 409 and r.json()["detail"] == "That person is not in the household"


def test_an_unknown_item_is_a_404(client):
    assert (
        client.post("/v1/needs-a-look/999/answer", json={"kind": "retry", "value": ""}).status_code
        == 404
    )
    assert client.post("/v1/needs-a-look/999/undo").status_code == 404
    assert client.post("/v1/items/999/retry").status_code == 404
    assert client.get("/v1/items/999/file").status_code == 404
    assert client.get("/v1/documents/nope").status_code == 404
    assert client.post("/v1/documents/nope/undo").status_code == 404
    unlock = {"password": "x", "save": False}
    assert client.post("/v1/needs-a-look/999/unlock", json=unlock).status_code == 404


def test_the_other_copy_text_is_checked_live(client, state, filed_doc, duplicate_item):
    state.vault.mkdirs("Moved")
    original = next(d for d in state.store.documents_of_type(DocType.tax_invoice))
    (item,) = client.get("/v1/needs-a-look").json()
    assert original.rel_path in item["question"]["text"]
    state.vault.move(original.rel_path, "Moved/invoice.pdf")
    (item,) = client.get("/v1/needs-a-look").json()
    assert original.rel_path not in item["question"]["text"]
    assert "no longer there" in item["question"]["text"]
    assert [o["value"] for o in item["question"]["options"]] == ["keep_both"]
    r = client.post(
        f"/v1/needs-a-look/{item['id']}/answer", json={"kind": "copy", "value": "discard"}
    )
    assert r.status_code == 409 and "Nothing was deleted" in r.json()["detail"]


def test_needs_a_look_carries_paper_and_short(client, state, duplicate_item):
    state.engines.models.patch = {"patient": "Anita Sharma"}
    drop(state.vault, "rx.pdf", fileable(DocType.prescription).data)
    drop(state.vault, "empty.pdf", b"")
    state.worker.drain()
    all_asked = state.store.items(["asked"])
    rx = next(i for i in all_asked if i.original_name == "rx.pdf")
    empty = next(i for i in all_asked if i.original_name == "empty.pdf")

    items = {item["id"]: item for item in client.get("/v1/needs-a-look").json()}
    assert items[rx.id]["paper"] == "Prescription"
    assert items[rx.id]["question"]["short"] == "Whose is it?"
    assert items[duplicate_item.id]["paper"] is None
    assert items[duplicate_item.id]["question"]["short"] == "A copy: keep both?"
    assert items[empty.id]["paper"] is None
    assert items[empty.id]["question"]["short"] == "Cannot read this file"

    state.store.update_item(rx.id, overrides={"doc_type": "health_policy"})
    items_answered = {item["id"]: item for item in client.get("/v1/needs-a-look").json()}
    assert items_answered[rx.id]["paper"] == "Health policy"

    state.store.update_item(rx.id, overrides={"doc_type": "other"})
    items_other = {item["id"]: item for item in client.get("/v1/needs-a-look").json()}
    assert items_other[rx.id]["paper"] is None

    state.store.update_item(rx.id, overrides={"doc_type": "prescription"})
    asked_type = {
        "reason": "type_unsure",
        "text": "What kind of document is this?",
        "answer_kind": "type",
        "options": [],
    }
    state.store.update_item(rx.id, question=asked_type)
    items_type = {item["id"]: item for item in client.get("/v1/needs-a-look").json()}
    assert items_type[rx.id]["paper"] is None
    assert items_type[rx.id]["question"]["short"] == "What kind of paper?"

    original = next(d for d in state.store.documents_of_type(DocType.tax_invoice))
    state.vault.mkdirs("Moved")
    state.vault.move(original.rel_path, "Moved/invoice.pdf")
    items_gone = {item["id"]: item for item in client.get("/v1/needs-a-look").json()}
    assert items_gone[duplicate_item.id]["question"]["short"] == "The other copy is gone"


def test_discarding_a_duplicate_needs_no_confirmation(client, state, duplicate_item):
    r = client.post(
        f"/v1/needs-a-look/{duplicate_item.id}/answer", json={"kind": "copy", "value": "discard"}
    )
    assert r.status_code == 200
    assert state.store.item(duplicate_item.id).state == "discarded"


def test_discarding_the_only_copy_needs_the_confirm_flag(client, state):
    drop(state.vault, "empty.pdf", b"")
    state.worker.drain()
    (item,) = state.store.items(["asked"])
    body = {"kind": "discard", "value": "discard"}
    r = client.post(f"/v1/needs-a-look/{item.id}/answer", json=body)
    assert r.status_code == 409 and "only copy" in r.json()["detail"]
    assert state.vault.exists(item.rel_path) and state.store.item(item.id).state == "asked"
    r = client.post(f"/v1/needs-a-look/{item.id}/answer", json={**body, "confirm": True})
    assert r.status_code == 200 and not state.vault.exists(item.rel_path)


def test_every_waiting_question_offers_discard(client, state, duplicate_item):
    state.engines.models.patch = {"patient": "Anita Sharma"}
    drop(state.vault, "rx.pdf", fileable(DocType.prescription).data)
    drop(state.vault, "locked.pdf", fileable(DocType.health_policy, variant="locked").data)
    state.worker.drain()
    asked = {i.id for i in state.store.items(["asked"])}
    offered = {e["item_id"]: e["actions"] for e in client.get("/v1/activity").json()}
    newest = {i: a for i, a in offered.items() if i in asked and a}
    assert len(asked) == 3 and all(a.count("discard") == 1 for a in newest.values())


def test_discarding_from_any_question_needs_the_confirm_flag(client, state, locked_item):
    body = {"kind": "discard", "value": "discard"}
    r = client.post(f"/v1/needs-a-look/{locked_item.id}/answer", json=body)
    assert r.status_code == 409 and "only copy" in r.json()["detail"]
    r = client.post(f"/v1/needs-a-look/{locked_item.id}/answer", json={**body, "confirm": True})
    assert r.status_code == 200 and not state.vault.exists(locked_item.rel_path)


def test_discarding_a_copy_whose_other_is_gone_needs_the_confirm_flag(
    client, state, duplicate_item
):
    (filed,) = state.store.documents_of_type(DocType.tax_invoice)
    state.vault.unlink(filed.rel_path)
    body = {"kind": "discard", "value": "discard"}
    url = f"/v1/needs-a-look/{duplicate_item.id}/answer"
    r = client.post(url, json=body)
    assert r.status_code == 409 and "only copy" in r.json()["detail"]
    assert client.post(url, json={**body, "confirm": True}).status_code == 200


def test_an_old_copy_question_never_deletes_the_only_copy(client, state, locked_item):
    """One phone still shows "a copy?" while the paper asks something else by now."""
    body = {"kind": "copy", "value": "discard"}
    r = client.post(f"/v1/needs-a-look/{locked_item.id}/answer", json=body)
    assert r.status_code == 409 and "Look at it again" in r.json()["detail"]
    assert state.vault.exists(locked_item.rel_path)
    assert state.store.item(locked_item.id).state == "asked"


def test_retry_and_undo_of_a_question(client, state):
    drop(state.vault, "empty.pdf", b"")
    state.worker.drain()
    (item,) = state.store.items(["asked"])
    r = client.post(f"/v1/needs-a-look/{item.id}/undo")
    assert r.status_code == 200 and state.store.item(item.id).state == "held"
    assert client.post(f"/v1/items/{item.id}/retry").status_code == 200
    assert client.post(f"/v1/items/{item.id}/retry").status_code == 409


def test_undo_conflict_when_the_file_moved(client, state, filed_doc):  # Review Focus 8
    state.vault.mkdirs("Elsewhere")
    state.vault.move(filed_doc.rel_path, "Elsewhere/policy.pdf")
    r = client.post(f"/v1/documents/{filed_doc.id}/undo")
    assert r.status_code == 409 and "no longer at" in r.json()["detail"]


def test_undo_puts_a_filed_document_back(client, state, filed_doc):
    assert client.post(f"/v1/documents/{filed_doc.id}/undo").status_code == 200
    assert state.store.items(["held"])


def test_undo_when_the_vault_or_the_folder_went_away_says_so_plainly(client, state, monkeypatch):
    from household_vault.filing.filer import TargetGone
    from household_vault.vaultroot import VaultGone

    def gone(doc_id):
        raise VaultGone("Ravi Kumar Rao/secret-name.pdf")

    monkeypatch.setattr(state.actions, "undo_document", gone)
    state.store.conn.execute("select 1")
    drop(state.vault, "w.pdf", fileable(DocType.warranty_card).data)
    state.worker.drain()
    (doc,) = state.store.documents_of_type(DocType.warranty_card)
    r = client.post(f"/v1/documents/{doc.id}/undo")
    assert r.status_code == 409 and "secret-name" not in r.text and "no longer there" in r.text

    def target(doc_id):
        raise TargetGone("x")

    monkeypatch.setattr(state.actions, "undo_document", target)
    r = client.post(f"/v1/documents/{doc.id}/undo")
    assert r.status_code == 409 and "folder" in r.json()["detail"]


def test_a_document_and_its_file(client, state, filed_doc):
    record = client.get(f"/v1/documents/{filed_doc.id}").json()
    assert record["id"] == filed_doc.id and record["rel_path"] == filed_doc.rel_path
    assert "lines" not in record and "secret_ref" not in record
    r = client.get(f"/v1/documents/{filed_doc.id}/file")
    assert r.status_code == 200 and r.content == state.vault.read_bytes(filed_doc.rel_path)
    assert r.headers["content-type"] == "application/pdf"
    assert r.headers["x-content-type-options"] == "nosniff"


def test_an_item_file_is_served_from_where_it_waits(client, state, outsider_prescription):
    r = client.get(f"/v1/items/{outsider_prescription.id}/file")
    assert r.status_code == 200 and r.content.startswith(b"%PDF")


def test_files_outside_the_vault_are_never_served(client, state, filed_doc):
    state.store.conn.execute(
        "update documents set rel_path = '../outside.pdf' where id = ?", (filed_doc.id,)
    )
    assert client.get(f"/v1/documents/{filed_doc.id}/file").status_code == 404


def test_a_file_that_vanished_is_a_404(client, state, filed_doc):
    state.vault.unlink(filed_doc.rel_path)
    assert client.get(f"/v1/documents/{filed_doc.id}/file").status_code == 404


def test_card_upload_needs_the_master_password(client, photo):
    assert client.post("/v1/cards", files={"front": ("f.jpg", b"x")}).status_code == 422
    r = client.post(
        "/v1/cards", files={"front": ("f.jpg", photo)}, data={"master_password": "wrong"}
    )
    assert r.status_code == 423


def test_a_card_upload_over_the_limit_is_a_413(client):
    big = b"\0" * (MAX_UPLOAD_BYTES + 1)
    r = client.post(
        "/v1/cards", files={"front": ("f.jpg", big)}, data={"master_password": MASTER_PASSWORD}
    )
    assert r.status_code == 413


def test_uploads_stay_in_memory_not_in_a_temporary_file(client):
    # A part can be as large as the body the limit lets through, so no part can roll over to disk.
    assert MultiPartParser.spool_max_size >= _MAX_BODY_BYTES >= MAX_UPLOAD_BYTES


def test_the_secrets_store_is_created_then_unlocked(client, state):
    assert client.post("/v1/secrets/unlock", json={"master_password": "x"}).status_code == 423
    r = client.post("/v1/secrets/create", json={"master_password": MASTER_PASSWORD})
    assert r.status_code == 200 and state.vault.exists(SECRETS_FILE)
    state.gate.lock()
    bad = client.post("/v1/secrets/unlock", json={"master_password": "wrong"})
    assert bad.status_code == 423 and MASTER_PASSWORD not in bad.text
    assert (
        client.post("/v1/secrets/unlock", json={"master_password": MASTER_PASSWORD}).status_code
        == 200
    )
    again = client.post("/v1/secrets/create", json={"master_password": MASTER_PASSWORD})
    assert again.status_code == 409


@pytest.mark.parametrize(
    "name",
    [
        "Secrets (1).kdbx",
        ".Secrets.kdbx.tmp",
        "Secrets.kdbx.partial",
        "Secrets.kdbx (conflict)",
        "Copy of Secrets.kdbx",
        "Secrets.kdbx.crdownload",
        "Secrets.kdbx.gstmp",
        "Secrets.kdbx (1)",
        ".~lock.Secrets.kdbx#",
    ],
)
def test_creating_the_secrets_file_waits_while_drive_is_still_syncing(client, state, name):
    state.vault.write_atomic(name, b"partial")
    r = client.post("/v1/secrets/create", json={"master_password": MASTER_PASSWORD})
    assert r.status_code == 409 and "syncing" in r.json()["detail"]
    assert not state.vault.exists(SECRETS_FILE)


def test_creating_the_secrets_file_is_refused_when_filed_cards_need_the_old_one(client, state):
    state.store.conn.execute("pragma foreign_keys = off")
    state.store.conn.execute(
        "insert into documents (id, item_id, doc_type, owner, area, rel_path, sha256, doc_date,"
        " date_source, description, fields, issues, secret_ref, created_at)"
        " values ('d1', 1, 'card_front', 'p1', 'finance', 'x/y.jpg', ?, '2026-11-01', 'received',"
        " 'Card', '{}', '{}', 'entry-1', '2026-11-01T00:00:00+00:00')",
        ("a" * 64,),
    )
    r = client.post("/v1/secrets/create", json={"master_password": MASTER_PASSWORD})
    assert r.status_code == 409 and "Restore" in r.json()["detail"]
    assert not state.vault.exists(SECRETS_FILE)


def test_passwords_never_reach_the_log(client, state, locked_item, settings):
    wrong = "-".join(["pw", "synthetic", "123"])  # built here so a secrets scanner has no literal
    client.post(
        f"/v1/needs-a-look/{locked_item.id}/unlock", json={"password": wrong, "save": False}
    )
    assert wrong not in (settings.log_dir / "vault.log").read_text()


def test_a_bad_request_does_not_echo_what_was_sent(client):
    r = client.post("/v1/secrets/unlock", json={"master_password": 5, "x": "pw-echo-me"})
    assert r.status_code == 422 and "pw-echo-me" not in r.text


def test_an_unexpected_failure_is_a_fixed_message(state, monkeypatch):
    monkeypatch.setitem(ROUTES, "POST /boom", "open")
    app = create_app(state, start_worker=False)

    @app.get("/boom")
    def boom() -> None:
        raise RuntimeError("document text 4111111111111111")

    @app.post("/boom")
    def boom_write() -> None:
        raise RuntimeError("document text 4111111111111111")

    http = TestClient(app, raise_server_exceptions=False, base_url="http://localhost")
    r = http.get("/boom")
    assert r.status_code == 500 and "4111" not in r.text
    assert r.json() == {"detail": "This could not be read."}  # a read changed nothing to report
    r = http.post("/boom")
    assert r.status_code == 500 and "4111" not in r.text
    assert r.json() == {"detail": "Something went wrong. Nothing was changed."}


def test_a_failed_search_post_is_a_failed_read(state, monkeypatch):
    """`/v1/search/list` and `/v1/search` are POSTs that only read, so their failure is a read's."""
    app = create_app(state, start_worker=False)

    def boom(*_args, **_kwargs):
        raise RuntimeError("document text 4111111111111111")

    monkeypatch.setattr(state.searcher, "list", boom)
    monkeypatch.setattr(state.searcher, "quick", boom)
    http = TestClient(app, raise_server_exceptions=False, base_url="http://localhost")
    empty = {"intent": "list", "people": [], "types": [], "areas": [], "unread": [], "words": ""}
    r = http.post("/v1/search/list", json={"query": empty})
    assert r.status_code == 500 and r.json() == {"detail": "This could not be read."}
    r = http.post("/v1/search", json={"prompt": "policy"})
    assert r.status_code == 500 and r.json() == {"detail": "This could not be read."}


def test_the_emergency_sheet(client):
    r = client.get("/v1/emergency-sheet")
    assert r.status_code == 200 and "Master password:" in r.text
    assert r.headers["content-type"].startswith("text/html")


def test_the_worker_runs_with_the_app_and_stops_with_it(state, monkeypatch):
    seen = {}

    def fake_run_forever(stop):
        seen["stop"] = stop
        stop.wait(5)

    monkeypatch.setattr(state.worker, "run_forever", fake_run_forever)
    with TestClient(create_app(state), base_url="http://localhost"):
        assert not seen["stop"].is_set()
    assert seen["stop"].is_set()


def test_the_log_redacts_card_numbers(settings):
    configure(settings.log_dir)
    logging.getLogger("household_vault").warning("read 4111111111111111")
    assert "4111111111111111" not in (settings.log_dir / "vault.log").read_text()


def test_a_logged_exception_leaves_no_card_data(settings):
    configure(settings.log_dir)
    try:
        raise ValueError("card 4111111111111111")
    except ValueError:
        logging.getLogger("household_vault").warning("failed", exc_info=True)
    text = (settings.log_dir / "vault.log").read_text()
    assert "4111111111111111" not in text and "ValueError" in text and "Traceback" not in text


def test_configure_twice_does_not_double_the_lines(settings):
    configure(settings.log_dir)
    configure(settings.log_dir)
    logging.getLogger("household_vault").warning("once only")
    assert (settings.log_dir / "vault.log").read_text().count("once only") == 1


def test_start_up_writes_the_activity_rows_a_failed_csv_write_left_behind(
    settings, tmp_path, clock
):
    s = build_app_state(settings, clock=clock)
    s.store.conn.execute(
        "insert into activity (time, item_id, step, outcome, file, detail, csv_pending)"
        " values (?, null, 'noticed', 'new', null, 'left behind', 1)",
        (clock().isoformat(),),
    )
    s.store.conn.close()
    again = build_app_state(settings, clock=clock)
    month = f"{clock():%Y-%m}"
    assert "left behind" in again.vault.read_bytes(f"_system/log/{month}.csv").decode()
    again.store.conn.close()


def test_one_gate_is_shared(state):
    assert state.actions.gate is state.gate and state.cards.gate is state.gate
    for rel in ("Inbox", "Needs a look", "_system/records", "_system/log", "_system/backup"):
        assert state.vault.exists(rel)
    assert date.today()  # the clock fixture drives the rest


def test_the_database_stays_outside_the_vault(state):
    assert not str(state.settings.db_path).startswith(str(state.vault.root))
    assert isinstance(state, AppState) and isinstance(Path(state.settings.db_path), Path)


def test_a_name_that_points_here_from_another_site_is_refused(state):
    app = create_app(state, start_worker=False)
    assert TestClient(app, base_url="http://evil.example").get("/healthz").status_code == 400
    assert TestClient(app, base_url="http://localhost:8710").get("/healthz").status_code == 200
    assert TestClient(app, base_url="http://localhost").get("/docs").status_code == 404


def test_any_host_is_served_when_the_stand_in_reader_binds_all_addresses(state):
    open_settings = state.settings.model_copy(update={"host": "0.0.0.0"})
    state.settings = open_settings
    app = create_app(state, start_worker=False)
    assert TestClient(app, base_url="http://vault.test").get("/healthz").status_code == 200


def test_a_plain_file_with_secrets_in_its_name_does_not_block_creating(client, state):
    state.vault.write_atomic("Secrets to sort.docx", b"x")
    r = client.post("/v1/secrets/create", json={"master_password": MASTER_PASSWORD})
    assert r.status_code == 200


@pytest.mark.parametrize("name", [".tmp.drivedownload", ".tmp.driveupload"])
def test_a_busy_drive_cache_folder_blocks_creating(client, state, name):
    state.vault.mkdirs(name)
    assert (
        client.post("/v1/secrets/create", json={"master_password": MASTER_PASSWORD}).status_code
        == 200
    )  # empty: nothing is on its way
    state.gate.lock()
    state.vault.unlink(SECRETS_FILE)
    state.vault.write_atomic(f"{name}/part", b"1")
    r = client.post("/v1/secrets/create", json={"master_password": MASTER_PASSWORD})
    assert r.status_code == 409 and "syncing" in r.json()["detail"]


@pytest.mark.parametrize("rel", ["Secrets.kdbx", "_system/log/2026-11.csv", "Home/old.KDBX"])
def test_the_secrets_file_and_system_files_are_never_served(client, state, filed_doc, rel):
    state.vault.write_atomic(rel, b"private bytes")  # a real file, so only the rule refuses it
    state.store.conn.execute("update documents set rel_path = ? where id = ?", (rel, filed_doc.id))
    assert client.get(f"/v1/documents/{filed_doc.id}/file").status_code == 404


def test_served_files_carry_a_sandboxing_policy(client, filed_doc):
    r = client.get(f"/v1/documents/{filed_doc.id}/file")
    assert r.headers["content-security-policy"] == "sandbox; default-src 'none'"


def test_a_post_from_another_site_is_refused(client, state, outsider_prescription):
    url = f"/v1/items/{outsider_prescription.id}/retry"
    r = client.post(url, headers={"Origin": "https://evil.example"})
    assert (
        r.status_code == 403
        and r.json()["detail"] == "Requests from another site are not accepted."
    )
    assert client.post(url, headers={"Origin": "null"}).status_code == 403
    assert client.post(url, headers={"Origin": "http://localhost"}).status_code == 200
    assert client.get("/healthz", headers={"Origin": "https://evil.example"}).status_code == 200


def test_testserver_is_not_an_allowed_host(state):
    assert TestClient(create_app(state, start_worker=False)).get("/healthz").status_code == 400


def _multipart(parts: list[tuple[str, bytes]]) -> tuple[bytes, dict[str, str]]:
    body = b""
    for name, data in parts:
        filename = '; filename="f.bin"' if name != "master_password" else ""
        body += f'--B\r\nContent-Disposition: form-data; name="{name}"{filename}\r\n\r\n'.encode()
        body += data + b"\r\n"
    return body + b"--B--\r\n", {"content-type": "multipart/form-data; boundary=B"}


def test_extra_file_parts_are_refused(client):
    parts = [(f"junk{i}", b"\0" * 1024) for i in range(8)]
    body, headers = _multipart([("master_password", b"x"), *parts, ("front", b"x")])
    r = client.post("/v1/cards", content=body, headers=headers)
    assert r.status_code == 400
    body, headers = _multipart([("master_password", b"x"), ("front", b"x"), ("extra", b"x")])
    assert client.post("/v1/cards", content=body, headers=headers).status_code == 422


def _drive(app, chunks, headers=()):
    """Run the ASGI app on a body arriving in chunks (no Content-Length). Returns the status
    and how many chunks were asked for."""
    import asyncio

    served = {"n": 0}
    sent: list[dict] = []
    queue = list(chunks)

    async def receive():
        if not queue:
            return {"type": "http.disconnect"}
        served["n"] += 1
        return {"type": "http.request", "body": queue.pop(0), "more_body": bool(queue)}

    async def send(message):
        sent.append(message)

    scope = {
        "type": "http",
        "method": "POST",
        "path": "/v1/cards",
        "raw_path": b"/v1/cards",
        "query_string": b"",
        "headers": [
            (b"host", b"localhost"),
            (b"content-type", b"multipart/form-data; boundary=B"),
            *headers,
        ],
        "scheme": "http",
        "server": ("localhost", 8710),
        "client": ("127.0.0.1", 1),
        "http_version": "1.1",
    }
    asyncio.run(app(scope, receive, send))
    status = next(m["status"] for m in sent if m["type"] == "http.response.start")
    return status, served["n"]


def test_a_chunked_body_over_the_limit_is_stopped_early(state):
    from household_vault.api.app import _MAX_BODY_BYTES

    head = b'--B\r\nContent-Disposition: form-data; name="front"; filename="f.jpg"\r\n\r\n'
    chunk = b"\0" * (1 << 20)
    total = _MAX_BODY_BYTES // len(chunk) + 40
    status, asked = _drive(create_app(state, start_worker=False), [head] + [chunk] * total)
    assert status == 413
    assert asked <= _MAX_BODY_BYTES // len(chunk) + 2  # it did not read the rest


def _Pages(ocr):
    from household_vault.reading.engines import VisionPageReader

    return VisionPageReader(ocr)


def test_a_card_document_never_returns_a_long_digit_run(settings, tmp_path, clock, photo):
    import json
    import re

    from tests.fakes import FakeModels, FakeOcr

    people = tmp_path / "household.json"
    people.write_text(HOUSEHOLD.model_dump_json())
    ready = settings.model_copy(update={"household_path": people, "settle_seconds": 0.0})
    number = "4111 1111 1111 1111"
    fill = json.dumps(
        {
            "bank": "Deccan Trust Bank",
            "card_name": number,
            "holder": "Ravi Kumar Rao",
            "last4": number,
            "statement_date": "2026-10-01",
        }
    )
    models = FakeModels(type_="card_statement", fill=fill)
    ocr = FakeOcr(text="Card statement Ravi Kumar Rao " + number)
    s = build_app_state(ready, engines=Engines(_Pages(ocr), models), clock=clock)
    try:
        drop(s.vault, "statement.jpg", photo)
        s.worker.drain()
        docs = s.store.documents_of_type(DocType.card_statement)
        assert docs, "the statement should have been filed"
        c = TestClient(create_app(s, start_worker=False), base_url="http://localhost")
        for doc in docs:
            # The document's own id and hash are hex and can hold a long run of digits by chance.
            body = re.sub(r"[0-9a-f]{32,64}", "", c.get(f"/v1/documents/{doc.id}").text)
            assert not re.search(r"\d(?:[ -]?\d){12,18}", body), body
            assert "1111" in body
    finally:
        s.gate.lock()
        s.store.conn.close()


def test_a_waiting_card_items_file_is_not_served(client, state, outsider_prescription):
    item = outsider_prescription
    assert client.get(f"/v1/items/{item.id}/file").status_code == 200  # an ordinary asked item
    state.store.conn.execute(
        "update items set reasons = ? where id = ?", ('["card_unreadable"]', item.id)
    )
    r = client.get(f"/v1/items/{item.id}/file")
    assert r.status_code == 423 and "secrets store" in r.json()["detail"]
    state.store.conn.execute("update items set reasons = '[]' where id = ?", (item.id,))
    assert client.get(f"/v1/items/{item.id}/file").status_code == 200
    state.store.conn.execute("update items set state = 'waiting_secrets' where id = ?", (item.id,))
    assert client.get(f"/v1/items/{item.id}/file").status_code == 423


def test_an_item_typed_card_front_is_not_served(client, state, outsider_prescription):
    item = outsider_prescription
    state.store.conn.execute(
        "update items set overrides = ? where id = ?", ('{"doc_type": "card_front"}', item.id)
    )
    assert client.get(f"/v1/items/{item.id}/file").status_code == 423
    state.store.conn.execute("update items set overrides = '{}' where id = ?", (item.id,))
    reading = dict(item.reading or {}, doc_type="card_front")
    state.store.conn.execute(
        "update items set reading = ? where id = ?", (json.dumps(reading), item.id)
    )
    assert client.get(f"/v1/items/{item.id}/file").status_code == 423


def test_a_malformed_origin_is_refused_not_a_server_error(client, state, outsider_prescription):
    url = f"/v1/items/{outsider_prescription.id}/retry"
    r = client.post(url, headers={"Origin": "http://[abc"})
    assert r.status_code == 403


def _a_card_item(state, sha, st="filed"):
    item = state.store.add_item(sha, "card.jpg", None, state.worker.clock())
    state.store.update_item(item.id, state=st, reading={"doc_type": "card_front"})
    return item


def test_a_copy_of_a_card_photo_stays_protected_after_the_original_is_filed(client, state):
    _a_card_item(state, "c" * 64, "filed")
    copy = state.store.add_item("c" * 64, "copy.jpg", "Inbox/copy.jpg", state.worker.clock())
    state.store.update_item(copy.id, state="asked", reasons=[Reason.duplicate])
    assert client.get(f"/v1/items/{copy.id}/file").status_code == 423
    r = client.post(
        f"/v1/needs-a-look/{copy.id}/answer", json={"kind": "type", "value": "tax_invoice"}
    )
    assert r.status_code == 409


def test_the_document_file_of_a_card_photo_is_refused(client, state, filed_doc):
    assert client.get(f"/v1/documents/{filed_doc.id}/file").status_code == 200
    _a_card_item(state, filed_doc.sha256, "discarded")  # these bytes were once a card photo
    r = client.get(f"/v1/documents/{filed_doc.id}/file")
    assert r.status_code == 423 and "secrets store" in r.json()["detail"]


def test_the_filer_will_not_file_or_move_a_card_photo(client, state):
    from datetime import date

    from household_vault.filing.decide import Decision
    from household_vault.filing.filer import CardPhotoError
    from household_vault.filing.questions import question_for
    from household_vault.reading.pipeline import Reading

    _a_card_item(state, "d" * 64, "gone")
    path = "Inbox/raw.jpg"
    state.vault.write_atomic(path, b"raw card bytes")
    item = state.store.add_item("d" * 64, "raw.jpg", path, state.worker.clock())
    state.store.update_item(item.id, state="queued", kind="jpeg")
    item = state.store.item(item.id)
    reading = Reading(pages=[], english_letters=0)
    decision = Decision(
        "file", [], "p1", [], None, "Home", date(2026, 1, 1), "document", "x", None, {}, None
    )
    with pytest.raises(CardPhotoError):
        state.filer.file(item, reading, decision)
    question = question_for([Reason.person_unknown], None, state.filer.household, {})
    moved = state.filer.to_needs_a_look(item, [Reason.person_unknown], question, None)
    assert moved.rel_path == path and state.vault.exists(path)  # asked where it is
    assert moved.overrides.get("was_card") is True  # and the copy is marked for good


def test_the_worker_asks_about_raw_card_bytes_in_place(settings, tmp_path, clock, photo):
    import hashlib
    import json

    from household_vault.reading.engines import VisionPageReader
    from tests.fakes import FakeModels, FakeOcr

    people = tmp_path / "household.json"
    people.write_text(HOUSEHOLD.model_dump_json())
    ready = settings.model_copy(update={"household_path": people, "settle_seconds": 0.0})
    fill = json.dumps({"seller": "Deccan", "invoice_date": "2026-11-01"})
    models = FakeModels("tax_invoice", fill)
    s = build_app_state(
        ready,
        engines=Engines(VisionPageReader(FakeOcr(text="Tax invoice Ravi Kumar Rao")), models),
        clock=clock,
    )
    try:
        _a_card_item(s, hashlib.sha256(photo).hexdigest(), "discarded")
        drop(s.vault, "raw.jpg", photo)
        s.worker.drain()
        (item,) = s.store.items(["asked"])
        assert item.rel_path == "Inbox/raw.jpg" and s.vault.list_dir("Needs a look") == []
        assert s.store.documents_of_type(DocType.tax_invoice) == []
    finally:
        s.gate.lock()
        s.store.conn.close()


# Every API route and every filer entry, and what it does with a file's raw bytes. A new one that
# is not listed here fails the test below until it is classified (and, if it returns, moves or
# writes raw bytes, gated by `is_card_photo`).
_ROUTES_WITH_BYTES = {
    ("GET", "/v1/documents/{doc_id}/file"): "document_file refuses a card sha",
    ("GET", "/v1/items/{item_id}/file"): "item_file refuses a card item or sha",
    ("GET", "/v1/documents/{doc_id}/pages/{page}.png"): "draws the filed copy; refuses a card sha",
    ("GET", "/v1/items/{item_id}/pages/{page}.png"): "draws the file; refuses a card item or sha",
}
_ROUTES_WITHOUT_BYTES = {
    ("GET", "/healthz"), ("GET", "/v1/activity"), ("GET", "/v1/activity/days"),
    ("GET", "/v1/inbox/progress"),
    ("GET", "/v1/needs-a-look"), ("POST", "/v1/needs-a-look/answer-many"),
    ("POST", "/v1/needs-a-look/{item_id}/answer"), ("POST", "/v1/needs-a-look/{item_id}/unlock"),
    ("POST", "/v1/needs-a-look/{item_id}/undo"), ("POST", "/v1/documents/{doc_id}/undo"),
    ("POST", "/v1/items/{item_id}/retry"), ("GET", "/v1/documents/{doc_id}"),
    ("POST", "/v1/cards"), ("POST", "/v1/secrets/create"), ("POST", "/v1/secrets/unlock"),
    ("GET", "/v1/secrets/status"),
    ("GET", "/v1/emergency-sheet"), ("POST", "/v1/search"), ("POST", "/v1/search/list"),
    ("GET", "/v1/people"), ("POST", "/v1/people"), ("PATCH", "/v1/people/{person_id}"),
    ("DELETE", "/v1/people/{person_id}"), ("POST", "/v1/people/{person_id}/move-papers"),
    ("GET", "/v1/documents/{doc_id}/pages/{page}/lines"),
    ("GET", "/v1/items/{item_id}/pages/{page}/lines"), ("POST", "/v1/documents/{doc_id}/reveal"),
    ("POST", "/v1/documents/{doc_id}/secret"),
    ("GET", "/v1/documents/{doc_id}/notes"), ("PUT", "/v1/documents/{doc_id}/notes"),
    ("GET", "/v1/coming-up"), ("POST", "/v1/reminders/{key}/done"),
    ("POST", "/v1/reminders/{key}/snooze"), ("DELETE", "/v1/reminders/{key}/state"),
    ("POST", "/v1/reminders"), ("DELETE", "/v1/reminders/custom/{reminder_id}"),
    ("GET", "/v1/settings/reminders"), ("PUT", "/v1/settings/reminders"),
    ("GET", "/v1/people/{person_id}/what-we-have"), ("GET", "/v1/settings/checklist"),
    ("POST", "/v1/people/{person_id}/what-we-have/reveal"),  # the summary PDF
    ("PUT", "/v1/settings/checklist"), ("GET", "/v1/settings/summary"),
    ("PUT", "/v1/settings/summary"),
    ("POST", "/v1/session"), ("GET", "/v1/session"), ("DELETE", "/v1/session"),
    ("GET", "/v1/devices"), ("PATCH", "/v1/devices/{device_id}"),
    ("PUT", "/v1/devices/{device_id}/person"), ("POST", "/v1/documents/{doc_id}/remove"),
    ("DELETE", "/v1/devices/{device_id}"), ("GET", "/v1/serve-check"),
    ("GET", "/v1/google-calendar"),
    ("POST", "/v1/documents/{doc_id}/retype"), ("GET", "/v1/documents/{doc_id}/retype"),
    ("DELETE", "/v1/documents/{doc_id}/retype"), ("POST", "/v1/documents/{doc_id}/move"),
    ("POST", "/v1/papers"), ("GET", "/v1/papers"), ("GET", "/v1/papers/recent"),
    ("POST", "/v1/calendar-links"), ("GET", "/v1/calendar-links/earlier"),
    ("DELETE", "/v1/calendar-links/{token_hash}"), ("GET", "/cal/{token}.ics"),
    ("GET", "/v1/push/key"), ("PUT", "/v1/push/subscription"),
    ("DELETE", "/v1/push/subscription"),
    ("GET", "/v1/visits"),
    ("GET", "/v1/visits/{doc_id}"), ("PUT", "/v1/visits/{doc_id}/lines/{key}"),
    ("POST", "/v1/visits/{doc_id}/lines"),
    ("PUT", "/v1/visits/{doc_id}/prescription"), ("PUT", "/v1/visits/{doc_id}/day"),
    ("POST", "/v1/visits/{doc_id}/hear-again"), ("POST", "/v1/visits/{doc_id}/confirm"),
}  # fmt: skip
_FRAMEWORK_PATHS = {"/openapi.json", "/docs", "/docs/oauth2-redirect", "/redoc"}
_FILER_ENTRIES = {
    "file": "gated: CardPhotoError for a card sha",
    "file_new": (
        "files made bytes (masked card copy, joined non-card PDF, or staged PDF); card safety "
        "for staged papers rests on the card branch and is_card_photo before joining"
    ),
    "to_needs_a_look": "gated: a card photo stays where it is",
    "undo": "moves a filed document back to Inbox: the filed copy is masked or not a card",
    "undo_card": "writes the original photo back to Inbox from the secrets store, by design",
    "relocate": "moves a filed document to another folder: the filed copy is masked or not a card",
    "reassign": "changes whose a filed document is, in its record and row: touches no file of it",
    "queue_out_of_place": "queues moves for filed documents, writes no file",
    "on_its_way_to": "reads item rows only",
    "undo_needs_a_look": "moves a Needs a look file back to Inbox; a card photo is never there",
    "clear_card_photo": "removes the Inbox photo, writes nothing",
    "recover": "finishes interrupted moves of files already filed or asked",
    "remove": "moves the filed file (a card's is the masked copy) and its Inbox photo to the trash",
}


def test_every_route_and_filer_entry_is_classified_for_raw_card_bytes(client):
    import inspect

    from fastapi.routing import APIRoute

    from household_vault.filing.filer import Filer

    seen = set()
    for route in client.app.routes:
        if isinstance(route, APIRoute):
            seen |= {(m, route.path) for m in route.methods - {"HEAD", "OPTIONS"}}
        elif getattr(route, "path", "") in _FRAMEWORK_PATHS:
            continue  # FastAPI's own docs and schema routes
        else:  # a plain Route or a Mount (static files) would bypass the gate: refuse any
            seen.add((type(route).__name__, getattr(route, "path", "?")))
    classified = set(_ROUTES_WITH_BYTES) | _ROUTES_WITHOUT_BYTES
    assert seen == classified, (
        f"classify new routes for raw card bytes: {sorted(seen ^ classified)}"
    )
    public = {n for n, f in inspect.getmembers(Filer, inspect.isfunction) if not n.startswith("_")}
    assert public == set(_FILER_ENTRIES), (
        f"classify filer entries: {sorted(public ^ set(_FILER_ENTRIES))}"
    )


def test_file_new_refuses_the_raw_bytes_of_a_card_photo(state):
    from datetime import date

    from household_vault.filing.decide import Decision
    from household_vault.filing.filer import CardPhotoError
    from household_vault.reading.pipeline import Reading

    raw = b"raw card photo bytes"
    _a_card_item(state, hashlib.sha256(raw).hexdigest(), "filed")
    item = state.store.add_item("e" * 64, "x.jpg", None, state.worker.clock())
    reading = Reading(pages=[], english_letters=0)
    decision = Decision(
        "file", [], "p1", [], None, "Home", date(2026, 1, 1), "document", "x", None, {}, None
    )
    with pytest.raises(CardPhotoError):
        state.filer.file_new(item, raw, ".jpg", reading, decision, None)


def test_app_state_wires_one_vector_index_into_the_worker(settings, clock):
    from tests.fakes import FakeEmbedder

    fake = FakeEmbedder()
    s = build_app_state(settings, engines=Engines(TruthPages(), TruthModels()), embedder=fake)
    assert s.vectors.embedder is fake and s.worker.vectors is s.vectors
    # Injected engines mean no real models, so no real embedder either.
    plain = build_app_state(
        settings.model_copy(update={"db_path": settings.db_path.with_name("other.db")}),
        engines=Engines(TruthPages(), TruthModels()),
    )
    assert plain.vectors.embedder is None
    for built in (s, plain):
        built.store.conn.close()
