"""Paper upload and status routes for the phone and Mac."""

from __future__ import annotations

from uuid import UUID

from fastapi import FastAPI, Query, Request, Response
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile

from household_vault.api.models import PaperOut
from household_vault.app_state import AppState
from household_vault.intake.papers import (
    MAX_PAGES_PER_PAPER,
    MAX_PAPER_BYTES,
    MAX_UPLOAD_BYTES,
    PAPER_TOO_LARGE,
    TOO_LARGE,
    TOO_MANY_PAGES,
    PaperError,
    PaperState,
    PaperStatus,
)

_MAX_FORM_FILES = MAX_PAGES_PER_PAPER + 5
_MAX_FORM_FIELDS = 5
_MAX_IDS = 100


def _detail(status: int, message: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"detail": message})


def _paper_title(state: AppState, item_id: int, paper_state: PaperState, doc_id: str | None) -> str:
    item = state.store.item(item_id)
    if paper_state == "filed":
        resolved_doc_id = doc_id or item.document_id
        if resolved_doc_id is not None:
            doc = state.store.document(resolved_doc_id)
            if doc is not None:
                return doc.description
    return item.original_name


def _status_out(state: AppState, status: PaperStatus) -> PaperOut:
    return PaperOut(
        client_id=status.client_id,
        item_id=status.item_id,
        state=status.state,
        title=_paper_title(state, status.item_id, status.state, status.document_id),
        document_id=status.document_id,
        where=status.where,
        reason=status.reason,
    )


def add_paper_routes(app: FastAPI, state: AppState) -> None:
    """Register `/v1/papers` upload and polling routes on `app`."""

    @app.post("/v1/papers", response_model=PaperOut)
    async def upload_paper(request: Request, response: Response) -> PaperOut | Response:
        device_id = getattr(request.state, "device_id", "")
        if not device_id:
            return _detail(401, "Sign in to use Arca.")
        form = await request.form(max_files=_MAX_FORM_FILES, max_fields=_MAX_FORM_FIELDS)
        try:
            unknown = [k for k in form if k not in ("client_id", "page")]
            if unknown:
                return _detail(400, "Unexpected fields in the upload.")
            raw_id = form.get("client_id")
            if not isinstance(raw_id, str) or not raw_id.strip():
                return _detail(400, "A valid client_id is required.")
            try:
                client_id = UUID(raw_id.strip())
            except ValueError:
                return _detail(400, "A valid client_id is required.")

            raw_pages = form.getlist("page")
            if not raw_pages:
                return _detail(400, "Attach at least one page.")

            pages: list[tuple[str, bytes]] = []
            total = 0
            for idx, part in enumerate(raw_pages):
                if not isinstance(part, UploadFile):
                    return _detail(400, "Each page must be a file.")
                if idx >= MAX_PAGES_PER_PAPER:
                    return _detail(413, TOO_MANY_PAGES)
                data = await part.read(MAX_UPLOAD_BYTES + 1)
                if len(data) > MAX_UPLOAD_BYTES:
                    return _detail(413, TOO_LARGE)
                total += len(data)
                if total > MAX_PAPER_BYTES:
                    return _detail(413, PAPER_TOO_LARGE)
                pages.append((part.filename or "", data))

            try:
                receipt = await run_in_threadpool(state.papers.receive, client_id, pages, device_id)
            except PaperError as exc:
                return _detail(exc.status, str(exc))

            response.status_code = 201 if receipt.created else 200
            return PaperOut(
                client_id=receipt.client_id,
                item_id=receipt.item_id,
                state=receipt.state,
                title=_paper_title(state, receipt.item_id, receipt.state, None),
            )
        finally:
            await form.close()

    @app.get("/v1/papers", response_model=list[PaperOut])
    def paper_statuses(ids: str = Query(default="")) -> list[PaperOut] | Response:
        parts = [p.strip() for p in ids.split(",") if p.strip()]
        if len(parts) > _MAX_IDS:
            return _detail(400, f"Ask for at most {_MAX_IDS} papers at a time.")
        parsed: list[UUID] = []
        for part in parts:
            try:
                parsed.append(UUID(part))
            except ValueError:
                return _detail(400, "A valid paper id is required.")
        return [_status_out(state, s) for s in state.papers.status(parsed)]

    @app.get("/v1/papers/recent", response_model=list[PaperOut])
    def recent_papers(request: Request) -> list[PaperOut] | Response:
        device_id = getattr(request.state, "device_id", "")
        if not device_id:
            return _detail(401, "Sign in to use Arca.")
        return [_status_out(state, s) for s in state.papers.recent(device_id, limit=20)]
