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

from household_vault.db import ItemState, Store
from household_vault.reminders.compute import custom_key

# A paper on its way in, or waiting: it may still be filed with this content.
_LIVE: frozenset[ItemState] = frozenset(
    {"queued", "reading", "filing", "undoing", "moving", "asked", "held", "waiting_secrets"}
)


def _marks(values: Collection[str]) -> str:
    return ",".join("?" * len(values))


def _day(text: str | None) -> date | None:
    return None if text is None else date.fromisoformat(text)


def keep(store: Store, doc_id: str, shas: Collection[str]) -> None:
    """Keep what was typed on a document under each of these contents. A paper sent as photos is
    filed as a PDF, so it can come back as either."""
    doc = store.document(doc_id)
    notes = store.notes_of(doc_id)
    own = [c for c in store.custom_reminders() if c.document_id == doc_id]
    marks = {k: s for k, s in store.reminder_states().items() if k.startswith(f"{doc_id}:")}
    if not (notes.paper or notes.login or own or marks):
        return
    ids = {custom_key(doc_id, c.due, c.id): n for n, c in enumerate(own)}
    typed: dict[str, Any] = {
        "item": None if doc is None else doc.item_id,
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
    """Put back what was typed on this content, on a document that has just been filed: its own
    when two copies of one file were undone, else the latest. True when there was something."""
    wanted = sorted(set(shas))
    doc = store.document(doc_id)
    with store.transaction():
        rows = store.conn.execute(
            f"select from_doc, typed from kept_typing where sha256 in ({_marks(wanted)})"
            " order by kept_at desc, rowid desc",
            wanted,
        ).fetchall()
        if not rows:
            return False
        kept = [(r["from_doc"], json.loads(r["typed"])) for r in rows]
        own_row = [k for k in kept if doc is not None and k[1].get("item") == doc.item_id]
        from_doc, typed = (own_row or kept)[0]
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
        store.conn.execute("delete from kept_typing where from_doc = ?", (from_doc,))
    return True


def drop(store: Store, sha256: str) -> None:
    """Forget what was typed on a paper whose content was thrown away, unless another paper that
    may still be filed has that content. A paper sent as photos is known by two contents."""
    with store.transaction():
        rows = store.conn.execute(
            "select from_doc, sha256 from kept_typing where from_doc in"
            " (select from_doc from kept_typing where sha256 = ?)",
            (sha256,),
        ).fetchall()
        needed = {r["from_doc"] for r in rows if store.items_with_sha(r["sha256"], _LIVE)}
        for from_doc in {r["from_doc"] for r in rows} - needed:
            store.conn.execute("delete from kept_typing where from_doc = ?", (from_doc,))
