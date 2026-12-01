"""One app process to a database (Task 50, review finding I6)."""

import fcntl
import subprocess
import sys

import pytest

from household_vault import cli, instance


def other_process_holds(db_path):
    """A real second process that holds the lock until its stdin closes."""
    code = (
        "import fcntl, sys\n"
        "h = open(sys.argv[1], 'a+b')\n"
        "fcntl.flock(h, fcntl.LOCK_EX | fcntl.LOCK_NB)\n"
        "print('held', flush=True)\n"
        "sys.stdin.read()\n"
    )
    path = instance.lock_path(db_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    proc = subprocess.Popen(
        [sys.executable, "-I", "-c", code, str(path)],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    )
    assert proc.stdout.readline().strip() == "held"
    return proc


def stop(proc):
    proc.stdin.close()
    proc.wait(timeout=10)


def test_a_second_process_cannot_take_the_lock(tmp_path):
    db = tmp_path / "state" / "vault.db"
    proc = other_process_holds(db)
    try:
        with pytest.raises(instance.AlreadyRunning, match="already running"):
            instance.acquire(db)
    finally:
        stop(proc)
    instance.acquire(db)  # the other process is gone, so the lock is free
    instance.acquire(db)  # and asking again in the same process is fine
    instance.release(db)


def test_the_lock_is_held_until_released_and_blocks_a_plain_flock(tmp_path):
    db = tmp_path / "vault.db"
    instance.acquire(db)
    try:
        with open(instance.lock_path(db), "a+b") as other, pytest.raises(OSError):
            fcntl.flock(other, fcntl.LOCK_EX | fcntl.LOCK_NB)
    finally:
        instance.release(db)
    with open(instance.lock_path(db), "a+b") as other:
        fcntl.flock(other, fcntl.LOCK_EX | fcntl.LOCK_NB)


@pytest.mark.parametrize("command", [["run"], ["process"], ["index", "--rebuild"]])
def test_run_process_and_index_exit_at_once_when_the_app_is_running(
    settings, monkeypatch, capsys, command
):
    monkeypatch.setattr(cli, "_settings", lambda app=False: settings)
    proc = other_process_holds(settings.db_path)
    try:
        with pytest.raises(SystemExit) as stopped:
            cli.main(command)
    finally:
        stop(proc)
    assert stopped.value.code == 2
    assert "The app is already running (the launch agent?)" in capsys.readouterr().err
    assert not settings.db_path.exists()  # the database was not even opened
