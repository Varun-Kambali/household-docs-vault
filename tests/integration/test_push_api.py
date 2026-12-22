"""Integration tests for /v1/push/* routes, config settings, and `vault push test` CLI."""

import base64
import logging
from datetime import UTC, datetime
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from vault_synth.household import HOUSEHOLD

from household_vault.access.password import PASSWORD_KEY, hash_password
from household_vault.api.app import create_app
from household_vault.app_state import build_app_state
from household_vault.cli import main
from household_vault.config import ConfigError, load_settings
from household_vault.doctypes import DocType
from household_vault.push.send import INVALID_SUBSCRIPTION, list_subscriptions
from household_vault.reading.engines import Engines
from tests.conftest import HOUSEHOLD_PASSWORD, AwareClock, item_id, row
from tests.fakes import TruthModels, TruthPages
from tests.unit.test_push_send import FakeSession, _valid_keys

TS = "arca.example.ts.net"
ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel) Chrome/130 Mobile Safari/537.36"


@pytest.fixture
def state(settings, tmp_path, clock, fast_hashing):
    people = tmp_path / "household.json"
    people.write_text(HOUSEHOLD.model_dump_json())
    ready = settings.model_copy(
        update={
            "household_path": people,
            "settle_seconds": 0.0,
            "ts_host": TS,
            "push_key_path": tmp_path / "vapid.pem",
        }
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


def phone(app, login: str = "a@x") -> TestClient:
    return TestClient(
        app,
        base_url=f"https://{TS}",
        headers={"Tailscale-User-Login": login, "User-Agent": ANDROID},
    )


def mac(app) -> TestClient:
    return TestClient(app, base_url="http://127.0.0.1")


def sign_in(client: TestClient) -> None:
    assert client.post("/v1/session", json={"password": HOUSEHOLD_PASSWORD}).status_code == 200


def test_push_routes_require_tailnet_session_and_refuse_mac(app):
    # No session on tailnet -> 401
    anon = phone(app)
    assert anon.get("/v1/push/key").status_code == 401
    keys = _valid_keys()
    sub_body = {"endpoint": "https://fcm.googleapis.com/fcm/send/abc", "keys": keys}
    assert anon.put("/v1/push/subscription", json=sub_body).status_code == 401
    assert anon.delete("/v1/push/subscription").status_code == 401

    # Mac -> 409 with exact message
    local = mac(app)
    expected = {"detail": "Turn on reminders on the phone that will get them."}
    for resp in (
        local.get("/v1/push/key"),
        local.put("/v1/push/subscription", json=sub_body),
        local.delete("/v1/push/subscription"),
    ):
        assert resp.status_code == 409
        assert resp.json() == expected


def test_push_key_put_replace_and_delete_subscription(app, state, caplog):
    caplog.set_level(logging.DEBUG)
    caplog.set_level(logging.WARNING, logger="httpx")

    client = phone(app, "a@x")
    sign_in(client)

    key_resp = client.get("/v1/push/key")
    assert key_resp.status_code == 200
    b64 = key_resp.json()["key"]
    raw = base64.urlsafe_b64decode(b64 + "=" * (-len(b64) % 4))
    assert len(raw) == 65 and raw[0] == 0x04

    keys1 = _valid_keys()
    ep1 = "https://web.push.apple.com/Q/secret-endpoint-1"
    r1 = client.put("/v1/push/subscription", json={"endpoint": ep1, "keys": keys1})
    assert r1.status_code == 204
    assert [s.endpoint for s in list_subscriptions(state.store)] == [ep1]

    # Replaces existing subscription for the same device
    keys2 = _valid_keys()
    ep2 = "https://fcm.googleapis.com/fcm/send/secret-endpoint-2"
    r2 = client.put("/v1/push/subscription", json={"endpoint": ep2, "keys": keys2})
    assert r2.status_code == 204
    assert [s.endpoint for s in list_subscriptions(state.store)] == [ep2]

    # Delete removes it, and a second delete is still 204
    assert client.delete("/v1/push/subscription").status_code == 204
    assert list_subscriptions(state.store) == []
    assert client.delete("/v1/push/subscription").status_code == 204

    # Invalid endpoint or keys -> 422 with exact sentence
    bad = client.put(
        "/v1/push/subscription",
        json={"endpoint": "http://evil.example/push", "keys": keys2},
    )
    assert bad.status_code == 422
    assert bad.json() == {"detail": INVALID_SUBSCRIPTION}

    bad_key = client.put(
        "/v1/push/subscription",
        json={"endpoint": ep2, "keys": {"p256dh": "bad", "auth": keys2["auth"]}},
    )
    assert bad_key.status_code == 422
    assert bad_key.json() == {"detail": INVALID_SUBSCRIPTION}

    off_curve = base64.urlsafe_b64encode(b"\x04" + b"\x01" * 64).rstrip(b"=").decode("ascii")
    bad_curve = client.put(
        "/v1/push/subscription",
        json={"endpoint": ep2, "keys": {"p256dh": off_curve, "auth": keys2["auth"]}},
    )
    assert bad_curve.status_code == 422
    assert bad_curve.json() == {"detail": INVALID_SUBSCRIPTION}

    blob = "\n".join(r.getMessage() for r in caplog.records)
    for secret in (ep1, ep2, keys1["p256dh"], keys1["auth"], keys2["p256dh"], keys2["auth"]):
        assert secret not in blob


def test_push_config_settings_dev_and_app(tmp_path):
    dev = load_settings(env={})
    assert dev.push_key_path.name == "vapid.pem"
    assert dev.push_subject == "mailto:push@arca.invalid"
    assert (dev.push_hour, dev.push_minute) == (8, 30)

    app_dir = tmp_path / "app"
    app_dir.mkdir()
    (app_dir / "config.toml").write_text('vault_root = "/Volumes/x/Family Vault"\n')
    app_cfg = load_settings(
        app=True,
        env={"VAULT_PUSH_KEY": "/tmp/evil.pem"},
        config_dir=app_dir,
    )
    assert app_cfg.push_key_path == app_dir / "vapid.pem"

    with pytest.raises(ConfigError):
        load_settings(env={"VAULT_PUSH_HOUR": "25"})


def test_cli_push_test_prints_device_name_and_outcome_never_endpoint(tmp_path, monkeypatch, capsys):
    for name, path in (
        ("VAULT_ROOT", "vault"),
        ("VAULT_DB", "v.db"),
        ("VAULT_LOG_DIR", "logs"),
        ("VAULT_HOUSEHOLD", "h.json"),
        ("VAULT_PUSH_KEY", "vapid.pem"),
    ):
        monkeypatch.setenv(name, str(tmp_path / path))
    monkeypatch.setenv("VAULT_READER", "stand-in")
    monkeypatch.setenv("VAULT_TS_HOST", TS)

    settings = load_settings()
    from datetime import timedelta

    from household_vault.db import Store, connect, migrate
    from household_vault.push.send import save_subscription

    # The command reads the real date, so the sign-in starts from it too: from a fixed one it runs
    # out 30 days later and the test fails from then on.
    clock = AwareClock(datetime.now(UTC))
    conn = connect(settings.db_path, settings.vault_root)
    migrate(conn)
    store = Store(conn, clock)
    store.conn.execute(
        "insert into devices (id, name, platform, created_at, last_used_at)"
        " values ('d1', 'Kiran iPhone', 'iphone', ?, ?)",
        (clock().isoformat(), clock().isoformat()),
    )
    store.conn.execute(
        "insert into sessions (id_hash, device_id, login, created_at, expires_at)"
        " values ('h1', 'd1', 'a@x', ?, ?)",
        (clock().isoformat(), (clock() + timedelta(days=30)).isoformat()),
    )
    secret_ep = "https://web.push.apple.com/Q/never-print-this-endpoint"
    save_subscription(store, "d1", secret_ep, _valid_keys(), clock())
    iid = item_id(store)
    store.add_document(
        row(
            "doc-1",
            item_id=iid,
            doc_type=DocType.health_policy,
            owner="home",
            fields={"end_date": "2026-12-20"},
        ),
        [("home", "owner")],
        [],
    )
    conn.close()

    fake = FakeSession(201)
    monkeypatch.setattr("household_vault.push.send.requests.Session", lambda: fake)
    main(["push", "test"])
    out = capsys.readouterr().out
    assert "Kiran iPhone" in out
    assert "sent" in out
    assert secret_ep not in out
    assert "web.push.apple.com" not in out


def test_delete_session_removes_only_that_devices_push_subscription(app, state):
    a = phone(app, "a@x")
    b = phone(app, "b@x")
    sign_in(a)
    sign_in(b)
    k = _valid_keys()
    ep_a = "https://fcm.googleapis.com/fcm/send/device-a"
    ep_b = "https://fcm.googleapis.com/fcm/send/device-b"
    assert a.put("/v1/push/subscription", json={"endpoint": ep_a, "keys": k}).status_code == 204
    assert b.put("/v1/push/subscription", json={"endpoint": ep_b, "keys": k}).status_code == 204
    assert len(list_subscriptions(state.store)) == 2

    assert a.delete("/v1/session").status_code == 204
    assert [s.endpoint for s in list_subscriptions(state.store)] == [ep_b]
