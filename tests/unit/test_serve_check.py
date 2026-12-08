"""The serve self-check: what `tailscale serve status --json` says about this app's port.

The JSON shape follows ipn.ServeConfig in tailscale/tailscale (ipn/serve.go): `Web` maps
"<name>:<port>" to handlers by mount point, and a handler's `Proxy` is where it forwards.
Fixtures use the made-up tailnet host `vault.test.ts.net`.
"""

import json
import subprocess
from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from household_vault.access import tailnet
from household_vault.access.gate import COOKIE
from household_vault.access.tailnet import ServeWatch, serve_check
from household_vault.agent import Result

pytestmark = pytest.mark.usefixtures("no_real_commands")

PORT = 8710
HOST = "vault.test.ts.net"


def serving(proxy: str, mount: str = "/") -> str:
    return json.dumps(
        {
            "TCP": {"443": {"HTTPS": True}},
            "Web": {f"{HOST}:443": {"Handlers": {mount: {"Proxy": proxy}}}},
        }
    )


class Says:
    def __init__(self, output: str, code: int = 0) -> None:
        self.result, self.calls = Result(code, output), []

    def __call__(self, argv: list[str]) -> Result:
        self.calls.append(argv)
        return self.result


@pytest.mark.parametrize(
    ("output", "code", "expected"),
    [
        (serving("http://127.0.0.1:8710"), 0, "ok"),
        (serving("http://127.0.0.1:8710/"), 0, "ok"),
        (serving("http://localhost:8710"), 0, "ok"),
        (serving("127.0.0.1:8710"), 0, "ok"),
        (serving("8710"), 0, "ok"),
        (serving("http://[::1]:8710"), 0, "ok"),
        (serving("http://127.0.0.1:8710", mount="/app"), 0, "ok"),
        ("{}", 0, "missing"),
        ("null", 0, "missing"),
        (serving("http://127.0.0.1:9999"), 0, "missing"),
        (serving("http://192.0.2.10:8710"), 0, "missing"),
        (serving("http://127.0.0.1:87100"), 0, "missing"),
        (json.dumps({"TCP": {"443": {"TCPForward": "127.0.0.1:8710"}}}), 0, "missing"),
        (json.dumps({"Web": {f"{HOST}:443": {"Handlers": {"/": {"Path": "/srv"}}}}}), 0, "missing"),
        (json.dumps({"Web": {f"{HOST}:443": {"Handlers": None}}}), 0, "missing"),
        ('["not", "a", "config"]', 0, "missing"),
        ("", 0, "no-tailscale"),
        ("not json at all", 0, "no-tailscale"),
        ("{}", 1, "no-tailscale"),
        (serving("http://127.0.0.1:8710"), 1, "no-tailscale"),
    ],
)
def test_serve_check_states(output, code, expected):
    run = Says(output, code)
    assert serve_check(run, PORT, "/usr/local/bin/tailscale") == expected
    assert run.calls == [["/usr/local/bin/tailscale", "serve", "status", "--json"]]


def test_a_cli_that_is_missing_or_hangs_is_no_tailscale(monkeypatch):
    def missing(*args, **kwargs):
        raise FileNotFoundError("tailscale")

    def hangs(*args, **kwargs):
        raise subprocess.TimeoutExpired("tailscale", 10)

    for failing in (missing, hangs):
        monkeypatch.setattr(subprocess, "run", failing)
        assert serve_check(tailnet.run_tailscale, PORT) == "no-tailscale"


def test_a_runner_that_raises_is_no_tailscale():
    def boom(argv):
        raise OSError("gone")

    assert serve_check(boom, PORT) == "no-tailscale"


def test_the_watch_checks_at_start_and_every_ten_minutes():
    run = Says(serving("http://127.0.0.1:8710"))
    watch = ServeWatch(run, PORT, "tailscale")
    t0 = datetime(2026, 12, 8, 9, 0).astimezone()
    assert watch.state == "no-tailscale"  # nothing has been checked yet
    watch.tick(t0)
    assert watch.state == "ok" and len(run.calls) == 1
    watch.tick(t0 + timedelta(minutes=9, seconds=59))
    assert len(run.calls) == 1
    run.result = Result(0, "{}")
    watch.tick(t0 + timedelta(minutes=10))
    assert watch.state == "missing" and len(run.calls) == 2


def test_a_failing_check_does_not_stop_the_watch(caplog):
    def boom(argv):
        raise RuntimeError("secret detail")

    watch = ServeWatch(boom, PORT, "tailscale")
    watch.tick(datetime(2026, 12, 8, 9, 0).astimezone())
    assert watch.state == "no-tailscale"
    assert "secret detail" not in caplog.text


def test_the_route_answers_the_mac_and_hides_from_the_tailnet(tmp_path, settings, clock):
    from vault_synth.household import HOUSEHOLD

    from household_vault.access.password import PASSWORD_KEY, hash_password
    from household_vault.api.app import create_app
    from household_vault.app_state import build_app_state
    from household_vault.reading.engines import Engines
    from tests.fakes import TruthModels, TruthPages

    people = tmp_path / "household.json"
    people.write_text(HOUSEHOLD.model_dump_json())
    ready = settings.model_copy(update={"household_path": people, "ts_host": HOST})
    state = build_app_state(ready, engines=Engines(TruthPages(), TruthModels()), clock=clock)
    state.store.set_setting(PASSWORD_KEY, hash_password("synthetic-household-password"))
    state.serve.state = "missing"
    app = create_app(state, start_worker=False)
    try:
        mac = TestClient(app, base_url="http://127.0.0.1")
        assert mac.get("/v1/serve-check").json() == {"state": "missing"}
        phone = TestClient(
            app,
            base_url=f"https://{HOST}",
            headers={"Tailscale-User-Login": "a@x"},
        )
        assert phone.get("/v1/serve-check").status_code == 401  # no session: the gate answers
        raw, _ = state.sessions.create("a@x", "test-agent")
        signed_in = TestClient(
            app,
            base_url=f"https://{HOST}",
            headers={"Tailscale-User-Login": "a@x", "Cookie": f"{COOKIE}={raw}"},
        )
        assert signed_in.get("/v1/serve-check").status_code == 404  # signed in: still not told
        loopback_host_with_header = TestClient(
            app,
            base_url="http://127.0.0.1",
            headers={"Tailscale-User-Login": "a@x", "Cookie": f"{COOKIE}={raw}"},
        )
        # a signed-in phone that sends a loopback Host is still a tailnet request, never the Mac
        assert loopback_host_with_header.get("/v1/serve-check").status_code == 404
    finally:
        state.gate.lock()
        state.store.conn.close()


class TestFindTailscale:
    def test_the_configured_command_wins(self):
        found = tailnet.find_tailscale(
            "/opt/custom/tailscale", lambda n: "/x/tailscale", lambda p: True
        )
        assert found == "/opt/custom/tailscale"

    def test_the_one_on_path_comes_next(self):
        found = tailnet.find_tailscale(None, lambda n: "/usr/bin/tailscale", lambda p: True)
        assert found == "/usr/bin/tailscale"

    def test_a_known_location_is_the_last_resort_in_order(self):
        only_homebrew = tailnet.find_tailscale(
            None, lambda n: None, lambda p: p == "/opt/homebrew/bin/tailscale"
        )
        assert only_homebrew == "/opt/homebrew/bin/tailscale"
        both = tailnet.find_tailscale(None, lambda n: None, lambda p: True)
        assert both == "/usr/local/bin/tailscale"
        bundle = tailnet.find_tailscale(None, lambda n: None, lambda p: "Tailscale.app" in p)
        assert bundle == "/Applications/Tailscale.app/Contents/MacOS/Tailscale"

    def test_nowhere_gives_the_bare_name_so_the_check_says_no_tailscale(self):
        assert tailnet.find_tailscale(None, lambda n: None, lambda p: False) == "tailscale"
        assert serve_check(lambda argv: (_ for _ in ()).throw(FileNotFoundError()), PORT) == (
            "no-tailscale"
        )


def test_a_forwarding_header_on_a_loopback_request_is_not_the_mac(tmp_path, settings, clock):
    """The Mac-only route answers 200 to a plain loopback request. The same request with
    X-Forwarded-For (what serve adds, even for a device with no identity headers) is a tailnet
    request with no session, so the gate answers exactly 401."""
    from vault_synth.household import HOUSEHOLD

    from household_vault.api.app import create_app
    from household_vault.app_state import build_app_state
    from household_vault.reading.engines import Engines
    from tests.fakes import TruthModels, TruthPages

    people = tmp_path / "household.json"
    people.write_text(HOUSEHOLD.model_dump_json())
    ready = settings.model_copy(update={"household_path": people, "ts_host": HOST})
    state = build_app_state(ready, engines=Engines(TruthPages(), TruthModels()), clock=clock)
    state.serve.state = "missing"
    app = create_app(state, start_worker=False)
    try:
        mac = TestClient(app, base_url="http://127.0.0.1")
        assert mac.get("/v1/serve-check").status_code == 200  # no headers: the Mac
        marked = TestClient(
            app, base_url="http://127.0.0.1", headers={"X-Forwarded-For": "100.64.0.9"}
        )
        # tailnet request, no session cookie: the gate's 401 comes before the route
        assert marked.get("/v1/serve-check").status_code == 401
    finally:
        state.gate.lock()
        state.store.conn.close()
