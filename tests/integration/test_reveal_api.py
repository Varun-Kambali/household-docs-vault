"""Integration tests for card secret reveal (`POST /v1/documents/{doc_id}/secret`)."""

import logging
import sqlite3
from datetime import timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from vault_synth.household import HOUSEHOLD

from household_vault.access.password import PASSWORD_KEY, hash_password
from household_vault.api.access import TOO_MANY
from household_vault.api.app import create_app
from household_vault.app_state import build_app_state
from household_vault.doctypes import DocType
from household_vault.leakscan import scan_outputs
from household_vault.reading.engines import Engines
from household_vault.secrets.reveal import WRONG_MASTER_PASSWORD
from household_vault.secrets.store import SecretsStore
from household_vault.vaultroot import LOGS
from tests.conftest import (
    HOUSEHOLD_PASSWORD,
    MASTER_PASSWORD,
    WRONG_PASSWORD_GUESS,
    item_id,
    row,
)
from tests.fakes import TruthModels, TruthPages

TS = "vault.test.ts.net"
ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel) Chrome/130 Mobile Safari/537.36"
CARD_NUMBER = "4111111111111111"
CARD_EXPIRY = "09/29"
CARD_CVV = "737"
WRONG_MASTER = MASTER_PASSWORD + "-wrong"


@pytest.fixture
def state(settings, tmp_path, clock, fast_hashing):
    people = tmp_path / "household.json"
    people.write_text(HOUSEHOLD.model_dump_json())
    ready = settings.model_copy(
        update={"household_path": people, "settle_seconds": 0.0, "ts_host": TS}
    )
    s = build_app_state(ready, engines=Engines(TruthPages(), TruthModels()), clock=clock)
    s.store.set_setting(PASSWORD_KEY, hash_password(HOUSEHOLD_PASSWORD))
    yield s
    s.gate.lock()
    s.store.conn.close()


@pytest.fixture
def dist(tmp_path) -> Path:
    folder = tmp_path / "dist"
    folder.mkdir()
    (folder / "index.html").write_text("<!doctype html><title>Arca</title>")
    return folder


@pytest.fixture
def app(state, dist):
    return create_app(state, start_worker=False, web_dist=dist)


def phone(app, login="a@x") -> TestClient:
    client = TestClient(
        app,
        base_url=f"https://{TS}",
        headers={"Tailscale-User-Login": login, "User-Agent": ANDROID},
    )
    assert client.post("/v1/session", json={"password": HOUSEHOLD_PASSWORD}).status_code == 200
    return client


def mac(app) -> TestClient:
    return TestClient(app, base_url="http://127.0.0.1")


def _file_card(
    state,
    doc_id: str = "card-1",
    *,
    title: str = "Card - Deccan Trust Bank ending 1111",
    number: str = CARD_NUMBER,
    expiry: str = CARD_EXPIRY,
    cvv: str | None = CARD_CVV,
) -> str:
    store = SecretsStore.create(state.vault, MASTER_PASSWORD)
    ref = store.add_card(title, number, expiry, cvv, "Ravi Kumar Rao", [])
    iid = item_id(state.store)
    state.store.add_document(
        row(
            doc_id,
            item_id=iid,
            doc_type=DocType.card_front,
            area="cards",
            rel_path=f"Ravi Kumar Rao/Cards/{title}.jpg",
            description=title,
            fields={"bank": "Deccan Trust Bank", "last4": "1111"},
            secret_ref=ref,
        ),
        [("p1", "owner")],
        [],
    )
    return doc_id


def test_reveal_reads_once_and_leaves_the_gate_closed(app, state):
    doc_id = _file_card(state)
    assert not state.gate.is_open()

    r = phone(app).post(f"/v1/documents/{doc_id}/secret", json={"master_password": MASTER_PASSWORD})
    assert r.status_code == 200
    assert r.json() == {"number": CARD_NUMBER, "expiry": CARD_EXPIRY, "cvv": CARD_CVV}
    assert r.headers["cache-control"] == "no-store"
    assert r.headers["pragma"] == "no-cache"
    assert not state.gate.is_open()


def test_reveal_never_uses_the_filing_unlock(app, state):
    doc_id = _file_card(state)
    state.gate.unlock(MASTER_PASSWORD)
    assert state.gate.is_open()

    r = phone(app).post(f"/v1/documents/{doc_id}/secret", json={"master_password": WRONG_MASTER})
    assert r.status_code == 403
    assert r.json() == {"detail": WRONG_MASTER_PASSWORD}
    assert WRONG_MASTER_PASSWORD == "That is not the master password."
    assert state.gate.is_open()


def test_reveal_only_for_cards(app, state):
    _file_card(state, "card-1")
    policy_iid = item_id(state.store)
    state.store.add_document(
        row("policy-1", item_id=policy_iid, doc_type=DocType.health_policy),
        [("p1", "owner")],
        [],
    )
    stmt_iid = item_id(state.store)
    state.store.add_document(
        row("stmt-1", item_id=stmt_iid, doc_type=DocType.card_statement, area="cards"),
        [("p1", "owner")],
        [],
    )
    no_ref_iid = item_id(state.store)
    state.store.add_document(
        row(
            "card-no-ref",
            item_id=no_ref_iid,
            doc_type=DocType.card_front,
            area="cards",
            secret_ref=None,
        ),
        [("p1", "owner")],
        [],
    )
    client = phone(app)
    for target in ("policy-1", "stmt-1", "card-no-ref", "does-not-exist"):
        r = client.post(f"/v1/documents/{target}/secret", json={"master_password": MASTER_PASSWORD})
        assert r.status_code == 404
        assert r.json() == {"detail": "That document is not in the vault."}


def test_reveal_is_logged_without_the_value(app, state, clock, caplog):
    caplog.set_level(logging.DEBUG)
    doc_id = _file_card(state)
    client = phone(app)

    from household_vault.activity import Step

    # Record an ordinary activity line so the monthly CSV exists on disk and can be scanned.
    state.activity.record(None, Step.secrets, "unlocked", "Secrets opened")

    # Seed 19 older reveals, then trigger 3 API reveals so we verify newest-first order and cap 20.
    device_id = client.get("/v1/devices").json()[0]["id"]
    for _ in range(19):
        clock.advance(60)
        state.store.record_reveal(doc_id, device_id)
    for _ in range(3):
        clock.advance(60)
        r = client.post(f"/v1/documents/{doc_id}/secret", json={"master_password": MASTER_PASSWORD})
        assert r.status_code == 200

    # A wrong password is also tried so logs / error paths are covered too.
    bad = client.post(f"/v1/documents/{doc_id}/secret", json={"master_password": WRONG_MASTER})
    assert bad.status_code == 403

    rows = state.store.conn.execute("select * from reveal_log order by id").fetchall()
    assert len(rows) == 22

    # Devices list shows at most 20 reveals per device, newest first.
    devices = client.get("/v1/devices").json()
    assert len(devices) == 1
    reveals = devices[0]["reveals"]
    assert len(reveals) == 20
    assert reveals[0]["title"] == "Card - Deccan Trust Bank ending 1111"
    times = [r["at"] for r in reveals]
    assert times == sorted(times, reverse=True)

    # No reveal line in activity DB or CSV.
    assert len(state.activity.entries()) == 1
    assert state.activity.entries()[0].detail == "Secrets opened"
    csv_files = [e.name for e in state.vault.list_dir(LOGS)]
    assert len(csv_files) == 1
    csv_text = state.vault.read_bytes(f"{LOGS}/{csv_files[0]}").decode("utf-8")
    assert "reveal" not in csv_text.lower()

    # Leak scan across vault, database, and logs finds no secret value.
    hits = scan_outputs(
        state.vault,
        state.settings.db_path,
        state.settings.log_dir,
        known_secrets=[CARD_NUMBER, CARD_CVV, MASTER_PASSWORD, WRONG_MASTER],
    )
    assert hits == [], hits

    blob = "\n".join(r.getMessage() for r in caplog.records)
    for secret in (CARD_NUMBER, CARD_CVV, MASTER_PASSWORD, WRONG_MASTER):
        assert secret not in blob


def test_wrong_master_password_is_slowed(app, state, clock):
    doc_id = _file_card(state)
    a = phone(app, "a@x")
    b = phone(app, "b@x")

    for _ in range(3):
        r = a.post(f"/v1/documents/{doc_id}/secret", json={"master_password": WRONG_MASTER})
        assert (r.status_code, r.json()) == (403, {"detail": WRONG_MASTER_PASSWORD})

    slowed = a.post(f"/v1/documents/{doc_id}/secret", json={"master_password": MASTER_PASSWORD})
    assert slowed.status_code == 429
    assert slowed.json() == {"detail": TOO_MANY}
    assert int(slowed.headers["retry-after"]) >= 1

    # Another device is not slowed, and sign-in on a@x's login does not share the reveal bucket.
    other = b.post(f"/v1/documents/{doc_id}/secret", json={"master_password": MASTER_PASSWORD})
    assert other.status_code == 200
    assert (
        TestClient(
            app,
            base_url=f"https://{TS}",
            headers={"Tailscale-User-Login": "a@x", "User-Agent": ANDROID},
        )
        .post("/v1/session", json={"password": WRONG_PASSWORD_GUESS})
        .status_code
        == 403
    )

    # After waiting out the delay, the right master password works and clears the throttle.
    clock.advance(timedelta(seconds=10).total_seconds())
    ok = a.post(f"/v1/documents/{doc_id}/secret", json={"master_password": MASTER_PASSWORD})
    assert ok.status_code == 200


def test_reveal_needs_a_session_through_serve_and_works_on_mac(app, state):
    doc_id = _file_card(state)
    unauthed = TestClient(
        app,
        base_url=f"https://{TS}",
        headers={"Tailscale-User-Login": "a@x", "User-Agent": ANDROID},
    )
    denied = unauthed.post(
        f"/v1/documents/{doc_id}/secret", json={"master_password": MASTER_PASSWORD}
    )
    assert denied.status_code == 401

    r = mac(app).post(f"/v1/documents/{doc_id}/secret", json={"master_password": MASTER_PASSWORD})
    assert r.status_code == 200
    assert r.json()["number"] == CARD_NUMBER
    mac_reveals = state.store.reveals_for_device("mac")
    assert len(mac_reveals) == 1 and mac_reveals[0].document_id == doc_id


def test_failed_reveal_log_write_returns_500_and_no_values(app, state, monkeypatch):
    doc_id = _file_card(state)
    client = phone(app)

    def broken(document_id: str, device_id: str) -> int:
        raise sqlite3.OperationalError("database is locked")

    monkeypatch.setattr(state.store, "record_reveal", broken)
    no_raise_client = TestClient(
        app,
        base_url=f"https://{TS}",
        headers={"Tailscale-User-Login": "a@x", "User-Agent": ANDROID},
        raise_server_exceptions=False,
    )
    no_raise_client.cookies.update(client.cookies)
    r = no_raise_client.post(
        f"/v1/documents/{doc_id}/secret", json={"master_password": MASTER_PASSWORD}
    )
    assert r.status_code == 500
    assert CARD_NUMBER not in r.text and CARD_CVV not in r.text and MASTER_PASSWORD not in r.text


def test_validation_error_does_not_echo_password(app, state):
    doc_id = _file_card(state)
    r = phone(app).post(
        f"/v1/documents/{doc_id}/secret",
        json={"master_password": MASTER_PASSWORD, "extra_field": "x"},
    )
    assert r.status_code == 422
    assert MASTER_PASSWORD not in r.text
