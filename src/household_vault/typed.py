"""What a person typed on a paper: its notes, their own reminders, and what they marked done or
snoozed. An Undo removes the document, so this is kept by the paper's content until the same
content is filed again. It is dropped when that content is discarded.

Each function runs inside the caller's transaction, so what was typed is never in two places or
in none."""

from __future__ import annotations

import json
from collections.abc import Collection
from datetime import date
from typing import Any

from household_vault.db import Store
from household_vault.reminders.compute import custom_key


def _marks(values: Collection[str]) -> str:
    return ",".join("?" * len(values))


def _day(text: str | None) -> date | None:
    return None if text is None else date.fromisoformat(text)


def keep(store: Store, doc_id: str, shas: Collection[str]) -> None:
    """Keep what was typed on a document under each of these contents. A paper sent as photos is
    filed as a PDF, so it can come back as either."""
    notes = store.notes_of(doc_id)
    own = [c for c in store.custom_reminders() if c.document_id == doc_id]
    marks = {k: s for k, s in store.reminder_states().items() if k.startswith(f"{doc_id}:")}
    if not (notes.paper or notes.login or own or marks):
        return
    ids = {custom_key(doc_id, c.due, c.id): n for n, c in enumerate(own)}
    typed: dict[str, Any] = {
        "paper": notes.paper,
        "login": notes.login,
        "own": [{"due": c.due.isoformat(), "title": c.title} for c in own],
        # A mark on one of their own reminders names it by its place in `own`: it is filed under a
        # new number next time. Any other mark keeps the part of its key after the document's id.
        "marks": [
            {
                "own": ids.get(key),
                "key": key.removeprefix(doc_id),
                "state": s.state,
                "until": None if s.until is None else s.until.isoformat(),
            }
            for key, s in marks.items()
        ],
    }
    now = store.now().isoformat()
    with store.transaction():
        for sha in sorted(set(shas)):
            store.conn.execute(
                "insert or replace into kept_typing (sha256, from_doc, typed, kept_at)"
                " values (?, ?, ?, ?)",
                (sha, doc_id, json.dumps(typed), now),
            )


def restore(store: Store, doc_id: str, shas: Collection[str]) -> bool:
    """Put back what was typed on this content, on a document that has just been filed. True when
    there was something."""
    wanted = sorted(set(shas))
    with store.transaction():
        row = store.conn.execute(
            f"select from_doc, typed from kept_typing where sha256 in ({_marks(wanted)})"
            " order by kept_at desc, rowid desc limit 1",
            wanted,
        ).fetchone()
        if row is None:
            return False
        typed = json.loads(row["typed"])
        if typed["paper"] or typed["login"]:
            store.set_notes(doc_id, typed["paper"], typed["login"])
        keys: list[str] = []
        for own in typed["own"]:
            due = date.fromisoformat(own["due"])
            keys.append(
                custom_key(doc_id, due, store.add_custom_reminder(doc_id, due, own["title"]))
            )
        for mark in typed["marks"]:
            key = f"{doc_id}{mark['key']}" if mark["own"] is None else keys[mark["own"]]
            store.set_reminder_state(key, mark["state"], _day(mark["until"]))
        store.conn.execute("delete from kept_typing where from_doc = ?", (row["from_doc"],))
    return True


def drop(store: Store, sha256: str) -> None:
    """Forget what was typed on a paper whose content was thrown away."""
    with store.transaction():
        store.conn.execute(
            "delete from kept_typing where from_doc in"
            " (select from_doc from kept_typing where sha256 = ?)",
            (sha256,),
        )
