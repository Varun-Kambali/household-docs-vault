"""Visits and what was heard of them, in the database (schema 13).

A filed recording has one visit. While the recording is there, the visit's owner and day are the
paper's, so the two cannot disagree; they are copied onto the visit only when the recording goes.
What was said is kept in `sentences`, and while a person checks a visit no other copy of it is
kept: no search index and no vector is made from it. A confirmed visit also keeps the lines it was
settled with. When the recording goes, so do the sentences and the words of the settled lines'
clips, and the draft, which holds the words it picked. What a person kept or typed stays, because it
is the note.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Literal, cast

from household_vault.db import JobKind, Store
from household_vault.doctypes import DocType
from household_vault.schemas.parse import mask_card_numbers
from household_vault.visits.hear import Sentence

VisitState = Literal[
    "waiting", "hearing", "drafting", "to_check", "confirmed", "no_visit", "failed"
]

_SELECT = (
    "select v.*, coalesce(d.owner, v.owner) as whose, coalesce(d.doc_date, v.day) as visited"
    " from visits v left join documents d on d.id = v.recording"
)
# Filed recordings that have no visit yet: just filed, or filed before there were visits.
_UNSTARTED = (
    "select d.id, d.item_id from documents d join items i on i.id = d.item_id"
    " where d.doc_type = ? and i.state = 'filed' and i.document_id = d.id"
    " and not exists (select 1 from visits v where v.recording = d.id) order by d.created_at, d.id"
)
# visits in a state whose job is missing
_WITHOUT_JOB = (
    "select d.item_id from visits v join documents d on d.id = v.recording"
    " where v.state = ? and not exists (select 1 from jobs j where j.item_id = d.item_id"
    " and j.kind = ? and j.state in ('queued', 'running')) order by v.id"
)


@dataclass(frozen=True)
class Visit:
    id: int
    recording: str | None  # the recording's document id; None once it has gone
    owner: str
    day: date
    state: VisitState
    draft: dict[str, Any]
    answers: dict[str, Any]
    noisy: bool
    left_out: list[tuple[float, float]]
    day_known: bool  # the day came from the file itself; otherwise it is when it arrived
    prescription: str | None
    note: str | None
    confirmed_by: str | None
    confirmed_at: datetime | None
    # Why hearing failed or has to wait: one of the reasons of `HearingFailed`. For a visit to
    # check, why its draft is not whole: "no_answer" or "draft_failed". Never an error's words.
    trouble: str | None = None
    listener_ended: bool = False  # once, so it has had its one more go


def _visit(r: sqlite3.Row) -> Visit:
    return Visit(
        id=r["id"],
        recording=r["recording"],
        owner=r["whose"],
        day=date.fromisoformat(r["visited"]),
        state=r["state"],
        draft=json.loads(r["draft"]),
        answers=json.loads(r["answers"]),
        noisy=bool(r["noisy"]),
        left_out=[(a, b) for a, b in json.loads(r["left_out"])],
        day_known=bool(r["day_known"]),
        prescription=r["prescription"],
        note=r["note"],
        confirmed_by=r["confirmed_by"],
        confirmed_at=None
        if r["confirmed_at"] is None
        else datetime.fromisoformat(r["confirmed_at"]),
        trouble=r["trouble"],
        listener_ended=bool(r["listener_ended"]),
    )


@dataclass(frozen=True)
class OpenVisit:
    """A visit that is not confirmed, without anything that was said in it."""

    recording: str
    owner: str
    day: date
    state: VisitState
    trouble: str | None
    version: int | None  # of the stored draft, None when there is none


def forget_second_listen(conn: sqlite3.Connection, doc_id: str, owner: str) -> bool:
    """For a recording that is given to `owner`, inside the same transaction: what a second listen
    wrote with the names of another person's medicines is taken out. True when there was some."""
    done = conn.execute(
        "update visits set draft = json_remove(draft, '$.again', '$.again_for')"
        " where recording = ? and json_extract(draft, '$.again_for') != ?",
        (doc_id, owner),
    )
    return done.rowcount > 0


def forget_recording(conn: sqlite3.Connection, doc_id: str) -> None:
    """For a document that is about to be deleted, inside the same transaction. A visit of it that
    nobody confirmed goes, with its sentences. A confirmed one stays, with whose it was and when,
    and without the sentences, the draft or the words that were said."""
    from household_vault.visits import note

    note.forget()  # nor does what was said stay in memory
    conn.execute(
        "delete from sentences where visit_id in (select id from visits where recording = ?)",
        (doc_id,),
    )
    conn.execute("delete from visits where recording = ? and state != 'confirmed'", (doc_id,))
    for visit_id, answers in conn.execute(
        "select id, answers from visits where recording = ?", (doc_id,)
    ).fetchall():
        kept = note.without_words(json.loads(answers))
        conn.execute(
            "update visits set draft = '{}', answers = ? where id = ?",
            (json.dumps(kept, ensure_ascii=False), visit_id),
        )
    conn.execute(
        "update visits set owner = (select owner from documents where id = recording),"
        " day = (select doc_date from documents where id = recording) where recording = ?",
        (doc_id,),
    )


class Visits:
    def __init__(self, store: Store) -> None:
        self.store = store

    def _rows(self, sql: str, args: tuple[Any, ...] = ()) -> list[sqlite3.Row]:
        with self.store.lock:
            return self.store.conn.execute(sql, args).fetchall()

    def get(self, visit_id: int) -> Visit | None:
        rows = self._rows(f"{_SELECT} where v.id = ?", (visit_id,))
        return _visit(rows[0]) if rows else None

    def of_recording(self, doc_id: str) -> Visit | None:
        rows = self._rows(f"{_SELECT} where v.recording = ?", (doc_id,))
        return _visit(rows[0]) if rows else None

    def open_ones(self) -> list[OpenVisit]:
        """The visits that wait for something: not confirmed, not found to be no visit, and
        with their recording there. Newest day first. Cheap
        whatever was said in them: no sentences are read, and of a draft only its version."""
        rows = self._rows(
            "select d.id, d.owner, d.doc_date, v.state, v.trouble,"
            " json_extract(v.draft, '$.version') as version from visits v"
            " join documents d on d.id = v.recording where v.state not in ('confirmed', 'no_visit')"
            " order by d.doc_date desc, d.created_at desc, d.id"
        )
        return [
            OpenVisit(
                r["id"],
                r["owner"],
                date.fromisoformat(r["doc_date"]),
                r["state"],
                r["trouble"],
                r["version"],
            )
            for r in rows
        ]

    def confirmed_of(self, owner: str) -> list[Visit]:
        """The person's confirmed visits, also those whose recording has gone."""
        rows = self._rows(
            f"{_SELECT} where v.state = 'confirmed' and coalesce(d.owner, v.owner) = ?"
            " order by v.id",
            (owner,),
        )
        return [_visit(r) for r in rows]

    def start(self, doc_id: str) -> Visit:
        """The visit of a filed recording, made now if it has none. `KeyError` when there is no
        such document."""
        with self.store.transaction():
            if self.store.document(doc_id) is None:
                raise KeyError(doc_id)
            self.store.conn.execute(
                "insert or ignore into visits (recording, state) values (?, 'waiting')", (doc_id,)
            )
            visit = self.of_recording(doc_id)
        assert visit is not None
        return visit

    def save(self, visit: Visit) -> Visit:
        """Write what can change about a visit. Its recording, owner and day are not written here.
        `KeyError` when the visit is gone, so that nothing brings it back."""
        with self.store.lock:
            done = self.store.conn.execute(
                "update visits set state = ?, trouble = ?, draft = ?, answers = ?, noisy = ?,"
                " left_out = ?, day_known = ?, prescription = ?, note = ?, confirmed_by = ?,"
                " confirmed_at = ?, listener_ended = ? where id = ?",
                (
                    visit.state,
                    visit.trouble,
                    json.dumps(visit.draft, ensure_ascii=False),
                    json.dumps(visit.answers, ensure_ascii=False),
                    visit.noisy,
                    json.dumps(visit.left_out),
                    visit.day_known,
                    visit.prescription,
                    visit.note,
                    visit.confirmed_by,
                    None if visit.confirmed_at is None else visit.confirmed_at.isoformat(),
                    visit.listener_ended,
                    visit.id,
                ),
            )
            if done.rowcount == 0:
                raise KeyError(visit.id)
            saved = self.get(visit.id)
        assert saved is not None
        return saved

    def sentences(self, visit_id: int) -> list[Sentence]:
        rows = self._rows(
            "select idx, starts, ends, text, heard from sentences where visit_id = ? order by idx",
            (visit_id,),
        )
        return [
            Sentence(r["idx"], r["starts"], r["ends"], r["text"], bool(r["heard"])) for r in rows
        ]

    def set_sentences(self, visit_id: int, sentences: Sequence[Sentence]) -> None:
        """Put these in place of what was there. A card number read out is masked, as in every
        other text that is kept."""
        with self.store.transaction():
            self.store.conn.execute("delete from sentences where visit_id = ?", (visit_id,))
            self.store.conn.executemany(
                "insert into sentences values (?, ?, ?, ?, ?, ?)",
                [
                    (visit_id, s.idx, s.start, s.end, mask_card_numbers(s.text), s.heard)
                    for s in sentences
                ],
            )

    def unstarted(self) -> list[tuple[str, int]]:
        """(document id, item id) of each filed recording that has no visit."""
        rows = self._rows(_UNSTARTED, (DocType.visit_recording.value,))
        return [(r["id"], r["item_id"]) for r in rows]

    def without_job(self, state: VisitState, kind: JobKind) -> list[int]:
        """The items of visits in `state` with no job of that kind that would move them on."""
        return [cast(int, r["item_id"]) for r in self._rows(_WITHOUT_JOB, (state, kind))]

    def end_cut_off(self) -> None:
        """For a start: nothing is being heard yet, so a visit that says so waits again."""
        with self.store.lock:
            self.store.conn.execute("update visits set state = 'waiting' where state = 'hearing'")
