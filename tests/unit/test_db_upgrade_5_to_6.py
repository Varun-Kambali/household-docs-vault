import sqlite3

import pytest

from household_vault import db
from household_vault.db import SCHEMA_VERSION, connect, migrate
from tests.conftest import item_id, row


def _tables(conn: sqlite3.Connection) -> set[str]:
    return {r[0] for r in conn.execute("select name from sqlite_master where type = 'table'")}


def _columns(conn: sqlite3.Connection, table: str) -> list[tuple[str, str, int, int]]:
    return [
        (r["name"], r["type"].lower(), r["notnull"], r["pk"])
        for r in conn.execute(f'pragma table_info("{table}")')
    ]


def test_upgrade_from_5_adds_the_reveal_log(store):
    iid = item_id(store)
    store.add_document(row("d1", item_id=iid), [("p1", "owner")], [])
    store.set_setting("keep", "me")
    store.conn.execute(
        "insert into devices (id, name, platform, created_at, last_used_at) values (?, ?, ?, ?, ?)",
        ("dev1", "Phone", "iphone", "2026-12-01T00:00:00+00:00", "2026-12-01T00:00:00+00:00"),
    )
    store.conn.execute(
        "insert into uploads (client_id, item_id, device_id, staged, pages, created_at)"
        " values (?, ?, ?, ?, ?, ?)",
        ("cid-1", iid, "dev1", None, 1, "2026-12-01T00:00:00+00:00"),
    )
    store.conn.execute("drop table push_subscriptions")
    store.conn.execute("drop table calendar_links")
    store.conn.execute("drop table reveal_log")
    store.conn.execute("update meta set value = '5' where key = 'schema_version'")

    assert migrate(store.conn) == SCHEMA_VERSION == 8
    assert "reveal_log" in _tables(store.conn)
    assert _columns(store.conn, "reveal_log") == [
        ("id", "integer", 0, 1),
        ("document_id", "text", 1, 0),
        ("device_id", "text", 1, 0),
        ("at", "text", 1, 0),
    ]
    assert store.conn.execute("select id from documents").fetchone()[0] == "d1"
    assert store.setting("keep") == "me"
    assert store.conn.execute("select client_id from uploads").fetchone()[0] == "cid-1"
    assert migrate(store.conn) == 8


def test_a_failed_upgrade_leaves_the_schema_5_database_as_it_was(store, monkeypatch):
    store.conn.execute("drop table push_subscriptions")
    store.conn.execute("drop table calendar_links")
    store.conn.execute("drop table reveal_log")
    store.conn.execute("update meta set value = '5' where key = 'schema_version'")
    monkeypatch.setattr(db, "_SCHEMA_6", db._SCHEMA_6 + "\ncreate table broken (;")

    with pytest.raises(sqlite3.Error):
        migrate(store.conn)
    assert (
        store.conn.execute("select value from meta where key='schema_version'").fetchone()[0] == "5"
    )
    assert "reveal_log" not in _tables(store.conn)


def test_a_new_database_is_at_version_6_and_has_reveal_log(tmp_path):
    conn = connect(tmp_path / "n" / "v.db", tmp_path / "vault")
    assert migrate(conn) == SCHEMA_VERSION
    assert "reveal_log" in _tables(conn)
    assert [c[0] for c in _columns(conn, "reveal_log")] == [
        "id",
        "document_id",
        "device_id",
        "at",
    ]


def test_the_leak_scan_covers_reveal_log(store, tmp_path, vault):
    from household_vault.leakscan import scan_outputs

    card = "4111 1111 1111 1111"
    store.conn.execute(
        "insert into reveal_log (document_id, device_id, at) values (?, ?, ?)",
        (f"doc-{card}", f"dev-{card}", "2026-12-01T00:00:00+00:00"),
    )
    (tmp_path / "logs").mkdir(exist_ok=True)
    db_path = tmp_path / "db" / "vault.db"
    hits = scan_outputs(vault, db_path, tmp_path / "logs")
    assert any("vault.db:reveal_log.document_id" in h for h in hits), hits
    assert any("vault.db:reveal_log.device_id" in h for h in hits), hits
