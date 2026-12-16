"""Calendar subscription links: per-device creation, cancellation, and /cal/{token}.ics."""

import hashlib
import logging
from pathlib import Path
from urllib.parse import urlsplit

import pytest
from fastapi.testclient import TestClient
from vault_synth.household import HOUSEHOLD

from household_vault.access.password import PASSWORD_KEY, hash_password
from household_vault.api.app import create_app
from household_vault.app_state import build_app_state
from household_vault.reading.engines import Engines
from tests.conftest import HOUSEHOLD_PASSWORD
from tests.fakes import TruthModels, TruthPages

TS = "arca.example.ts.net"
PASSWORD = HOUSEHOLD_PASSWORD
ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel) Chrome/130 Mobile Safari/537.36"


@pytest.fixture
def state(settings, tmp_path, clock, fast_hashing):
    people = tmp_path / "household.json"
    people.write_text(HOUSEHOLD.model_dump_json())
    ready = settings.model_copy(
        update={"household_path": people, "settle_seconds": 0.0, "ts_host": TS}
    )
    s = build_app_state(ready, engines=Engines(TruthPages(), TruthModels()), clock=clock)
    s.store.set_setting(PASSWORD_KEY, hash_password(PASSWORD))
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


def phone(app, login: str = "a@x", base: str = f"https://{TS}") -> TestClient:
    return TestClient(
        app, base_url=base, headers={"Tailscale-User-Login": login, "User-Agent": ANDROID}
    )


def mac(app) -> TestClient:
    return TestClient(app, base_url="http://127.0.0.1")


def bare_tailnet_client(app, login: str | None = "a@x") -> TestClient:
    """A calendar app on a phone: no session cookie, only Tailscale serve headers."""
    headers = {"Tailscale-User-Login": login} if login is not None else {}
    return TestClient(app, base_url=f"https://{TS}", headers=headers)


def sign_in(client: TestClient) -> None:
    assert client.post("/v1/session", json={"password": PASSWORD}).status_code == 200


def _token_from_url(url: str) -> str:
    parts = urlsplit(url)
    assert parts.scheme == "https"
    assert parts.path.startswith("/cal/") and parts.path.endswith(".ics")
    return parts.path.removeprefix("/cal/").removesuffix(".ics")


def test_make_calendar_link_and_fetch_feed_without_session_cookie(app, state):
    client = phone(app, "a@x")
    sign_in(client)

    made = client.post("/v1/calendar-links", json={"kind": "feed"})
    assert made.status_code == 200
    body = made.json()
    assert body["url"].startswith(f"https://{TS}/cal/")
    assert body["url"].endswith(".ics")
    assert body["link"]["kind"] == "feed"
    assert body["link"]["expires_at"] is None

    token = _token_from_url(body["url"])
    expected_hash = hashlib.sha256(token.encode()).hexdigest()
    assert body["link"]["token_hash"] == expected_hash

    # Listed under this device in /v1/devices, without raw token or login.
    devices = client.get("/v1/devices").json()
    assert len(devices) == 1
    assert devices[0]["calendar_links"] == [body["link"]]
    assert token not in client.get("/v1/devices").text
    assert "a@x" not in client.get("/v1/devices").text

    # A phone calendar app fetches /cal/{token}.ics without a session cookie, bound to login.
    cal = bare_tailnet_client(app, "a@x").get(f"/cal/{token}.ics")
    assert cal.status_code == 200
    assert cal.headers["content-type"] == "text/calendar; charset=utf-8"
    assert cal.headers["cache-control"] == "no-store"
    assert "BEGIN:VCALENDAR" in cal.text
    assert "X-WR-CALNAME:Arca" in cal.text
    assert "END:VCALENDAR" in cal.text


def test_a_cancelled_link_and_an_expired_alarm_test_answer_404(app, clock):
    client = phone(app, "a@x")
    sign_in(client)

    feed_body = client.post("/v1/calendar-links", json={"kind": "feed"}).json()
    alarm_body = client.post("/v1/calendar-links", json={"kind": "alarm-test"}).json()
    feed_token = _token_from_url(feed_body["url"])
    alarm_token = _token_from_url(alarm_body["url"])

    # Alarm test works before expiry and includes one VEVENT with VALARM.
    alarm_cal = bare_tailnet_client(app, "a@x").get(f"/cal/{alarm_token}.ics")
    assert alarm_cal.status_code == 200
    assert "SUMMARY:Arca alarm test" in alarm_cal.text
    assert "BEGIN:VALARM" in alarm_cal.text
    assert "TRIGGER:-PT15M" in alarm_cal.text

    # Wrong login, unknown token, cancelled link, and expired alarm test give one fixed 404.
    wrong_login = bare_tailnet_client(app, "b@x").get(f"/cal/{feed_token}.ics")
    unknown = bare_tailnet_client(app, "a@x").get("/cal/does-not-exist.ics")

    assert client.delete(f"/v1/calendar-links/{feed_body['link']['token_hash']}").status_code == 204
    assert client.delete(f"/v1/calendar-links/{feed_body['link']['token_hash']}").status_code == 404
    cancelled = bare_tailnet_client(app, "a@x").get(f"/cal/{feed_token}.ics")

    clock.advance(2 * 3600)
    expired = bare_tailnet_client(app, "a@x").get(f"/cal/{alarm_token}.ics")

    for resp in (wrong_login, unknown, cancelled, expired):
        assert resp.status_code == 404
        assert resp.content == unknown.content


def test_links_need_the_tailnet(app):
    """A Mac request to /cal/... works only for its own Mac-made link; tailnet links need
    the tailnet login, and forwarding headers make a loopback request a tailnet one (R29)."""
    phone_client = phone(app, "a@x")
    sign_in(phone_client)
    phone_token = _token_from_url(
        phone_client.post("/v1/calendar-links", json={"kind": "feed"}).json()["url"]
    )

    mac_made = mac(app).post("/v1/calendar-links", json={"kind": "feed"})
    assert mac_made.status_code == 200
    mac_url = mac_made.json()["url"]
    assert mac_url.startswith(f"https://{TS}/cal/")
    mac_token = _token_from_url(mac_url)

    # Mac works ONLY for its own Mac-made link.
    assert mac(app).get(f"/cal/{mac_token}.ics").status_code == 200
    assert mac(app).get(f"/cal/{phone_token}.ics").status_code == 404

    # Tailnet phone cannot fetch a Mac-made link.
    assert bare_tailnet_client(app, "a@x").get(f"/cal/{mac_token}.ics").status_code == 404

    # Loopback Host with forwarding headers (R29) is classified as tailnet without login -> 404.
    forwarded = TestClient(
        app,
        base_url="http://127.0.0.1",
        headers={"X-Forwarded-For": "100.64.0.9"},
    )
    assert forwarded.get(f"/cal/{mac_token}.ics").status_code == 404


def test_signing_a_device_out_cancels_its_links_through_the_api(app):
    a = phone(app, "a@x")
    b = phone(app, "b@x")
    sign_in(a)
    sign_in(b)

    tok_a = _token_from_url(a.post("/v1/calendar-links", json={"kind": "feed"}).json()["url"])
    tok_b = _token_from_url(b.post("/v1/calendar-links", json={"kind": "feed"}).json()["url"])

    # Signing b out from a (or the Mac) cancels b's links, leaving a's untouched.
    devices = a.get("/v1/devices").json()
    other = next(d for d in devices if not d["this_device"])
    assert a.delete(f"/v1/devices/{other['id']}").status_code == 204
    assert bare_tailnet_client(app, "b@x").get(f"/cal/{tok_b}.ics").status_code == 404
    assert bare_tailnet_client(app, "a@x").get(f"/cal/{tok_a}.ics").status_code == 200

    # Signing a out itself cancels a's links too.
    assert a.delete("/v1/session").status_code == 204
    assert bare_tailnet_client(app, "a@x").get(f"/cal/{tok_a}.ics").status_code == 404


def test_mac_link_falls_back_to_request_host_when_tailnet_host_is_unknown(
    settings, tmp_path, clock, dist
):
    people = tmp_path / "household.json"
    people.write_text(HOUSEHOLD.model_dump_json())
    ready = settings.model_copy(update={"household_path": people, "settle_seconds": 0.0})
    s = build_app_state(ready, engines=Engines(TruthPages(), TruthModels()), clock=clock)
    try:
        assert s.tailnet_host is None
        app = create_app(s, start_worker=False, web_dist=dist)
        made = TestClient(app, base_url="http://localhost:8710").post(
            "/v1/calendar-links", json={"kind": "feed"}
        )
        assert made.status_code == 200
        assert made.json()["url"].startswith("https://localhost:8710/cal/")
    finally:
        s.gate.lock()
        s.store.conn.close()


def test_nothing_secret_in_logs_for_calendar_links(app, state, caplog):
    caplog.set_level(logging.DEBUG)
    caplog.set_level(logging.WARNING, logger="httpx")
    client = phone(app, "a@x")
    sign_in(client)
    made = client.post("/v1/calendar-links", json={"kind": "feed"}).json()
    token = _token_from_url(made["url"])
    bare_tailnet_client(app, "a@x").get(f"/cal/{token}.ics")
    client.delete(f"/v1/calendar-links/{made['link']['token_hash']}")

    texts = [r.getMessage() for r in caplog.records]
    for f in Path(state.settings.log_dir).rglob("*"):
        if f.is_file():
            texts.append(f.read_text(errors="replace"))
    blob = "\n".join(texts)
    assert token not in blob
    assert "a@x" not in blob
