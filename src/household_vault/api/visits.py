"""Checking a doctor's visit: the lines a person settles, the prescription they are compared with,
and confirming them (ADR 0045). The rules of the lines are in `household_vault.visits.note`.

Nothing that was said goes into a log line, an activity row, an error text or an address.
"""

from __future__ import annotations

import hashlib
import json
import secrets
from collections.abc import Mapping, Sequence
from dataclasses import asdict, dataclass, replace
from datetime import date
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse

from household_vault.access.who import ASKING
from household_vault.api.models import (
    ClipOut,
    GapOut,
    HeardAgainOut,
    LineAnswerIn,
    OpenVisitOut,
    PlaceOut,
    PrintedMedicineOut,
    SaidMedicineOut,
    VisitAddIn,
    VisitAnswerOut,
    VisitBeforeOut,
    VisitChoiceOut,
    VisitConfirmIn,
    VisitDayIn,
    VisitLineOut,
    VisitOut,
    VisitPaperOut,
    VisitPrescriptionIn,
    VisitSettledOut,
)
from household_vault.api.who_may import Owners
from household_vault.app_state import AppState
from household_vault.db import DocumentRow, StoredLine
from household_vault.doctypes import DocType
from household_vault.filing.decide import Overrides, decide
from household_vault.periods import local_today
from household_vault.reading.pipeline import Reading
from household_vault.schemas.medical import Medicine
from household_vault.visits import note
from household_vault.visits.draft import VERSION
from household_vault.visits.hear import Sentence
from household_vault.visits.store import OpenVisit, Visit, Visits

NOT_A_VISIT = "That recording is not in the vault."
NO_LINE = "That line is not there any more."
CONFIRMED = "This visit is already confirmed."
NOT_TO_CHECK = "This visit is not ready to be checked."
ANSWERED = "This line was answered meanwhile."
NOT_SAID_WHICH = "Say which lines were in sight."
MORE_LINES = "More lines came up meanwhile."
CHANGED = "Something changed since you looked. Look once more, then save the note."
NOWHERE = "A medicine may be missing from the note. Look at its row once more."
NOT_A_PRESCRIPTION = "Choose one of this person's prescriptions."
DAY_KNOWN = "The recording itself carries its day."
DAY_AHEAD = "The day of a visit cannot be in the future."
BUSY = "This recording is being heard. Try again when it is done."
NO_HEARING = "This recording cannot be heard again."
HEAR_AGAIN = "This was heard by an earlier Arca. Hear it again."
DAY_TOO_EARLY = "The day of a visit cannot be before 2000."
_EARLIEST_DAY = date(2000, 1, 1)
TOO_MANY = "That is as many medicines as can be added."
_MOST_ADDED = 30
_BEING_HEARD = ("waiting", "hearing", "drafting")
_CHECKED = ("to_check", "confirmed")
# Kept among the answers, where no line's key can collide with them: the person's word that no
# prescription is this visit's, and of a confirmed visit the lines it was settled with and how much
# of it was understood.
_NO_PRESCRIPTION = "prescription"


@dataclass(frozen=True)
class _View:
    """A visit as it is now, with what its lines were made from."""

    visit: Visit
    recording: DocumentRow
    sentences: Sequence[Sentence]
    prescriptions: Sequence[DocumentRow]  # the person's, newest first
    own: Sequence[str]  # the names of the person's medicines
    printed: Sequence[StoredLine] = ()  # of the prescription in use
    spellings: Sequence[str] = ()  # the person's medicines to offer, newest first


def _medicines(doc: DocumentRow) -> list[Medicine]:
    return [Medicine.model_validate(m) for m in doc.fields.get("medicines") or []]


def _in_use(view: _View) -> DocumentRow | None:
    """The prescription that was picked, else the only one of the day."""
    if _NO_PRESCRIPTION in view.visit.answers:
        return None
    for doc in view.prescriptions:
        if doc.id == view.visit.prescription:
            return doc
    of_day = [d for d in view.prescriptions if d.doc_date == view.visit.day]
    # A day that is only when the paper arrived does not say it is the paper of this visit.
    if len(of_day) == 1 and of_day[0].date_source == "document":
        return of_day[0]
    return None


def _paper_out(doc: DocumentRow) -> VisitPaperOut:
    return VisitPaperOut(
        id=doc.id,
        description=doc.description,
        day=doc.doc_date,
        day_printed=doc.date_source == "document",
    )


def _spellings(papers: Sequence[DocumentRow], confirmed: Sequence[Visit]) -> list[str]:
    """The names of a person's medicines, newest first. Of one day a paper's comes first: it is
    printed."""
    dated = [
        ((d.doc_date, 1, d.created_at.isoformat(), d.id), [m.name for m in _medicines(d) if m.name])
        for d in papers
    ]
    for visit in confirmed:
        if note.SETTLED in visit.answers:
            names = note.settled_names(note.settled_from(visit.answers[note.SETTLED]))
            dated.append(((visit.day, 0, "", f"{visit.id:012}"), names))
    return [name for _, names in sorted(dated, reverse=True) for name in names]


def _lines(view: _View) -> list[note.Line]:
    visit, used = view.visit, _in_use(view)
    if visit.state != "to_check":
        return []
    found = note.lines(
        note.read_draft(visit.draft),
        None if used is None else _medicines(used),
        sentences=view.sentences,
        same_day=used is not None and used.doc_date == visit.day and used.date_source == "document",
        day=visit.day,
        own=view.own,
        printed=view.printed,
        stored=visit.answers,
    )
    return note.answered(found, visit.answers)


def _settled_out(visit: Visit) -> list[VisitSettledOut]:
    if visit.state != "confirmed" or note.SETTLED not in visit.answers:
        return []
    out = []
    for x in note.settled_from(visit.answers[note.SETTLED]):
        line = asdict(x)
        if line["paper"] is not None:
            line["paper"]["place"] = None
        out.append(VisitSettledOut(**line))
    return out


def _outdated(visit: OpenVisit) -> bool:
    return visit.state == "to_check" and visit.version != VERSION


def _line_out(
    line: note.Line, stored: Mapping[str, Any], found: Sequence[note.Line], offer: str | None
) -> VisitLineOut:
    row = line.compared
    heard = None if row is None else row.heard
    paper = None if row is None else row.paper
    mark = note.mark_of(line, stored, found)
    return VisitLineOut(
        key=line.key,
        part=line.part,
        words=line.words,
        about=line.kept_about,
        day=line.day,
        state=None if row is None else row.state,
        why=[] if row is None else list(row.why),
        other_names=[] if row is None else list(row.other_names),
        offer=offer,
        heard=None
        if heard is None
        else SaidMedicineOut(
            name=heard.name,
            doses=[d.words for d in heard.doses],
            timing=heard.timing,
            duration=heard.duration,
            change=heard.change,
        ),
        paper=None
        if paper is None
        else PrintedMedicineOut(
            **paper.model_dump(),
            place=None if line.place is None else PlaceOut(**asdict(line.place)),
        ),
        clips=[ClipOut(**asdict(c)) for c in line.clips],
        choices=[VisitChoiceOut(**asdict(c)) for c in line.choices],
        needs=line.needs,
        beside=line.beside,
        answer=None if line.answer is None else VisitAnswerOut(**asdict(line.answer), mark=mark),
        before=None if line.before is None else VisitBeforeOut(**asdict(line.before), mark=mark),
    )


def add_visit_routes(app: FastAPI, state: AppState) -> None:
    visits = Visits(state.store)
    owners = Owners(state)

    def look(doc_id: str) -> _View:
        """Under the store's lock, so that all of it is of one moment."""
        with state.store.lock:
            visit = visits.of_recording(doc_id)
            doc = state.store.document(doc_id)
            if visit is None or doc is None:
                raise HTTPException(404, NOT_A_VISIT)
            if visit.state == "to_check" and visit.draft.get("version") != VERSION:
                visit = replace(visit, state="failed", trouble=HEAR_AGAIN)
            papers = state.store.documents_of_owner(visit.owner)
            view = _View(
                visit,
                doc,
                visits.sentences(visit.id),
                sorted(
                    (d for d in papers if d.doc_type is DocType.prescription),
                    key=lambda d: (d.doc_date, d.created_at, d.id),
                    reverse=True,
                ),
                note.own_names(m for d in papers for m in _medicines(d)),
            )
            if visit.state == "confirmed":
                return view
            view = replace(view, spellings=_spellings(papers, visits.confirmed_of(visit.owner)))
            used = _in_use(view)
            return view if used is None else replace(view, printed=state.store.lines_of(used.id))

    def out(view: _View, found: Sequence[note.Line]) -> VisitOut:
        visit = view.visit
        if visit.state != "confirmed":
            used = _in_use(view)
        else:  # the one it was confirmed with, whoever's it is by now
            used = None if visit.prescription is None else state.store.document(visit.prescription)
        checked = visit.state in _CHECKED
        people = {p.id: p.name for p in state.store.household().people}
        said = note.understood_of(visit.answers, view.sentences if checked else [])
        offered = note.offers(found, view.spellings)
        shown = VisitOut(
            id=view.recording.id,
            person=visit.owner,
            person_name=people.get(visit.owner, visit.owner),
            day=visit.day,
            day_known=visit.day_known,
            state=visit.state,
            trouble=visit.trouble,
            noisy=visit.noisy,
            seen="",
            locked=None,
            prescription=_paper_out(used) if checked and used else None,
            no_prescription=_NO_PRESCRIPTION in visit.answers,
            others=[_paper_out(d) for d in view.prescriptions if d != used]
            if visit.state == "to_check"
            else [],
            lines=[_line_out(x, visit.answers, found, offered.get(x.key)) for x in found],
            settled=_settled_out(visit),
            left=sum(x.needs and x.answer is None for x in found),
            nowhere=note.nowhere(found),
            failed=list(visit.draft["failed"]) if checked else [],
            gaps=[GapOut(**asdict(g)) for g in note.gaps(view.sentences, visit.left_out)]
            if checked
            else [],
            lines_said=said.lines,
            lines_heard=said.heard,
            mostly_unheard=said.mostly_unheard,
            mostly_unheard_words=said.warning,
            confirmed_by=visit.confirmed_by,
            confirmed_at=visit.confirmed_at,
        )
        # of what is shown, whoever asks
        content = shown.model_dump(
            mode="json",
            exclude={
                "seen": True,
                "locked": True,
                "lines": {"__all__": {"answer": {"mark"}, "before": {"mark"}}},
            },
        )
        seen = hashlib.sha256(json.dumps(content, sort_keys=True).encode()).hexdigest()
        return shown.model_copy(update={"seen": seen, "locked": owners.paper(view.recording.id)})

    def shown_now(doc_id: str) -> VisitOut:
        view = look(doc_id)
        return out(view, _lines(view))  # comparing is slow: not under the lock

    def compare_first(doc_id: str) -> None:
        """Compare before the store is locked. Under the lock the same visit is then found
        compared already, unless it changed in between."""
        _lines(look(doc_id))

    def open_to_change(doc_id: str) -> _View:
        view = look(doc_id)
        if view.visit.state == "confirmed":
            raise HTTPException(409, CONFIRMED)
        return view

    @app.get("/v1/visits")
    def visit_list() -> list[OpenVisitOut]:
        people = {p.id: p.name for p in state.store.household().people}
        return [
            OpenVisitOut(
                id=v.recording,
                person=v.owner,
                person_name=people.get(v.owner, v.owner),
                day=v.day,
                state="failed" if _outdated(v) else v.state,
                trouble=HEAR_AGAIN if _outdated(v) else v.trouble,
                locked=owners.of(v.owner),
            )
            for v in visits.open_ones()
        ]

    @app.get("/v1/visits/{doc_id}")
    def visit_get(doc_id: str) -> VisitOut:
        return shown_now(doc_id)

    @app.post("/v1/visits/{doc_id}/lines")
    def add_line(doc_id: str, body: VisitAddIn) -> VisitOut:
        with state.store.transaction():
            view = open_to_change(doc_id)
            if view.visit.state != "to_check":
                raise HTTPException(409, NOT_TO_CHECK)
            stored = view.visit.answers
            line = note.added_line(secrets.token_hex(16))
            try:
                given = note.answer_for(line, body.choice, body.text, body.dose, view.visit.day)
            except note.NotAChoice as exc:
                raise HTTPException(422, str(exc)) from None
            first = None if body.once is None else note.added_once(stored, body.once)
            if first is not None and first != given:  # corrected after a reply was lost
                raise HTTPException(409, ANSWERED)
            if first is None:
                entries = stored.values()
                added = sum(isinstance(x, dict) and x.get("part") == "added" for x in entries)
                if added >= _MOST_ADDED:
                    raise HTTPException(422, TOO_MANY)
                answers = note.record([line], stored, line, given)
                answers[line.key]["mark"] = secrets.token_hex(8)
                if body.once is not None:
                    answers[line.key]["once"] = body.once
                visits.save(replace(view.visit, answers=answers))
        return shown_now(doc_id)

    @app.put("/v1/visits/{doc_id}/lines/{key}")
    def answer(doc_id: str, key: str, body: LineAnswerIn) -> VisitOut:
        compare_first(doc_id)
        with state.store.transaction():
            view = open_to_change(doc_id)
            found = _lines(view)
            line = next((x for x in found if x.key == key), None)
            if line is None:
                raise HTTPException(404, NO_LINE)
            stored = view.visit.answers
            given = None
            if body.choice is not None:
                try:
                    given = note.answer_for(line, body.choice, body.text, body.dose, view.visit.day)
                except note.NotAChoice as exc:
                    raise HTTPException(422, str(exc)) from None
            seen, now = (
                note.mark_that_counts(mark, given)
                for mark in (body.shown, note.mark_of(line, stored, found))
            )
            meanwhile = "shown" in body.model_fields_set and seen != now
            # the same again: the reply was lost
            if meanwhile and given != note.by_person(line, stored):
                raise HTTPException(409, ANSWERED)
            # The key of the last question stays when other lines come up beside it, so the page
            # says which ones it showed. "Nothing is missing" says nothing about any other.
            if line.part == "last" and given is not None:
                if body.at is None:
                    raise HTTPException(422, NOT_SAID_WHICH)
                if not note.in_sight(line, body.at):
                    raise HTTPException(409, MORE_LINES)
            if meanwhile or (given is None and line.answer is None):
                answers = stored  # sent twice, or by two people
            elif given is None:
                answers = note.take_back(found, stored, line)
            else:
                answers = note.record(found, stored, line, given)
                answers[line.key]["mark"] = secrets.token_hex(8)
            visits.save(replace(view.visit, answers=answers))
        return shown_now(doc_id)

    @app.put("/v1/visits/{doc_id}/prescription")
    def prescription(doc_id: str, body: VisitPrescriptionIn) -> VisitOut:
        with state.store.transaction():
            view = open_to_change(doc_id)
            if view.visit.state != "to_check":
                raise HTTPException(409, NOT_TO_CHECK)
            if body.doc_id is not None and all(d.id != body.doc_id for d in view.prescriptions):
                raise HTTPException(422, NOT_A_PRESCRIPTION)
            answers = {k: v for k, v in view.visit.answers.items() if k != _NO_PRESCRIPTION}
            if body.none_of_these:
                answers[_NO_PRESCRIPTION] = True
            visits.save(replace(view.visit, prescription=body.doc_id, answers=answers))
        return shown_now(doc_id)

    @app.put("/v1/visits/{doc_id}/day")
    def day(doc_id: str, body: VisitDayIn) -> VisitOut:
        """The day of a visit is the recording's own, so the paper is filed again under it."""
        with state.filer.lock:  # nothing moves or confirms it in between
            view = open_to_change(doc_id)
            doc = view.recording
            if view.visit.state not in ("to_check", "failed"):
                raise HTTPException(409, NOT_TO_CHECK)
            if view.visit.day_known:
                raise HTTPException(409, DAY_KNOWN)
            if body.day > local_today(state.clock):
                raise HTTPException(422, DAY_AHEAD)
            if body.day < _EARLIEST_DAY:
                raise HTTPException(422, DAY_TOO_EARLY)
            if body.day != doc.doc_date:
                reading = Reading(
                    pages=[],
                    english_letters=0,
                    doc_type=DocType.visit_recording,
                    fields={**doc.fields, "date": body.day.isoformat()},
                )
                decision = decide(
                    reading, state.filer.household, body.day, [], Overrides(owner=doc.owner)
                )
                state.filer.relocate(
                    doc,
                    replace(decision, date_source="document"),
                    reading,
                    answers={"owner": doc.owner},
                    said=f"Set the day of the visit to {body.day.isoformat()}",
                )
        return shown_now(doc_id)

    @app.post("/v1/visits/{doc_id}/hear-again")
    def hear_again(doc_id: str) -> HeardAgainOut:
        with state.store.transaction():
            view = open_to_change(doc_id)
            if view.visit.state in _BEING_HEARD:
                raise HTTPException(409, BUSY)
            if view.visit.state not in ("failed", "to_check"):
                raise HTTPException(409, NO_HEARING)
            # what was said about the prescription stays, as a picked one does
            kept = {k: v for k, v in view.visit.answers.items() if k == _NO_PRESCRIPTION}
            # not counted: the marks of answers that were taken back
            cleared = sum(
                isinstance(v, dict) and v.get("choice") is not None
                for v in view.visit.answers.values()
            )
            visits.save(
                replace(
                    view.visit,
                    state="waiting",
                    draft={},
                    answers=kept,
                    trouble=None,
                    listener_ended=False,
                )
            )
            # a job that is running may be ending: it does not count
            if not state.store.has_queued_job(view.recording.item_id, "hear"):
                state.store.enqueue(view.recording.item_id, "hear")
        note.forget()  # the words that are cleared
        return HeardAgainOut(**shown_now(doc_id).model_dump(), cleared_answers=cleared)

    @app.post("/v1/visits/{doc_id}/confirm", response_model=VisitOut)
    def confirm(doc_id: str, body: VisitConfirmIn) -> Any:
        who = ASKING.get()
        compare_first(doc_id)
        with state.filer.lock, state.store.transaction():
            view = open_to_change(doc_id)
            if view.visit.state != "to_check":
                raise HTTPException(409, NOT_TO_CHECK)
            found = _lines(view)
            shown = out(view, found)
            if body.seen != shown.seen:
                raise HTTPException(409, CHANGED)
            if shown.left:
                detail = f"{shown.left} left to settle."
                return JSONResponse({"detail": detail, "left": shown.left}, 409)
            if shown.nowhere:
                raise HTTPException(409, NOWHERE)
            used = _in_use(view)
            settled = note.settle(found, view.visit.answers)
            answers: dict[str, Any] = {
                note.SETTLED: note.settled_to_data(settled),
                note.UNDERSTOOD: asdict(note.understood(view.sentences)),
            }
            if shown.no_prescription:
                answers[_NO_PRESCRIPTION] = True
            visits.save(
                replace(
                    view.visit,
                    state="confirmed",
                    prescription=None if used is None else used.id,
                    answers=answers,
                    confirmed_by=None if who is None else who.name or who.device,
                    confirmed_at=state.clock().astimezone(),
                )
            )
        return shown_now(doc_id)
