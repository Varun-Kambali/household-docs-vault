import sqlite3

import pytest

from household_vault import db
from household_vault.db import SCHEMA_VERSION, connect, migrate
from tests.conftest import back_to_schema, item_id, row

NEW = {"moves"}


def _tables(conn: sqlite3.Connection) -> set[str]:
    return {r[0] for r in conn.execute("select name from sqlite_master where type = 'table'")}


def test_upgrade_from_10_adds_the_table_and_loses_nothing(store):
    store.add_document(row("d1", item_id=item_id(store)), [("p1", "owner")], [])
    store.conn.execute("insert into kept_typing values ('a', 'd0', '{}', '2026-12-22')")
    back_to_schema(store, 10)
    assert migrate(store.conn) == SCHEMA_VERSION
    assert _tables(store.conn) >= NEW
    assert store.document("d1") is not None
    assert store.conn.execute("select count(*) from kept_typing").fetchone()[0] == 1
    assert migrate(store.conn) == SCHEMA_VERSION


def test_a_failed_upgrade_leaves_the_schema_10_database_as_it_was(store, monkeypatch):
    back_to_schema(store, 10)
    monkeypatch.setattr(db, "_SCHEMA_11", db._SCHEMA_11 + "\ncreate table broken (;")
    with pytest.raises(sqlite3.Error):
        migrate(store.conn)
    version = store.conn.execute("select value from meta where key = 'schema_version'")
    assert version.fetchone()[0] == "10" and not NEW & _tables(store.conn)


def test_a_new_database_has_the_table(tmp_path):
    conn = connect(tmp_path / "n" / "v.db", tmp_path / "vault")
    assert migrate(conn) == SCHEMA_VERSION and _tables(conn) >= NEW
