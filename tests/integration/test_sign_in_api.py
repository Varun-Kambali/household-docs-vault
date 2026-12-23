"""Sign-in through `tailscale serve`: the gate, the cookie, the throttle and the device list."""

import logging
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from vault_synth.household import HOUSEHOLD

from household_vault.access import password as passwords
from household_vault.access.password import PASSWORD_KEY, hash_password
from household_vault.api.access import NO_PASSWORD_YET, SIGN_IN, TOO_MANY, WRONG_PASSWORD
from household_vault.api.app import create_app
from household_vault.app_state import build_app_state
from household_vault.reading.engines import Engines
from tests.conftest import HOUSEHOLD_PASSWORD, WRONG_PASSWORD_GUESS
from tests.fakes import TruthModels, TruthPages

TS = "vault.test.ts.net"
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


def phone(app, login="a@x", base=f"https://{TS}") -> TestClient:
    return TestClient(
        app, base_url=base, headers={"Tailscale-User-Login": login, "User-Agent": ANDROID}
    )


def mac(app) -> TestClient:
    return TestClient(app, base_url="http://127.0.0.1")


def sign_in(client: TestClient, pw: str = PASSWORD):
    return client.post("/v1/session", json={"password": pw})


def test_v1_needs_a_session_through_serve(app):
    r = phone(app).get("/v1/activity")
    assert r.status_code == 401
    assert r.json() == {"detail": SIGN_IN}
    assert SIGN_IN == "Sign in to use Arca."


def test_a_session_cookie_split_over_two_headers_still_signs_in(app):
    """HTTP/2 lets a browser send its cookies in several headers."""
    client = phone(app)
    assert sign_in(client).status_code == 200
    ((name, value),) = client.cookies.items()
    client.cookies.clear()
    r = client.get("/v1/activity", headers=[("cookie", f"{name}={value}"), ("cookie", "other=1")])
    assert r.status_code == 200


def test_a_sign_in_cut_off_by_a_new_password_is_refused_not_an_error(app, state, monkeypatch):
    create = state.sessions.create

    def create_then_all_end(*args):
        made = create(*args)
        state.sessions.end_all()
        return made

    monkeypatch.setattr(state.sessions, "create", create_then_all_end)
    r = sign_in(phone(app))
    assert r.status_code == 401 and r.json() == {"detail": SIGN_IN}
    assert "set-cookie" not in r.headers


def test_mac_requests_need_no_session(app):
    assert mac(app).get("/v1/activity").status_code == 200


def test_sign_in_sets_a_host_cookie(app):
    r = sign_in(phone(app))
    assert r.status_code == 200
    cookie = r.headers["set-cookie"]
    assert cookie.startswith("__Host-arca_session=")
    parts = [p.strip().lower() for p in cookie.split(";")]
    assert "secure" in parts and "httponly" in parts
    assert "samesite=strict" in parts and "path=/" in parts
    assert "max-age=2592000" in parts
    assert not any(p.startswith("domain") for p in parts)
    body = r.json()
    assert body["device"]["name"] == "Android phone"
    assert body["device"]["platform"] == "android"
    assert body["device"]["this_device"] is True


def test_a_signed_in_phone_reaches_v1(app):
    client = phone(app)
    sign_in(client)
    assert client.get("/v1/activity").status_code == 200
    me = client.get("/v1/session").json()
    assert me["kind"] == "tailnet" and me["device"]["this_device"] is True
    assert client.delete("/v1/session").status_code == 204
    assert client.get("/v1/activity").status_code == 401


def test_the_mac_session_answer(app):
    assert mac(app).get("/v1/session").json() == {
        "kind": "mac",
        "device": None,
        "password_set": True,
    }


def test_whether_a_password_is_set_is_not_told_before_sign_in(app):
    r = phone(app).get("/v1/session")
    assert r.status_code == 401
    assert "password_set" not in r.json()


def test_wrong_password_and_slowed_retries(app, clock):
    client = phone(app)
    for _ in range(3):
        r = sign_in(client, WRONG_PASSWORD_GUESS)
        assert (r.status_code, r.json()) == (403, {"detail": WRONG_PASSWORD})
    slowed = sign_in(client, PASSWORD)  # even the right one waits its turn
    assert slowed.status_code == 429
    assert slowed.json() == {"detail": TOO_MANY}
    assert int(slowed.headers["retry-after"]) >= 1
    clock.advance(10)
    assert sign_in(client, PASSWORD).status_code == 200


def test_another_login_is_not_slowed_by_the_first(app):
    for _ in range(4):
        sign_in(phone(app, "a@x"), WRONG_PASSWORD_GUESS)
    assert sign_in(phone(app, "b@x")).status_code == 200


def test_no_password_yet(app, state, monkeypatch):
    state.store.conn.execute("delete from settings where key = ?", (PASSWORD_KEY,))
    checked = []
    real = passwords.verify_password
    monkeypatch.setattr(
        passwords, "verify_password", lambda stored, pw: checked.append(1) or real(stored, pw)
    )
    r = sign_in(phone(app))
    assert (r.status_code, r.json()) == (503, {"detail": NO_PASSWORD_YET})
    assert checked  # the same Argon2 work ran, so the timing says nothing


def test_cookie_from_another_login_is_refused(app):
    a = phone(app, "a@x")
    sign_in(a)
    b = phone(app, "b@x")
    b.cookies.set("__Host-arca_session", a.cookies["__Host-arca_session"], domain=TS)
    assert b.get("/v1/activity").status_code == 401
    assert a.get("/v1/activity").status_code == 200


def test_a_missing_or_junk_cookie_is_refused(app):
    client = phone(app)
    client.cookies.set("__Host-arca_session", "junk", domain=TS)
    assert client.get("/v1/activity").status_code == 401


def test_shell_and_healthz_are_public_and_healthz_says_only_ok(app):
    client = phone(app)
    assert client.get("/").status_code == 200
    assert client.get("/healthz").json() == {"status": "ok"}
    assert "version" in mac(app).get("/healthz").json()


def test_a_wrong_host_is_refused_by_the_host_check_not_the_gate(app):
    r = phone(app, base="https://evil.example").get("/v1/activity")
    assert r.status_code == 400
    # a name that does not exist here, even with a good cookie
    client = phone(app)
    sign_in(client)
    cookie = client.cookies["__Host-arca_session"]
    other = phone(app, base="https://evil.example")
    other.cookies.set("__Host-arca_session", cookie, domain="evil.example")
    assert other.get("/v1/activity").status_code == 400


def test_a_tailnet_request_without_identity_is_refused_at_the_tailnet_name(app):
    r = TestClient(app, base_url=f"https://{TS}").get("/v1/activity")
    assert (r.status_code, r.json()) == (401, {"detail": SIGN_IN})


def test_the_gate_sits_inside_the_host_check_and_outside_the_origin_check(app):
    names = [m.cls.__name__ for m in app.user_middleware]
    # ShareFallback answers one address, keeps nothing and passes everything else on (ADR 0039).
    assert names == [
        "ShareFallback",
        "BodyLimit",
        "TrustedHostMiddleware",
        "SignInGate",
        "SameOrigin",
    ]


def test_devices_list_and_sign_out_a_device(app):
    a, b = phone(app), phone(app, "b@x")
    sign_in(a)
    sign_in(b)
    devices = a.get("/v1/devices").json()
    assert len(devices) == 2
    assert sum(d["this_device"] for d in devices) == 1
    assert "a@x" not in a.get("/v1/devices").text and "b@x" not in a.get("/v1/devices").text
    assert set(devices[0]) == {
        "id",
        "name",
        "platform",
        "last_used",
        "this_device",
        "reveals",
        "calendar_links",
        "person",
    }
    other = next(d for d in devices if not d["this_device"])
    assert a.delete(f"/v1/devices/{other['id']}").status_code == 204
    assert b.get("/v1/activity").status_code == 401
    assert a.get("/v1/activity").status_code == 200
    assert a.delete("/v1/devices/missing").status_code == 404


def test_the_mac_can_sign_a_lost_phone_out(app):
    a = phone(app)
    sign_in(a)
    (device,) = mac(app).get("/v1/devices").json()
    assert device["this_device"] is False
    assert mac(app).delete(f"/v1/devices/{device['id']}").status_code == 204
    assert a.get("/v1/activity").status_code == 401


def test_rename_a_device(app):
    a = phone(app)
    sign_in(a)
    (device,) = a.get("/v1/devices").json()
    r = a.patch(f"/v1/devices/{device['id']}", json={"name": "Asha's phone"})
    assert r.status_code == 200 and r.json()["name"] == "Asha's phone"
    assert a.patch(f"/v1/devices/{device['id']}", json={"name": "  "}).status_code == 422
    assert a.patch("/v1/devices/missing", json={"name": "x"}).status_code == 404


def test_signing_in_from_the_mac_makes_no_session(app):
    r = sign_in(mac(app))
    assert r.status_code == 200
    assert "set-cookie" not in r.headers


def test_a_new_password_signs_everyone_out(app, state):
    a = phone(app)
    sign_in(a)
    state.sessions.end_all()
    assert a.get("/v1/activity").status_code == 401


def test_the_origin_check_still_runs_for_a_signed_in_phone(app):
    a = phone(app)
    sign_in(a)
    r = a.post("/v1/search", json={"q": "x"}, headers={"Origin": "https://evil.example"})
    assert r.status_code == 403


def test_nothing_secret_in_logs(app, state, caplog):
    caplog.set_level(logging.DEBUG)
    client = phone(app)
    sign_in(client, WRONG_PASSWORD_GUESS)
    sign_in(client)
    raw = client.cookies["__Host-arca_session"]
    client.get("/v1/activity")
    client.get("/v1/devices")
    client.delete("/v1/session")
    texts = [r.getMessage() for r in caplog.records]
    for folder in (state.settings.log_dir,):
        for f in Path(folder).rglob("*"):
            if f.is_file():
                texts.append(f.read_text(errors="replace"))
    blob = "\n".join(texts)
    for secret in (PASSWORD, WRONG_PASSWORD_GUESS, raw, "a@x"):
        assert secret not in blob


def test_parallel_wrong_sign_ins_get_only_the_free_tries_through(app):
    from concurrent.futures import ThreadPoolExecutor

    def attempt(_):
        r = sign_in(phone(app), WRONG_PASSWORD_GUESS)
        return r.status_code, r.headers.get("retry-after")

    with ThreadPoolExecutor(max_workers=24) as pool:
        results = list(pool.map(attempt, range(24)))
    assert sum(code == 403 for code, _ in results) == 3
    slowed = [(code, after) for code, after in results if code != 403]
    assert len(slowed) == 21
    assert all(code == 429 and after and int(after) >= 1 for code, after in slowed)


def test_the_no_password_path_is_throttled_too(app, state):
    state.store.conn.execute("delete from settings where key = ?", (PASSWORD_KEY,))
    codes = [sign_in(phone(app)).status_code for _ in range(5)]
    assert codes == [503, 503, 503, 429, 429]


def test_a_request_with_an_identity_and_no_known_tailnet_name_is_refused(
    settings, tmp_path, clock, dist, fast_hashing
):
    people = tmp_path / "household.json"
    people.write_text(HOUSEHOLD.model_dump_json())
    ready = settings.model_copy(update={"household_path": people, "settle_seconds": 0.0})
    s = build_app_state(ready, engines=Engines(TruthPages(), TruthModels()), clock=clock)
    try:
        assert s.tailnet_host is None
        client = TestClient(
            create_app(s, start_worker=False, web_dist=dist),
            base_url="http://127.0.0.1",
            headers={"Tailscale-User-Login": "a@x"},
        )
        assert client.get("/v1/activity").status_code == 401
        assert client.get("/v1/session").status_code == 401
    finally:
        s.gate.lock()
        s.store.conn.close()


def test_with_the_host_check_off_an_unknown_host_still_needs_a_session(
    settings, tmp_path, clock, dist, fast_hashing
):
    """The image binds all addresses: no host check, but the gate still refuses a name it cannot
    classify, and never calls it the Mac."""
    people = tmp_path / "household.json"
    people.write_text(HOUSEHOLD.model_dump_json())
    wide = settings.model_copy(
        update={"household_path": people, "settle_seconds": 0.0, "host": "0.0.0.0"}
    )
    s = build_app_state(wide, engines=Engines(TruthPages(), TruthModels()), clock=clock)
    try:
        app = create_app(s, start_worker=False, web_dist=dist)
        other = TestClient(app, base_url="http://vault.example")
        assert other.get("/v1/activity").status_code == 401
        assert other.get("/healthz").json() == {"status": "ok"}
        assert TestClient(app, base_url="http://localhost").get("/v1/activity").status_code == 200
    finally:
        s.gate.lock()
        s.store.conn.close()
