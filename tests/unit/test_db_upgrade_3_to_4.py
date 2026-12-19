from household_vault.db import SCHEMA_VERSION, connect, migrate
from tests.conftest import item_id, row


def _tables(conn) -> set[str]:
    return {r[0] for r in conn.execute("select name from sqlite_master where type = 'table'")}


def test_upgrade_from_3_keeps_data_and_adds_the_tables(store):
    store.add_document(row("d1", item_id=item_id(store)), [("p1", "owner")], [])
    store.set_setting("keep", "me")
    store.conn.execute("drop table push_subscriptions")
    store.conn.execute("drop table calendar_links")
    store.conn.execute("drop table reveal_log")
    store.conn.execute("drop table uploads")
    store.conn.execute("drop table sessions")
    store.conn.execute("drop table devices")
    store.conn.execute("update meta set value = '3' where key = 'schema_version'")
    assert migrate(store.conn) == SCHEMA_VERSION == 8
    assert {"devices", "sessions"} <= _tables(store.conn)
    assert store.conn.execute("select id from documents").fetchone()[0] == "d1"
    assert store.setting("keep") == "me"
    assert migrate(store.conn) == SCHEMA_VERSION


def test_a_failed_upgrade_leaves_the_schema_3_database_as_it_was(store, monkeypatch):
    import sqlite3

    import pytest

    from household_vault import db

    store.conn.execute("drop table push_subscriptions")
    store.conn.execute("drop table calendar_links")
    store.conn.execute("drop table reveal_log")
    store.conn.execute("drop table uploads")
    store.conn.execute("drop table sessions")
    store.conn.execute("drop table devices")
    store.conn.execute("update meta set value = '3' where key = 'schema_version'")
    monkeypatch.setattr(db, "_SCHEMA_4", db._SCHEMA_4 + "\ncreate table broken (;")
    with pytest.raises(sqlite3.Error):
        migrate(store.conn)
    assert (
        store.conn.execute("select value from meta where key='schema_version'").fetchone()[0] == "3"
    )
    assert not {"devices", "sessions"} & _tables(store.conn)


def test_a_new_database_has_the_tables(tmp_path):
    conn = connect(tmp_path / "n" / "v.db", tmp_path / "vault")
    assert migrate(conn) == SCHEMA_VERSION
    assert {"devices", "sessions"} <= _tables(conn)
