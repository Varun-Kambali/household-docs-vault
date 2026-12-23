import sqlite3

import pytest

from household_vault import db
from household_vault.activity import Step
from household_vault.db import SCHEMA_VERSION, connect, migrate
from tests.conftest import back_to_schema, item_id

NEW = {
    ("devices", "person"),
    ("items", "sent_person"),
    ("items", "sent_device"),
    ("activity", "by_name"),
    ("activity", "by_device"),
}


def _columns(conn: sqlite3.Connection) -> set[tuple[str, str]]:
    return {
        (table, r["name"])
        for table in ("devices", "items", "activity")
        for r in conn.execute(f"pragma table_info({table})")
    }


def test_upgrade_from_11_adds_the_columns_and_loses_nothing(store, activity):
    activity.record(None, Step.filed, "filed", "Filed as a bill")
    back_to_schema(store, 11)
    assert not NEW & _columns(store.conn)
    assert migrate(store.conn) == SCHEMA_VERSION
    assert _columns(store.conn) >= NEW
    (old,) = activity.entries()
    assert (old.detail, old.by_name, old.by_device) == ("Filed as a bill", None, None)
    assert migrate(store.conn) == SCHEMA_VERSION


def test_a_paper_that_waits_during_the_upgrade_keeps_the_phone_that_sent_it(store):
    from_phone, from_drive = item_id(store), item_id(store)
    back_to_schema(store, 11)
    store.conn.execute(
        "insert into uploads (client_id, item_id, device_id, pages, created_at)"
        " values ('c1', ?, 'd1', 1, '2026-12-23')",
        (from_phone,),
    )
    migrate(store.conn)
    assert store.item(from_phone).sent_device == "d1"
    assert store.item(from_drive).sent_device is None


def test_a_failed_upgrade_leaves_the_schema_11_database_as_it_was(store, monkeypatch):
    back_to_schema(store, 11)
    monkeypatch.setattr(db, "_SCHEMA_12", db._SCHEMA_12 + "\ncreate table broken (;")
    with pytest.raises(sqlite3.Error):
        migrate(store.conn)
    version = store.conn.execute("select value from meta where key = 'schema_version'")
    assert version.fetchone()[0] == "11" and not NEW & _columns(store.conn)


def test_a_new_database_has_the_columns(tmp_path):
    conn = connect(tmp_path / "n" / "v.db", tmp_path / "vault")
    assert migrate(conn) == SCHEMA_VERSION and _columns(conn) >= NEW
