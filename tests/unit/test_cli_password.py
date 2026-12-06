import getpass

import pytest

from household_vault.access.password import PASSWORD_KEY, verify_password
from household_vault.access.sessions import SessionStore
from household_vault.cli import main
from household_vault.db import Store, connect, migrate
from tests.conftest import HOUSEHOLD_PASSWORD, NEW_HOUSEHOLD_PASSWORD, WRONG_PASSWORD_GUESS


@pytest.fixture
def dev_env(tmp_path, monkeypatch, fast_hashing):
    for name, path in (
        ("VAULT_ROOT", "vault"),
        ("VAULT_DB", "v.db"),
        ("VAULT_LOG_DIR", "logs"),
        ("VAULT_HOUSEHOLD", "h.json"),
    ):
        monkeypatch.setenv(name, str(tmp_path / path))
    monkeypatch.setenv("VAULT_READER", "stand-in")
    return tmp_path


def _answers(monkeypatch, *given):
    asked = []
    queue = list(given)

    def fake(prompt=""):
        asked.append(prompt)
        return queue.pop(0)

    monkeypatch.setattr(getpass, "getpass", fake)
    return asked


def _store(tmp_path) -> Store:
    conn = connect(tmp_path / "v.db", tmp_path / "vault")
    migrate(conn)
    return Store(conn)


def test_vault_password_sets_and_replacing_signs_everyone_out(dev_env, monkeypatch, capsys, clock):
    asked = _answers(monkeypatch, HOUSEHOLD_PASSWORD, HOUSEHOLD_PASSWORD)
    main(["password"])
    assert len(asked) == 2  # asked twice
    store = _store(dev_env)
    stored = store.setting(PASSWORD_KEY)
    assert stored and verify_password(stored, HOUSEHOLD_PASSWORD)
    assert HOUSEHOLD_PASSWORD not in capsys.readouterr().out
    raw, _ = SessionStore(store, clock).create("a@x", "Android")
    store.conn.close()

    _answers(monkeypatch, NEW_HOUSEHOLD_PASSWORD, NEW_HOUSEHOLD_PASSWORD)
    main(["password"])
    store = _store(dev_env)
    assert verify_password(store.setting(PASSWORD_KEY), NEW_HOUSEHOLD_PASSWORD)
    assert SessionStore(store, clock).find(raw, "a@x") is None
    store.conn.close()


def test_a_mismatch_or_a_short_password_is_refused(dev_env, monkeypatch, capsys):
    _answers(monkeypatch, HOUSEHOLD_PASSWORD, WRONG_PASSWORD_GUESS)
    with pytest.raises(SystemExit) as stop:
        main(["password"])
    assert stop.value.code == 2
    _answers(monkeypatch, "short", "short")
    with pytest.raises(SystemExit):
        main(["password"])
    store = _store(dev_env)
    assert store.setting(PASSWORD_KEY) is None
    store.conn.close()
