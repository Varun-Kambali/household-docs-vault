"""`vault calendar connect | send | status | disconnect --app`, on a made-up home folder."""

import builtins
import getpass
import stat
from datetime import datetime, timedelta

import pytest

from household_vault import cli
from household_vault.db import Store, connect, migrate
from household_vault.gcal import client as client_module
from household_vault.gcal.client import SendResult
from household_vault.gcal.config import GcalConfig, load, save
from tests.conftest import HOUSEHOLD, add_doc

URL = "https://script.google.com/macros/s/AKfycbTESTTESTTESTTESTTEST_-0123/exec"
SECRET = "ab" * 32


@pytest.fixture
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path))
    folder = tmp_path / "Library" / "Application Support" / "household-vault"
    folder.mkdir(parents=True)
    (tmp_path / "vault").mkdir()
    (folder / "config.toml").write_text(
        f'vault_root = "{tmp_path / "vault"}"\nts_host = "mac.example.ts.net"\n'
    )
    store = open_store(folder)
    store.set_household(HOUSEHOLD)
    due = (datetime.now().date() + timedelta(days=90)).isoformat()
    add_doc(store, "d1", "vehicle_policy", {"insurer": "Tata AIG", "end_date": due}, ["x"])
    store.conn.close()
    return folder


def open_store(folder) -> Store:
    conn = connect(folder / "vault.db", folder.parent / "vault")
    migrate(conn)
    return Store(conn)


@pytest.fixture
def google(monkeypatch):
    """Stands in for the script: what it was sent, and what it answers next."""

    class Google:
        def __init__(self) -> None:
            self.results: list[SendResult] = []
            self.sent: list[tuple[GcalConfig, list]] = []

    fake = Google()

    def send(self, events):
        fake.sent.append((self._config, list(events)))
        return fake.results.pop(0) if fake.results else SendResult("ok", added=len(events))

    monkeypatch.setattr(client_module.GcalClient, "send", send)
    return fake


def answer(monkeypatch, url: str = URL, secret: str = SECRET) -> None:
    monkeypatch.setattr(builtins, "input", lambda _prompt="": url)
    monkeypatch.setattr(getpass, "getpass", lambda _prompt="": secret)


def run(*args: str) -> None:
    cli.main(["calendar", *args, "--app"])


def test_connect_sends_first_and_then_keeps_the_connection(home, google, monkeypatch, capsys):
    answer(monkeypatch, f"  {URL}\n", f" {SECRET} ")
    run("connect")
    out = capsys.readouterr().out
    assert "Connected" in out and "3 added" in out
    assert URL not in out and SECRET not in out
    path = home / "gcal.json"
    assert load(path) == GcalConfig(URL, SECRET)
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    ((config, events),) = google.sent
    assert config == GcalConfig(URL, SECRET) and len(events) == 3
    assert "https://mac.example.ts.net/doc/d1" in events[0].details


@pytest.mark.parametrize(
    ("url", "secret", "words"),
    [
        ("https://script.google.com/home/projects/x/edit", SECRET, "/exec"),
        (URL, "hunter2", "newSecret"),
    ],
)
def test_connect_refuses_a_wrong_paste_without_repeating_it(
    home, google, monkeypatch, capsys, url, secret, words
):
    answer(monkeypatch, url, secret)
    with pytest.raises(SystemExit):
        run("connect")
    err = capsys.readouterr().err
    assert words in err and "hunter2" not in err and "projects/x" not in err
    assert google.sent == [] and not (home / "gcal.json").exists()


def test_a_refused_connect_keeps_nothing_and_says_what_to_do(home, google, monkeypatch, capsys):
    answer(monkeypatch)
    google.results = [SendResult("refused", problem="wrong secret")]
    with pytest.raises(SystemExit):
        run("connect")
    assert "newSecret" in capsys.readouterr().err
    assert not (home / "gcal.json").exists()
    run("status")
    assert "not connected" in capsys.readouterr().out


def test_a_refused_new_connection_leaves_the_old_one(home, google, monkeypatch, capsys):
    old = GcalConfig(URL.replace("0123", "9999"), "cd" * 32)
    save(home / "gcal.json", old)
    answer(monkeypatch)
    google.results = [SendResult("refused", problem="sign in")]
    with pytest.raises(SystemExit):
        run("connect")
    assert "Anyone" in capsys.readouterr().err
    assert load(home / "gcal.json") == old


def test_send_and_status(home, google, monkeypatch, capsys):
    save(home / "gcal.json", GcalConfig(URL, SECRET))
    run("status")
    assert "nothing sent yet" in capsys.readouterr().out
    run("send")
    assert "3 added" in capsys.readouterr().out
    run("status")
    assert "Google Calendar: up to date" in capsys.readouterr().out
    google.results = [SendResult("not_set_up", problem="calendar missing")]
    with pytest.raises(SystemExit):
        run("send")
    assert "setUp" in capsys.readouterr().err
    run("status")
    out = capsys.readouterr().out
    assert "could not be updated" in out and "setUp" in out


def test_send_without_a_connection_says_so(home, google, capsys):
    with pytest.raises(SystemExit):
        run("send")
    assert "vault calendar connect --app" in capsys.readouterr().err
    assert google.sent == []


def test_disconnect_empties_the_calendar_and_forgets(home, google, capsys):
    save(home / "gcal.json", GcalConfig(URL, SECRET))
    run("send")
    run("disconnect")
    assert google.sent[-1][1] == []
    assert not (home / "gcal.json").exists()
    assert "Disconnected" in capsys.readouterr().out
    store = open_store(home)
    assert not store.setting("gcal_sent") and not store.setting("gcal_ok_at")
    store.conn.close()
    run("disconnect")
    assert "not connected" in capsys.readouterr().out


def test_disconnect_with_google_away_says_what_is_left(home, google, capsys):
    save(home / "gcal.json", GcalConfig(URL, SECRET))
    google.results = [SendResult("failed", problem="no connection")]
    run("disconnect")
    assert "delete the Arca calendar" in capsys.readouterr().out
    assert not (home / "gcal.json").exists()


def test_the_sample_vault_cannot_be_connected(home, google, capsys):
    with pytest.raises(SystemExit):
        cli.main(["calendar", "connect"])
    assert "--app" in capsys.readouterr().err


def test_every_problem_has_a_sentence():
    from household_vault.gcal.client import PROBLEMS

    assert set(PROBLEMS) == {*client_module._OUTCOMES, "unknown"}
    for word in ("calendar missing", "not set up", "bad request"):
        assert "vault calendar send --app" in PROBLEMS[word], "the fix is not over until it is sent"


@pytest.mark.parametrize("action", ["connect", "send"])
def test_without_a_database_nothing_is_sent(home, google, monkeypatch, capsys, action):
    save(home / "gcal.json", GcalConfig(URL, SECRET))
    answer(monkeypatch)
    (home / "vault.db").unlink()
    with pytest.raises(SystemExit):
        run(action)
    assert "database" in capsys.readouterr().err
    assert google.sent == [] and not (home / "vault.db").exists()


def test_a_connect_cut_off_half_way_says_what_may_be_left(home, google, monkeypatch, capsys):
    answer(monkeypatch)
    google.results = [SendResult("failed", problem="google error")]
    with pytest.raises(SystemExit):
        run("connect")
    err = capsys.readouterr().err
    assert "Nothing was connected" in err and "may already be in the Arca calendar" in err


def test_connecting_another_script_says_the_first_calendar_is_not_emptied(
    home, google, monkeypatch, capsys
):
    save(home / "gcal.json", GcalConfig(URL.replace("0123", "9999"), "cd" * 32))
    answer(monkeypatch)
    run("connect")
    assert "another Google account" in capsys.readouterr().out
    run("connect")
    assert "another Google account" not in capsys.readouterr().out
