"""The nightly run: one backup, 14 kept, summaries rewritten, once a local day."""

import re
import sqlite3
from datetime import date, datetime, timedelta

import pytest

from household_vault import nightly
from household_vault.activity import Step
from household_vault.doctypes import DocType
from household_vault.summary.pdf import summary_path
from household_vault.vaultroot import BACKUP, SECRETS_FILE, VaultGone
from tests.conftest import drop, fileable

pytestmark = pytest.mark.usefixtures("no_real_commands")

NAME = re.compile(r"vault-\d{4}-\d{2}-\d{2}\.db")


def at(hour: int, minute: int = 0, day: int = 20) -> datetime:
    return datetime(2026, 11, day, hour, minute).astimezone()


def backups(vault):
    return sorted(e.name for e in vault.list_dir(BACKUP))


def test_nightly_runs_once_a_day_after_two_and_catches_up_after_sleep(world, activity):
    root, store = world.vault, world.store
    assert not nightly.due(store, at(1, 59))
    assert nightly.due(store, at(2))
    assert nightly.tick(root, store, at(2), activity)
    assert backups(root) == ["vault-2026-11-20.db"]
    assert not nightly.due(store, at(2, 1))
    assert not nightly.tick(root, store, at(23, 59), activity)
    # The Mac slept from 01:00 and woke at 09:00 the next day: one run, then none.
    assert not nightly.due(store, at(1, 0, day=21))
    assert nightly.tick(root, store, at(9, 0, day=21), activity)
    assert not nightly.due(store, at(9, 5, day=21))
    # Three days missed: one run on the first tick, not three.
    assert nightly.tick(root, store, at(10, 0, day=24), activity)
    assert not nightly.due(store, at(10, 1, day=24))
    assert backups(root) == [
        "vault-2026-11-20.db",
        "vault-2026-11-21.db",
        "vault-2026-11-24.db",
    ]


def test_backup_keeps_the_fourteen_newest_and_never_the_secrets_file(vault, store):
    secrets = b"KDBX-bytes-that-must-never-be-copied" * 50
    vault.write_atomic(SECRETS_FILE, secrets)
    vault.mkdirs(BACKUP)
    vault.write_atomic(f"{BACKUP}/notes.txt", b"keep me")
    vault.write_atomic(f"{BACKUP}/vault-2026-11-1.db", b"short date, not mine")
    for d in range(1, 21):
        nightly.run(vault, store, date(2026, 10, d))
    names = backups(vault)
    kept = [n for n in names if NAME.fullmatch(n)]
    assert kept == [f"vault-2026-10-{d:02d}.db" for d in range(7, 21)]
    assert "notes.txt" in names and "vault-2026-11-1.db" in names
    for n in kept:
        assert secrets not in vault.read_bytes(f"{BACKUP}/{n}")
    assert not any(n.endswith(".kdbx") for n in names)


def test_a_same_day_rerun_replaces_that_days_file(vault, store):
    nightly.run(vault, store, date(2026, 11, 20))
    store.set_setting("probe", "later")
    nightly.run(vault, store, date(2026, 11, 20))
    assert backups(vault) == ["vault-2026-11-20.db"]


def test_the_backup_opens_as_a_valid_database_with_the_same_documents(world, tmp_path):
    drop(world.vault, "a.pdf", fileable(DocType.health_policy).data)
    world.drain()
    nightly.run(world.vault, world.store, date(2026, 11, 20))
    copy = tmp_path / "restored.db"
    copy.write_bytes(world.vault.read_bytes(f"{BACKUP}/vault-2026-11-20.db"))
    conn = sqlite3.connect(copy)
    try:
        assert conn.execute("pragma integrity_check").fetchone()[0] == "ok"
        ids = {r[0] for r in conn.execute("select id from documents")}
    finally:
        conn.close()
    assert ids == {d.id for d in world.store.documents_of_type(DocType.health_policy)}
    assert not [p for p in tmp_path.rglob("*") if p.suffix in (".tmp", "-wal", "-journal")]


def test_the_nightly_run_rewrites_every_page_with_the_new_date(world):
    drop(world.vault, "a.pdf", fileable(DocType.health_policy).data)
    world.drain()
    (doc,) = world.store.documents_of_type(DocType.health_policy)
    rel = summary_path(doc.owner, world.store.household())
    before = world.vault.read_bytes(rel)
    nightly.run(world.vault, world.store, date(2026, 12, 5))
    assert world.vault.read_bytes(rel) != before


def test_a_page_failure_does_not_stop_the_backup_or_the_mark(world, activity, monkeypatch):
    drop(world.vault, "a.pdf", fileable(DocType.health_policy).data)
    world.drain()

    def boom(*a, **k):
        raise ValueError("cannot draw")

    monkeypatch.setattr("household_vault.summary.pdf.write_summary", boom)
    assert nightly.tick(world.vault, world.store, at(3), activity)
    assert backups(world.vault) == ["vault-2026-11-20.db"]
    assert not nightly.due(world.store, at(4))
    assert any(e.step is Step.error for e in activity.entries())


def test_a_vault_that_is_gone_leaves_it_unmarked_and_waits_ten_minutes(
    world, activity, monkeypatch
):
    real = world.vault.write_atomic

    def down(rel, data):
        raise VaultGone(f"no such file or folder in the vault: {rel}")

    monkeypatch.setattr(world.vault, "write_atomic", down)
    assert not nightly.tick(world.vault, world.store, at(2, 0), activity)
    assert not nightly.due(world.store, at(2, 9))
    assert nightly.due(world.store, at(2, 10))
    assert not nightly.tick(world.vault, world.store, at(2, 10), activity)
    waits = [e for e in activity.entries() if e.step is Step.waiting]
    assert len(waits) == 1  # one line for the first failure of the day
    monkeypatch.setattr(world.vault, "write_atomic", real)
    assert nightly.tick(world.vault, world.store, at(2, 21), activity)
    assert not nightly.due(world.store, at(2, 40))
    assert backups(world.vault) == ["vault-2026-11-20.db"]


def test_the_worker_ticks_nightly_between_drains(world):
    world.clock.t = at(3)
    world.worker.tick_nightly()
    assert backups(world.vault) == ["vault-2026-11-20.db"]
    world.worker.tick_nightly()
    assert backups(world.vault) == ["vault-2026-11-20.db"]
    world.clock.t = at(3) + timedelta(days=1)
    world.worker.tick_nightly()
    assert len(backups(world.vault)) == 2


def test_a_plain_drain_never_runs_the_nightly_job(world):
    world.clock.t = at(3)
    world.drain()
    assert not world.vault.exists(BACKUP) or backups(world.vault) == []


@pytest.mark.parametrize("junk", ["not a date", ""])
def test_a_damaged_last_run_setting_counts_as_never(store, junk):
    store.set_setting("nightly_last", junk)
    assert nightly.due(store, at(2))


def test_run_forever_ticks_nightly_after_each_drain(world, monkeypatch):
    import threading

    stop = threading.Event()
    world.worker.settings = world.worker.settings.model_copy(update={"poll_seconds": 0})
    calls = []
    monkeypatch.setattr(world.worker, "tick_nightly", lambda: (calls.append(1), stop.set()))
    world.worker.run_forever(stop)
    assert calls == [1]


def test_a_failed_page_write_is_one_activity_line_and_still_marks_the_day(
    world, activity, monkeypatch
):
    def boom(*a, **k):
        raise OSError("disk says no: /secret/path/Mum")

    monkeypatch.setattr("household_vault.nightly.write_all", boom)
    assert nightly.tick(world.vault, world.store, at(3), activity)
    assert not nightly.due(world.store, at(4))
    lines = [e for e in activity.entries() if e.step is Step.error]
    assert len(lines) == 1
    text = repr(lines[0])
    assert "OSError" in text and "secret" not in text and "Mum" not in text


def test_a_failure_on_a_second_day_writes_its_own_line(world, activity, monkeypatch):
    real = world.vault.write_atomic

    def down(rel, data):
        raise VaultGone("gone")

    monkeypatch.setattr(world.vault, "write_atomic", down)
    assert not nightly.tick(world.vault, world.store, at(2, 0), activity)
    assert not nightly.tick(world.vault, world.store, at(2, 10), activity)
    assert not nightly.tick(world.vault, world.store, at(2, 0, day=21), activity)
    assert not nightly.tick(world.vault, world.store, at(2, 10, day=21), activity)
    assert len([e for e in activity.entries() if e.step is Step.waiting]) == 2
    monkeypatch.setattr(world.vault, "write_atomic", real)
    assert nightly.tick(world.vault, world.store, at(2, 21, day=21), activity)


def test_a_clock_going_backwards_across_two_does_not_run_twice(world, activity):
    assert nightly.tick(world.vault, world.store, at(2, 5), activity)
    assert not nightly.tick(world.vault, world.store, at(1, 50), activity)  # back before 02:00
    assert not nightly.tick(world.vault, world.store, at(2, 5), activity)  # forward again
    assert not nightly.tick(world.vault, world.store, at(2, 30), activity)
    assert backups(world.vault) == ["vault-2026-11-20.db"]


def test_an_unexpected_error_waits_ten_minutes_and_writes_one_line_a_day(
    world, activity, monkeypatch
):
    root, store = world.vault, world.store
    calls = []

    def broken(*args, **kwargs):
        calls.append(1)
        raise sqlite3.OperationalError("database is locked")

    monkeypatch.setattr(nightly, "run", broken)
    assert not nightly.tick(root, store, at(2), activity)
    assert len(calls) == 1
    assert not nightly.due(store, at(2, 5))  # not again on the next 5-second poll
    assert not nightly.tick(root, store, at(2, 5), activity) and len(calls) == 1
    assert nightly.due(store, at(2, 11))  # after the ten minutes it tries again
    assert not nightly.tick(root, store, at(2, 11), activity) and len(calls) == 2
    lines = [e for e in activity.entries() if e.step is Step.error]
    assert len(lines) == 1 and "OperationalError" in lines[0].detail
    assert "locked" not in lines[0].detail  # the type only, never the message
