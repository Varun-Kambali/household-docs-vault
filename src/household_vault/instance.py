"""One app process to a database. The worker ends and requeues every job that is `running` when
it starts, so a second `vault run`, `vault process` or `vault index --rebuild` on the same
database would take the first one's work away. The first process holds an exclusive lock on a
file beside the database for as long as it lives; the operating system drops it when it ends,
however it ends."""

import fcntl
import os
from pathlib import Path
from typing import IO

ALREADY_RUNNING = "The app is already running (the launch agent?)."

_held: dict[Path, IO[bytes]] = {}


class AlreadyRunning(Exception):
    """Another process holds the lock for this database."""


def lock_path(db_path: Path) -> Path:
    return db_path.with_name(db_path.name + ".lock")


def acquire(db_path: Path) -> None:
    """Take the lock for this database and keep it until the process ends. A second call in the
    same process for the same database is fine. Raises `AlreadyRunning` when another process
    has it."""
    path = lock_path(db_path.absolute())
    if path in _held:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    handle = os.fdopen(os.open(path, os.O_RDWR | os.O_CREAT, 0o600), "r+b")
    try:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        handle.close()
        raise AlreadyRunning(ALREADY_RUNNING) from None
    _held[path] = handle


def release(db_path: Path) -> None:
    """Let go of the lock (a test, or a command that is finished with the database)."""
    handle = _held.pop(lock_path(db_path.absolute()), None)
    if handle is not None:
        handle.close()
