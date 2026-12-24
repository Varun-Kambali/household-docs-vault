"""What is removed or undone leaves no words behind: not in the database file, and not in the
nightly copy of it."""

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


def _live_bytes(world) -> bytes:
    world.store.conn.execute("pragma wal_checkpoint(truncate)")
    return _database(world).read_bytes()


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
    assert SAID.encode() in _live_bytes(world)
    assert PRINTED.encode() in _live_bytes(world)
    return item


@pytest.mark.parametrize("how", ["remove", "undo"])
def test_no_word_is_left_in_the_file_or_the_copy(make_world, listener, how):  # noqa: F811
    world = t._ready(make_world())
    item = _filed(world, listener)

    getattr(world.filer, how)(item.document_id)
    copy = nightly.backup(world.vault, world.store, world.clock().date() + timedelta(days=1))

    for word in (SAID, PRINTED):
        assert word.encode() not in _live_bytes(world), f"{word} in the live file"
        assert word.encode() not in world.vault.read_bytes(copy), f"{word} in the copy"


def test_a_copy_loses_what_was_removed_before_this_change(make_world, listener):  # noqa: F811
    world = t._ready(make_world())
    conn = world.store.conn
    item = _filed(world, listener)
    conn.execute("pragma secure_delete = off")
    conn.execute("insert into search_text (search_text, rank) values ('secure-delete', 0)")
    world.filer.remove(item.document_id)
    assert PRINTED.encode() in _live_bytes(world)  # as an older version of the app left it

    copy = nightly.backup(world.vault, world.store, world.clock().date() + timedelta(days=1))

    data = world.vault.read_bytes(copy)
    assert SAID.encode() not in data
    assert PRINTED.encode() not in data
