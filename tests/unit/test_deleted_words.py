"""What is removed or undone leaves no words behind: not in the database file, and not in the
nightly copy of it."""

import sqlite3
import time
from datetime import timedelta
from pathlib import Path

import pytest

from household_vault import nightly
from household_vault.search.index import KeywordIndex
from tests.unit import test_worker_visits as t
from tests.unit.test_worker_visits import listener  # noqa: F401

SAID, PRINTED = "zyxadrine", "qorvanil"


def _database(world) -> Path:
    return Path(world.store.conn.execute("pragma database_list").fetchone()[2])


def _on_disk(world) -> bytes:
    """The database and its write-ahead log, as the app left them."""
    path = _database(world)
    log = path.with_name(path.name + "-wal")
    return path.read_bytes() + (log.read_bytes() if log.exists() else b"")


def _filed(world, listener):  # noqa: F811
    """A heard recording whose paper also has printed lines of its own, indexed for search."""
    listener.says(*[f"{t.WORDS} number {n}" for n in range(400)])
    item = t._file(world)
    with world.store.transaction():
        for n in range(400):
            world.store.conn.execute(
                "insert into lines (document_id, page, idx, text, box, confidence)"
                " values (?, 0, ?, ?, '[0, 0, 1, 1]', 1.0)",
                (item.document_id, n, f"{PRINTED} five milligrams row {n}"),
            )
        KeywordIndex(world.store).add(item.document_id)
    assert SAID.encode() in _on_disk(world)
    assert PRINTED.encode() in _on_disk(world)
    return item


@pytest.mark.parametrize("how", ["remove", "undo"])
def test_no_word_is_left_in_the_file_or_the_copy(make_world, listener, how):  # noqa: F811
    world = t._ready(make_world())
    item = _filed(world, listener)

    getattr(world.filer, how)(item.document_id)
    copy = nightly.backup(world.vault, world.store, world.clock().date() + timedelta(days=1))

    for word in (SAID, PRINTED):
        assert word.encode() not in _on_disk(world), f"{word} on the Mac"
        assert word.encode() not in world.vault.read_bytes(copy), f"{word} in the copy"


def test_a_copy_loses_what_was_removed_before_this_change(make_world, listener):  # noqa: F811
    world = t._ready(make_world())
    conn = world.store.conn
    item = _filed(world, listener)
    conn.execute("pragma secure_delete = off")
    conn.execute("insert into search_text (search_text, rank) values ('secure-delete', 0)")
    world.filer.remove(item.document_id)
    assert PRINTED.encode() in _on_disk(world)  # as an older version of the app left it

    copy = nightly.backup(world.vault, world.store, world.clock().date() + timedelta(days=1))

    data = world.vault.read_bytes(copy)
    assert SAID.encode() not in data
    assert PRINTED.encode() not in data


def test_another_reader_does_not_hold_up_a_removal(make_world, listener):  # noqa: F811
    world = t._ready(make_world())
    item = _filed(world, listener)
    other = sqlite3.connect(_database(world), isolation_level=None)
    other.execute("begin")
    other.execute("select count(*) from sentences").fetchone()

    began = time.monotonic()
    world.filer.remove(item.document_id)
    assert time.monotonic() - began < 2  # the log is skipped, not waited for
    assert world.store.conn.execute("pragma busy_timeout").fetchone()[0] == 5000

    other.close()
    nightly.backup(world.vault, world.store, world.clock().date() + timedelta(days=1))
    assert SAID.encode() not in _on_disk(world)
    assert PRINTED.encode() not in _on_disk(world)


def test_the_copy_is_rebuilt_without_a_temporary_file(make_world, monkeypatch):
    world = make_world()
    said: list[str] = []
    real = sqlite3.connect

    def watched(*args, **kwargs):
        conn = real(*args, **kwargs)
        conn.set_trace_callback(said.append)
        return conn

    monkeypatch.setattr(nightly.sqlite3, "connect", watched)
    nightly.backup(world.vault, world.store, world.clock().date())

    assert said.index("pragma temp_store = memory") < said.index("vacuum")
