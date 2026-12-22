import sqlite3

import pytest

from household_vault import db
from household_vault.db import SCHEMA_VERSION, connect, migrate
from tests.conftest import back_to_schema, item_id, row


def _tables(conn: sqlite3.Connection) -> set[str]:
    return {r[0] for r in conn.execute("select name from sqlite_master where type = 'table'")}


def test_upgrade_from_8_adds_the_kept_typing_and_loses_nothing(store):
    store.add_document(row("d1", item_id=item_id(store)), [("p1", "owner")], [])
    store.set_notes("d1", "Blue folder", "")
    back_to_schema(store, 8)
    assert migrate(store.conn) == SCHEMA_VERSION
    assert "kept_typing" in _tables(store.conn)
    assert store.notes_of("d1").paper == "Blue folder"
    assert migrate(store.conn) == SCHEMA_VERSION


def test_a_failed_upgrade_leaves_the_schema_8_database_as_it_was(store, monkeypatch):
    back_to_schema(store, 8)
    monkeypatch.setattr(db, "_SCHEMA_9", db._SCHEMA_9 + "\ncreate table broken (;")
    with pytest.raises(sqlite3.Error):
        migrate(store.conn)
    version = store.conn.execute("select value from meta where key = 'schema_version'")
    assert version.fetchone()[0] == "8" and "kept_typing" not in _tables(store.conn)


def test_a_new_database_has_the_kept_typing(tmp_path):
    conn = connect(tmp_path / "n" / "v.db", tmp_path / "vault")
    assert migrate(conn) == SCHEMA_VERSION and "kept_typing" in _tables(conn)


def test_the_leak_scan_covers_the_kept_typing(store, tmp_path, vault):
    from household_vault.leakscan import scan_outputs

    store.conn.execute(
        "insert into kept_typing (sha256, from_doc, typed, kept_at) values (?, ?, ?, ?)",
        ("a" * 64, "d1", '{"paper": "4111 1111 1111 1111"}', "2026-12-22T00:00:00+00:00"),
    )
    (tmp_path / "logs").mkdir(exist_ok=True)
    hits = scan_outputs(vault, tmp_path / "db" / "vault.db", tmp_path / "logs")
    assert any("vault.db:kept_typing.typed" in h for h in hits), hits
