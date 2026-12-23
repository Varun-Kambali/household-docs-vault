"""Search routes. A quick search runs no model; a full one reads the prompt first. Nothing here
logs, stores or echoes a prompt: it lives in the request and is gone.
"""

import re
from collections.abc import Iterable
from dataclasses import replace
from datetime import date

from fastapi import FastAPI
from fastapi.responses import JSONResponse

from household_vault.api.models import (
    AnswerOut,
    ChoiceOut,
    LineRefOut,
    ListIn,
    ListOut,
    NoAnswerOut,
    PartOut,
    QueryOut,
    RowOut,
    SearchIn,
    SearchOut,
    SentenceOut,
)
from household_vault.api.who_may import Owners
from household_vault.app_state import AppState
from household_vault.checks import CARD_RUN, card_shaped
from household_vault.doctypes import DocType
from household_vault.periods import local_today
from household_vault.reading.ollama import ModelUnavailable
from household_vault.schemas import SCHEMAS
from household_vault.schemas._coerce import field_kind
from household_vault.search.answer import MIN_VECTOR, Answer, NoAnswer, compose
from household_vault.search.query import Query, asks_status, read_prompt, resolve
from household_vault.search.retrieve import LineRef, Row
from household_vault.search.sentence import Sentence, apply_part, render, sentence

BAD_CHANGE = "That change is not one the sentence offers."


def mask_card_runs(text: str) -> str:
    """A prompt is not a place for a card number: a card-shaped run of 13 to 19 digits (spaces,
    dashes, dots or slashes between digits) keeps only its last four, so neither the reading
    model nor the embedder sees the rest. Other long numbers, such as an IMEI, stay whole."""

    def hide(hit: re.Match[str]) -> str:
        digits = re.sub(r"\D", "", hit.group())
        return f"\u2022\u2022\u2022\u2022 {digits[-4:]}" if card_shaped(digits) else hit.group()

    return CARD_RUN.sub(hide, text)


def drive_path(prefix: str, rel_path: str) -> str:
    return f"{prefix.rstrip('/')}/{rel_path}" if prefix else rel_path


def line_out(ref: LineRef) -> LineRefOut:
    return LineRefOut(page=ref.page, idx=ref.idx, bbox=ref.bbox)


def kinds_of(doc_type: DocType, names: Iterable[str]) -> dict[str, str]:
    schema = SCHEMAS.get(doc_type)
    return {
        name: field_kind(schema, name) if schema and name in schema.model_fields else "text"
        for name in names
    }


def row_out(row: Row, prefix: str, locked: str | None) -> RowOut:
    return RowOut(
        document_id=row.document_id,
        doc_type=row.doc_type.value,
        owner=row.owner,
        people=row.people,
        area=row.area,
        rel_path=row.rel_path,
        drive_path=drive_path(prefix, row.rel_path),
        doc_date=row.doc_date,
        key_fields=row.key_fields,
        field_kinds=kinds_of(row.doc_type, row.key_fields),
        date=row.date,
        score=row.score,
        lines=[line_out(r) for r in row.lines],
        locked=locked,
    )


def sentence_out(value: Sentence) -> SentenceOut:
    return SentenceOut(
        parts=[
            PartOut(
                slot=p.slot,
                text=p.text,
                value=p.value,
                options=[ChoiceOut(value=o.value, label=o.label) for o in p.options],
            )
            for p in value.parts
        ],
        text=render(value),
    )


def answer_out(answer: Answer) -> AnswerOut:
    return AnswerOut(
        text=answer.text,
        field=answer.field,
        value=answer.value,
        document_id=answer.document_id,
        page=answer.page,
        lines=[line_out(r) for r in answer.lines],
        masked=answer.masked,
        note=answer.note,
    )


def add_search_routes(app: FastAPI, state: AppState) -> None:
    prefix = state.settings.drive_prefix

    owners = Owners(state)

    def today() -> date:
        return local_today(state.worker.clock)

    def vectors() -> str:
        if state.vectors.embedder is None:
            return "off"
        return "stale" if state.vectors.stale() else "on"

    def rows_out(rows: list[Row]) -> list[RowOut]:
        locked = {owner: owners.of(owner) for owner in {r.owner for r in rows}}
        return [row_out(r, prefix, locked[r.owner]) for r in rows]

    def found(query: Query, prompt: str) -> tuple[list[Row], Answer | NoAnswer | None]:
        rows = state.searcher.newest(query, MIN_VECTOR) if query.newest else []
        outcome = compose(query, rows, state.store, today()) if query.newest else None
        if rows:
            return rows, outcome
        rows = state.searcher.lookup(query, prompt)
        if isinstance(outcome, NoAnswer):
            # nothing to call the last one: say so over the closest files, as for any search
            return rows, replace(outcome, closest=[r.rel_path for r in rows[:3]])
        return rows, compose(query, rows, state.store, today())

    def full_out(query: Query, prompt: str) -> SearchOut:
        said = (
            sentence_out(sentence(query, state.household, today()))
            if query.intent != "find"
            else None
        )
        if query.intent == "list":
            return SearchOut(
                rows=rows_out(state.searcher.list(query)),
                query=QueryOut.model_validate(query),
                sentence=said,
                reading="on",
                vectors=vectors(),
            )
        rows, outcome = found(query, prompt)
        return SearchOut(
            rows=rows_out(rows),
            query=QueryOut.model_validate(query),
            sentence=said,
            answer=answer_out(outcome) if isinstance(outcome, Answer) else None,
            no_answer=(
                NoAnswerOut(reason=outcome.reason, closest=outcome.closest)
                if isinstance(outcome, NoAnswer)
                else None
            ),
            reading="on",
            vectors=vectors(),
        )

    @app.post("/v1/search", response_model=None, responses={200: {"model": SearchOut}})
    def search(body: SearchIn) -> SearchOut | JSONResponse:
        prompt = mask_card_runs(body.prompt)
        if body.query is not None:
            query: Query = body.query.to_query()
            if body.change is not None:
                try:
                    query = apply_part(query, body.change.slot, body.change.value, today())
                except ValueError:
                    return JSONResponse(status_code=422, content={"detail": BAD_CHANGE})
            query = query.model_copy(update={"status": asks_status(prompt)})
            return full_out(query, prompt)
        reading = "on" if state.prompt_reader is not None else "off"
        if body.full and state.prompt_reader is not None:
            try:
                parsed = read_prompt(prompt, state.prompt_reader)
            except ModelUnavailable:
                reading = "off"
            else:
                places = state.searcher.place_values()
                query = resolve(parsed, state.household, today(), prompt, places)
                return full_out(query, prompt)
        return SearchOut(
            rows=rows_out(state.searcher.quick(prompt)),
            reading=reading,
            vectors=vectors(),
        )

    @app.post("/v1/search/list", response_model=None, responses={200: {"model": ListOut}})
    def search_list(body: ListIn) -> ListOut | JSONResponse:
        query: Query = body.query.to_query()
        if body.change is not None:
            try:
                query = apply_part(query, body.change.slot, body.change.value, today())
            except ValueError:
                return JSONResponse(status_code=422, content={"detail": BAD_CHANGE})
        return ListOut(
            rows=rows_out(state.searcher.list(query, limit=None)),
            sentence=sentence_out(sentence(query, state.household, today())),
            query=QueryOut.model_validate(query),
        )
