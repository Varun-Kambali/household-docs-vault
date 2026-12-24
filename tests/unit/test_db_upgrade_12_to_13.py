import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest

from household_vault import db
from household_vault.activity import Step
from household_vault.db import SCHEMA_VERSION, connect, migrate
from household_vault.doctypes import DocType
from household_vault.search.index import KeywordIndex
from tests.conftest import add_doc, back_to_schema, item_id

NEW = {"visits", "sentences"}


def _tables(conn: sqlite3.Connection) -> set[str]:
    return {r[0] for r in conn.execute("select name from sqlite_master where type = 'table'")}


def _everything(conn: sqlite3.Connection) -> dict[str, list[tuple]]:
    """Every row of every table. The search and vector tables are kept by the app and are read
    like any other. The index's own storage is left out: an upgrade sets an option in it."""
    return {
        table: sorted((tuple(r) for r in conn.execute(f'select * from "{table}"')), key=repr)
        for table in _tables(conn) - NEW - {"meta", "search_text_data", "search_text_config"}
    }


def _index_overwrites(conn: sqlite3.Connection) -> bool:
    row = conn.execute("select v from search_text_config where k = 'secure-delete'").fetchone()
    return row is not None and row[0] == 1


def _a_family(store, activity) -> None:
    add_doc(store, "d1", DocType.tax_invoice, {"seller": "Croma"}, ["Tax invoice"])
    add_doc(store, "r1", DocType.visit_recording, {"patient": "x"}, [])
    KeywordIndex(store).add("d1")
    store.set_notes("d1", "drawer", "mail")
    store.add_custom_reminder("d1", store.now().date(), "Renew")
    waiting = item_id(store)
    store.enqueue(waiting, "process")
    activity.record(waiting, Step.filed, "filed", "Filed as a bill")


def test_upgrade_from_12_adds_the_tables_and_loses_nothing(store, activity):
    _a_family(store, activity)
    back_to_schema(store, 12)
    before = _everything(store.conn)
    meta = store.conn.execute("select * from meta where key != 'schema_version'").fetchall()
    assert not NEW & _tables(store.conn)
    assert before["search_text"]
    assert not _index_overwrites(store.conn)
    assert migrate(store.conn) == SCHEMA_VERSION == 13
    assert _index_overwrites(store.conn)
    assert [h.document_id for h in KeywordIndex(store).search("croma")][:1] == ["d1"]
    store.conn.execute("insert into search_text (search_text, rank) values ('integrity-check', 1)")
    assert _tables(store.conn) >= NEW
    assert _everything(store.conn) == before
    assert store.conn.execute("select * from meta where key != 'schema_version'").fetchall() == meta
    assert store.conn.execute("pragma foreign_key_check").fetchall() == []
    assert migrate(store.conn) == SCHEMA_VERSION


def test_a_failed_upgrade_leaves_the_schema_12_database_as_it_was(store, activity, monkeypatch):
    _a_family(store, activity)
    back_to_schema(store, 12)
    before = _everything(store.conn)
    monkeypatch.setattr(db, "_SCHEMA_13", db._SCHEMA_13 + "create table broken (;\n")
    with pytest.raises(sqlite3.Error):
        migrate(store.conn)
    version = store.conn.execute("select value from meta where key = 'schema_version'")
    assert version.fetchone()[0] == "12" and not NEW & _tables(store.conn)
    assert _everything(store.conn) == before


_KILLED = """
import os, sys
from pathlib import Path
from household_vault import db

conn = db.connect(Path(sys.argv[1]), Path(sys.argv[2]))
conn.create_function("die", 0, lambda: os._exit(9))
db._SCHEMA_13 += "select die();\\n"
db.migrate(conn)
"""


def test_the_app_killed_halfway_through_the_upgrade_loses_nothing(store, activity, tmp_path: Path):
    _a_family(store, activity)
    back_to_schema(store, 12)
    before = _everything(store.conn)
    path = store.conn.execute("pragma database_list").fetchone()[2]
    killed = subprocess.run(
        [sys.executable, "-c", _KILLED, path, str(tmp_path / "vault")], check=False
    )
    assert killed.returncode == 9
    other = connect(Path(path), tmp_path / "vault")
    version = other.execute("select value from meta where key = 'schema_version'")
    assert version.fetchone()[0] == "12" and not NEW & _tables(other)
    assert _everything(other) == before
    assert migrate(other) == SCHEMA_VERSION
    other.close()


def test_a_new_database_has_the_tables(tmp_path):
    conn = connect(tmp_path / "n" / "v.db", tmp_path / "vault")
    assert migrate(conn) == SCHEMA_VERSION and _tables(conn) >= NEW
