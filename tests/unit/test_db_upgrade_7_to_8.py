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


def test_upgrade_from_7_adds_push_subscriptions(store):
    iid = item_id(store)
    store.add_document(row("d1", item_id=iid), [("p1", "owner")], [])
    store.set_setting("keep", "me")
    store.conn.execute(
        "insert into devices (id, name, platform, created_at, last_used_at) values (?, ?, ?, ?, ?)",
        ("dev1", "Phone", "iphone", "2026-12-01T00:00:00+00:00", "2026-12-01T00:00:00+00:00"),
    )
    store.conn.execute(
        "insert into calendar_links"
        " (token_hash, device_id, device_name, login, kind, created_at, revoked_at)"
        " values (?, ?, ?, ?, ?, ?, null)",
        ("a" * 64, "dev1", "Phone", "a@x", "feed", "2026-12-01T00:00:00+00:00"),
    )
    store.conn.execute("drop table push_subscriptions")
    store.conn.execute("update meta set value = '7' where key = 'schema_version'")

    assert migrate(store.conn) == SCHEMA_VERSION == 8
    assert "push_subscriptions" in _tables(store.conn)
    assert _columns(store.conn, "push_subscriptions") == [
        ("device_id", "text", 0, 1),
        ("endpoint", "text", 1, 0),
        ("keys", "text", 1, 0),
        ("created_at", "text", 1, 0),
    ]
    assert store.conn.execute("select id from documents").fetchone()[0] == "d1"
    assert store.setting("keep") == "me"
    assert store.conn.execute("select device_id from calendar_links").fetchone()[0] == "dev1"
    assert migrate(store.conn) == 8


def test_a_failed_upgrade_leaves_the_schema_7_database_as_it_was(store, monkeypatch):
    store.conn.execute("drop table push_subscriptions")
    store.conn.execute("update meta set value = '7' where key = 'schema_version'")
    monkeypatch.setattr(db, "_SCHEMA_8", db._SCHEMA_8 + "\ncreate table broken (;")

    with pytest.raises(sqlite3.Error):
        migrate(store.conn)
    assert (
        store.conn.execute("select value from meta where key='schema_version'").fetchone()[0] == "7"
    )
    assert "push_subscriptions" not in _tables(store.conn)


def test_a_new_database_is_at_version_8_and_has_push_subscriptions(tmp_path):
    conn = connect(tmp_path / "n" / "v.db", tmp_path / "vault")
    assert migrate(conn) == 8
    assert "push_subscriptions" in _tables(conn)
    assert [c[0] for c in _columns(conn, "push_subscriptions")] == [
        "device_id",
        "endpoint",
        "keys",
        "created_at",
    ]


def test_the_leak_scan_covers_push_subscriptions(store, tmp_path, vault):
    from household_vault.leakscan import scan_outputs

    card = "4111 1111 1111 1111"
    store.conn.execute(
        "insert into push_subscriptions (device_id, endpoint, keys, created_at)"
        " values (?, ?, ?, ?)",
        (
            f"dev-{card}",
            "https://fcm.googleapis.com/fcm/send/token",
            "{}",
            "2026-12-01T00:00:00+00:00",
        ),
    )
    (tmp_path / "logs").mkdir(exist_ok=True)
    db_path = tmp_path / "db" / "vault.db"
    hits = scan_outputs(vault, db_path, tmp_path / "logs")
    assert any("vault.db:push_subscriptions.device_id" in h for h in hits), hits
