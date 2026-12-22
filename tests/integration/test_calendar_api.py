"""Calendar subscription links: per-device creation, cancellation, and /cal/{token}.ics."""

import hashlib
import json
import logging
from datetime import date, datetime, timedelta
from pathlib import Path
from urllib.parse import urlsplit

import pytest
from fastapi.testclient import TestClient
from vault_synth.household import HOUSEHOLD

from household_vault.access.password import PASSWORD_KEY, hash_password
from household_vault.api.access import NO_LINK_ON_MAC
from household_vault.api.app import create_app
from household_vault.app_state import build_app_state
from household_vault.reading.engines import Engines
from household_vault.reminders.compute import HORIZON_KEY, LEADS_KEY
from household_vault.reminders.feed import ALARM_TEST_RING_AFTER
from tests.conftest import HOUSEHOLD_PASSWORD, add_doc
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


def _assert_uniform_404(resp, baseline) -> None:
    assert resp.status_code == 404
    assert resp.content == baseline.content
    for header in ("content-type", "content-length", "cache-control"):
        assert resp.headers[header] == baseline.headers[header]


def test_make_calendar_link_and_fetch_feed_without_session_cookie(app, state):
    client = phone(app, "a@x")
    sign_in(client)

    made = client.post("/v1/calendar-links", json={"kind": "feed"})
    assert made.status_code == 200
    assert made.headers["cache-control"] == "no-store"
    assert made.headers["pragma"] == "no-cache"
    body = made.json()
    assert body["url"].startswith(f"https://{TS}/cal/")
    assert body["url"].endswith(".ics")
    assert body["link"]["kind"] == "feed"
    assert body["link"]["expires_at"] is None
    assert body["link"]["rings_at"] is None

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
    assert "X-WR-CALNAME:Arca\r\n" in cal.text
    assert "END:VCALENDAR" in cal.text

    # HEAD on a live link answers 200 with no body and the same calendar headers and length as GET.
    head = bare_tailnet_client(app, "a@x").head(f"/cal/{token}.ics")
    assert head.status_code == cal.status_code == 200
    assert head.content == b""
    assert head.headers["content-type"] == "text/calendar; charset=utf-8"
    assert head.headers["cache-control"] == "no-store"
    assert head.headers["content-length"] == cal.headers["content-length"]


def test_the_link_names_the_tailnet_address_whatever_host_was_asked(app):
    client = phone(app, "a@x")
    sign_in(client)
    made = client.post(
        "/v1/calendar-links", json={"kind": "feed"}, headers={"Host": "127.0.0.1:8710"}
    )
    assert made.status_code == 200
    assert made.json()["url"].startswith(f"https://{TS}/cal/")


def test_a_cancelled_link_and_an_expired_alarm_test_answer_404(app, clock):
    client = phone(app, "a@x")
    sign_in(client)

    feed_body = client.post("/v1/calendar-links", json={"kind": "feed"}).json()
    alarm_body = client.post("/v1/calendar-links", json={"kind": "alarm-test"}).json()
    assert datetime.fromisoformat(alarm_body["link"]["rings_at"]) == (
        datetime.fromisoformat(alarm_body["link"]["created_at"]) + ALARM_TEST_RING_AFTER
    )
    listed = client.get("/v1/devices").json()[0]["calendar_links"]
    assert alarm_body["link"] in listed
    feed_token = _token_from_url(feed_body["url"])
    alarm_token = _token_from_url(alarm_body["url"])

    # Alarm test works before expiry, names its own calendar, and hides token_hash from UID.
    alarm_cal = bare_tailnet_client(app, "a@x").get(f"/cal/{alarm_token}.ics")
    assert alarm_cal.status_code == 200
    assert "X-WR-CALNAME:Arca alarm test\r\n" in alarm_cal.text
    assert "SUMMARY:Arca alarm test" in alarm_cal.text
    assert "BEGIN:VALARM" in alarm_cal.text
    assert "TRIGGER:-PT15M" in alarm_cal.text
    alarm_hash = alarm_body["link"]["token_hash"]
    expected_uid = hashlib.sha256(f"uid:{alarm_hash}".encode()).hexdigest()[:16]
    assert f"UID:arca-alarm-test-{expected_uid}@arca" in alarm_cal.text.replace("\r\n ", "")
    assert alarm_hash not in alarm_cal.text

    unknown = bare_tailnet_client(app, "a@x").get("/cal/does-not-exist.ics")
    assert unknown.status_code == 404
    wrong_login = bare_tailnet_client(app, "b@x").get(f"/cal/{feed_token}.ics")
    no_login = bare_tailnet_client(app, None).get(f"/cal/{feed_token}.ics")
    empty_login = bare_tailnet_client(app, "").get(f"/cal/{feed_token}.ics")
    head_unknown = bare_tailnet_client(app, "a@x").head("/cal/does-not-exist.ics")

    assert client.delete(f"/v1/calendar-links/{feed_body['link']['token_hash']}").status_code == 204
    assert client.delete(f"/v1/calendar-links/{feed_body['link']['token_hash']}").status_code == 404
    cancelled = bare_tailnet_client(app, "a@x").get(f"/cal/{feed_token}.ics")

    clock.advance(2 * 3600)
    expired = bare_tailnet_client(app, "a@x").get(f"/cal/{alarm_token}.ics")

    for resp in (wrong_login, no_login, empty_login, cancelled, expired):
        _assert_uniform_404(resp, unknown)
    assert head_unknown.status_code == unknown.status_code == 404
    assert head_unknown.content == b""
    assert head_unknown.headers["content-type"] == unknown.headers["content-type"]
    assert head_unknown.headers["content-length"] == unknown.headers["content-length"]
    assert head_unknown.headers["cache-control"] == unknown.headers["cache-control"]


def test_links_need_the_tailnet(app, state):
    """The Mac does not make links via POST; a Mac request to /cal/... works only for its own
    Mac-made link; forwarding headers make a loopback request a tailnet one (R29)."""
    phone_client = phone(app, "a@x")
    sign_in(phone_client)
    phone_token = _token_from_url(
        phone_client.post("/v1/calendar-links", json={"kind": "feed"}).json()["url"]
    )

    # Mac POST answers 409 and creates no row.
    before = state.store.conn.execute("select count(*) from calendar_links").fetchone()[0]
    mac_post = mac(app).post("/v1/calendar-links", json={"kind": "feed"})
    assert mac_post.status_code == 409
    assert mac_post.json() == {"detail": NO_LINK_ON_MAC}
    assert mac_post.json() == {"detail": "Make a calendar link on the phone that will use it."}
    after = state.store.conn.execute("select count(*) from calendar_links").fetchone()[0]
    assert after == before

    mac_token, _ = state.links.make("mac", None, "feed", "This Mac")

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


def test_expired_session_moves_link_to_earlier_endpoint_and_keeps_it_live(app, state, clock):
    client = phone(app, "a@x")
    sign_in(client)
    (dev,) = client.get("/v1/devices").json()
    assert client.patch(f"/v1/devices/{dev['id']}", json={"name": "Rohan phone"}).status_code == 200

    made = client.post("/v1/calendar-links", json={"kind": "feed"}).json()
    alarm_made = client.post("/v1/calendar-links", json={"kind": "alarm-test"}).json()
    token = _token_from_url(made["url"])
    assert client.get("/v1/calendar-links/earlier").json() == []

    # 31 days later: session expired, phone signs in again; feed stays live under earlier.
    clock.advance(31 * 86400)
    assert alarm_made["link"]["rings_at"] is not None
    again = phone(app, "a@x")
    sign_in(again)
    assert bare_tailnet_client(app, "a@x").get(f"/cal/{token}.ics").status_code == 200
    for d in again.get("/v1/devices").json():
        assert d["calendar_links"] == []

    earlier = again.get("/v1/calendar-links/earlier").json()
    assert len(earlier) == 1
    assert earlier[0]["token_hash"] == made["link"]["token_hash"]
    assert earlier[0]["device_name"] == "Rohan phone"
    assert earlier[0]["rings_at"] is None

    # Mac can also list and cancel earlier links.
    assert mac(app).get("/v1/calendar-links/earlier").json() == earlier
    assert mac(app).delete(f"/v1/calendar-links/{earlier[0]['token_hash']}").status_code == 204
    assert bare_tailnet_client(app, "a@x").get(f"/cal/{token}.ics").status_code == 404
    assert again.get("/v1/calendar-links/earlier").json() == []


def test_making_a_link_after_another_device_signed_this_one_out_answers_401(app, state):
    a = phone(app, "a@x")
    sign_in(a)
    (dev,) = a.get("/v1/devices").json()
    state.sessions.end_device(dev["id"])
    # Also simulate a race where the gate checked before sign-out: calling make directly fails.
    with pytest.raises(LookupError):
        state.links.make(dev["id"], "a@x", "feed", "Android phone")
    assert a.post("/v1/calendar-links", json={"kind": "feed"}).status_code == 401
    assert state.store.conn.execute("select count(*) from calendar_links").fetchone()[0] == 0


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


def test_feed_serves_events_from_store_and_keeps_404_and_head_contract(app, state):
    # Clock in conftest is 2026-11-20; add a renewal in the coming year, an overdue one, and a
    # non-calendar bill reminder.
    add_doc(
        state.store,
        "pol-upcoming",
        "vehicle_policy",
        {"insurer": "Tata AIG", "policy_number": "POL12345678", "end_date": "2027-03-14"},
        ["x"],
    )
    add_doc(
        state.store,
        "pol-overdue",
        "vehicle_policy",
        {"insurer": "Old Insurer", "end_date": "2026-11-10"},
        ["x"],
    )
    add_doc(
        state.store,
        "bill-due",
        "card_statement",
        {"bank": "HDFC", "payment_due_date": "2026-11-25"},
        ["x"],
    )

    client = phone(app, "a@x")
    sign_in(client)
    made = client.post("/v1/calendar-links", json={"kind": "feed"}).json()
    token = _token_from_url(made["url"])

    cal = bare_tailnet_client(app, "a@x").get(f"/cal/{token}.ics")
    assert cal.status_code == 200
    assert cal.headers["content-type"] == "text/calendar; charset=utf-8"
    assert cal.headers["cache-control"] == "no-store"

    unfolded = cal.text.replace("\r\n ", "").splitlines()
    assert "X-WR-CALNAME:Arca" in unfolded
    assert "REFRESH-INTERVAL;VALUE=DURATION:PT12H" in unfolded
    assert "X-PUBLISHED-TTL:PT12H" in unfolded
    assert unfolded.count("BEGIN:VEVENT") == 1
    assert r"SUMMARY:Renew vehicle insurance policy\, Tata AIG" in unfolded
    assert "DTSTART;VALUE=DATE:20270314" in unfolded
    assert "DTEND;VALUE=DATE:20270315" in unfolded
    assert "TRANSP:TRANSPARENT" in unfolded
    assert "BEGIN:VALARM" in unfolded
    assert [line for line in unfolded if line.startswith("TRIGGER:")] == [
        "TRIGGER:-P59DT15H",
        "TRIGGER:-P29DT15H",
        "TRIGGER:-P6DT15H",
    ]
    assert "pol-upcoming" not in cal.text
    assert "POL12345678" not in cal.text
    assert "Old Insurer" not in cal.text
    assert "HDFC" not in cal.text

    # HEAD answers with the same headers and Content-Length as GET and an empty body.
    head = bare_tailnet_client(app, "a@x").head(f"/cal/{token}.ics")
    assert head.status_code == 200
    assert head.content == b""
    assert head.headers["content-type"] == cal.headers["content-type"]
    assert head.headers["cache-control"] == cal.headers["cache-control"]
    assert head.headers["content-length"] == cal.headers["content-length"]

    # Cancelling the feed link still returns the uniform 404.
    unknown = bare_tailnet_client(app, "a@x").get("/cal/does-not-exist.ics")
    assert client.delete(f"/v1/calendar-links/{made['link']['token_hash']}").status_code == 204
    cancelled = bare_tailnet_client(app, "a@x").get(f"/cal/{token}.ics")
    _assert_uniform_404(cancelled, unknown)


def test_feed_uses_365_day_horizon_and_saved_leads(app, state):
    # Clock in conftest is 2026-11-20; 300 days ahead is well beyond both 7d and default 60d.
    due = date(2026, 11, 20) + timedelta(days=300)
    add_doc(
        state.store,
        "pol-300",
        "vehicle_policy",
        {"insurer": "Bajaj", "end_date": due.isoformat()},
        ["x"],
    )
    state.store.set_setting(HORIZON_KEY, "7")
    state.store.set_setting(LEADS_KEY, json.dumps({"policy_renewal": ["14d"]}))

    client = phone(app, "a@x")
    sign_in(client)
    token = _token_from_url(client.post("/v1/calendar-links", json={"kind": "feed"}).json()["url"])

    cal = bare_tailnet_client(app, "a@x").get(f"/cal/{token}.ics")
    assert cal.status_code == 200
    unfolded = cal.text.replace("\r\n ", "").splitlines()
    assert unfolded.count("BEGIN:VEVENT") == 1
    assert r"SUMMARY:Renew vehicle insurance policy\, Bajaj" in unfolded
    assert [line for line in unfolded if line.startswith("TRIGGER:")] == ["TRIGGER:-P13DT15H"]


def test_google_calendar_status_for_a_signed_in_phone_and_the_mac(app, state):
    from household_vault.gcal.config import GcalConfig, save

    path = "/v1/google-calendar"
    assert phone(app).get(path).status_code == 401
    assert mac(app).get(path).json() == {"state": "off", "last_ok": None, "problem": None}

    url = "https://script.google.com/macros/s/AKfycbTESTTESTTESTTESTTEST_-0123/exec"
    save(state.settings.gcal_path, GcalConfig(url, "ab" * 32))
    assert mac(app).get(path).json()["state"] == "waiting"

    now = state.clock()
    state.store.set_setting("gcal_ok_at", now.isoformat())
    signed_in = phone(app)
    assert signed_in.post("/v1/session", json={"password": PASSWORD}).status_code == 200
    body = signed_in.get(path)
    assert body.json()["state"] == "ok"
    assert datetime.fromisoformat(body.json()["last_ok"]) == now

    state.store.set_setting("gcal_fails", "4")
    state.store.set_setting("gcal_failed_at", (now + timedelta(hours=1)).isoformat())
    state.store.set_setting("gcal_problem", "calendar missing")
    failed = signed_in.get(path)
    assert failed.json()["state"] == "failed" and failed.json()["problem"] == "calendar missing"
    assert url not in failed.text and "ab" * 32 not in failed.text


@pytest.mark.parametrize(("reader", "sends"), [("mac", True), ("stand-in", False)])
def test_sample_papers_never_leave_the_mac(settings, tmp_path, clock, reader, sends):
    ready = settings.model_copy(update={"reader": reader, "ts_host": TS})
    s = build_app_state(ready, engines=Engines(TruthPages(), TruthModels()), clock=clock)
    try:
        assert (s.worker.gcal is s.gcal) is sends
        assert (s.worker.gcal is None) is not sends
    finally:
        s.gate.lock()
        s.store.conn.close()
