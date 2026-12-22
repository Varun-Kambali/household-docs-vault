"""Change type routes: read a filed paper again as another type, look at what was read, and move
it. The rules are in `household_vault.retype`."""

from __future__ import annotations

from typing import Annotated

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import Field, JsonValue

from household_vault.api.models import Strict
from household_vault.app_state import AppState
from household_vault.db import RetypeState
from household_vault.doctypes import DocType
from household_vault.filing.filer import RelocateError
from household_vault.retype import Proposal, RetypeError, ValueNeeded

NO_DOCUMENT = "That document is not in the vault."
NO_CHANGE = "This paper has no change waiting."


class RetypeIn(Strict):
    doc_type: DocType
    password: Annotated[str, Field(min_length=1, max_length=200)] | None = None


class MoveIn(Strict):
    doc_type: DocType
    owner: Annotated[str, Field(min_length=1, max_length=40)]
    fields: dict[str, Annotated[str, Field(max_length=2000)]] = Field(default_factory=dict)


class RetypeOut(Strict):
    state: RetypeState
    doc_type: DocType
    waiting: int  # how many papers are read before this one
    owner: str | None
    fields: dict[str, JsonValue]
    field_kinds: dict[str, str]
    needs: list[str]  # fields the type needs and the paper does not show
    problem: str | None


class MovedOut(Strict):
    id: str
    doc_type: DocType
    owner: str
    rel_path: str


def _out(p: Proposal) -> RetypeOut:
    return RetypeOut(
        state=p.state,
        doc_type=p.doc_type,
        waiting=p.waiting,
        owner=p.owner,
        fields=p.fields or {},
        field_kinds=p.field_kinds or {},
        needs=p.needs or [],
        problem=p.problem,
    )


def add_retype_routes(app: FastAPI, state: AppState) -> None:
    def known(doc_id: str) -> None:
        if state.store.document(doc_id) is None:
            raise HTTPException(404, NO_DOCUMENT)

    @app.exception_handler(ValueNeeded)
    async def _value_needed(_: Request, exc: ValueNeeded) -> JSONResponse:
        return JSONResponse({"detail": str(exc), "field": exc.field}, 422)

    @app.exception_handler(RetypeError)
    @app.exception_handler(RelocateError)
    async def _refused(_: Request, exc: Exception) -> JSONResponse:
        return JSONResponse({"detail": str(exc)}, 409)

    @app.post("/v1/documents/{doc_id}/retype", status_code=202)
    def ask(doc_id: str, body: RetypeIn) -> RetypeOut:
        known(doc_id)
        return _out(state.retypes.ask(doc_id, body.doc_type, body.password))

    @app.get("/v1/documents/{doc_id}/retype")
    def proposal(doc_id: str) -> RetypeOut:
        known(doc_id)
        found = state.retypes.proposal(doc_id)
        if found is None:
            raise HTTPException(404, NO_CHANGE)
        return _out(found)

    @app.delete("/v1/documents/{doc_id}/retype", status_code=204)
    def drop(doc_id: str) -> Response:
        known(doc_id)
        state.retypes.drop(doc_id)
        return Response(status_code=204)

    @app.post("/v1/documents/{doc_id}/move")
    def move(doc_id: str, body: MoveIn) -> MovedOut:
        known(doc_id)
        doc = state.retypes.move(doc_id, body.doc_type, body.owner, body.fields)
        return MovedOut(id=doc.id, doc_type=doc.doc_type, owner=doc.owner, rel_path=doc.rel_path)
