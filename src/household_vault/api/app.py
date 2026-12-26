"""The routes. Each handler asks `Actions` (or reads the store) and maps the answer to a status:
404 for an unknown id or a path `VaultRoot` refuses, 409 with the message for a refused answer or
Undo, 423 for a locked secrets store, 413 for a large upload.

Request bodies are never logged and the error responses carry fixed messages, so a password or a
card number sent in a body cannot come back in a response or reach the log. Master passwords and
PDF passwords travel only in request bodies.
"""

from __future__ import annotations

import dataclasses
import json
import logging
import math
import re
import sqlite3
import threading
from collections.abc import AsyncIterator, Callable, Mapping
from contextlib import asynccontextmanager
from datetime import date
from pathlib import Path, PurePosixPath
from typing import Annotated, Any
from urllib.parse import urlparse

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import HTMLResponse, JSONResponse, Response
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import Headers, UploadFile
from starlette.formparsers import MultiPartParser
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from household_vault import __version__
from household_vault.access.gate import MAC_DEVICE, SignInGate
from household_vault.actions import AnswerError, PartlyAnswered, item_doc_type
from household_vault.activity import ActivityEntry, Step
from household_vault.api.access import TOO_MANY, add_access_routes, from_the_mac
from household_vault.api.calendar import add_calendar_routes
from household_vault.api.files import file_response
from household_vault.api.models import (
    ActivityDayOut,
    ActivityDaysOut,
    ActivityOut,
    AnswerIn,
    AnswerManyIn,
    CardOut,
    DocumentOut,
    FieldLine,
    Health,
    ItemOut,
    MasterPasswordIn,
    NeedsALookOut,
    NotesIn,
    NotesOut,
    OptionOut,
    ProgressOut,
    QuestionOut,
    RemoveIn,
    SecretOut,
    SecretsStatusOut,
    UnlockIn,
)
from household_vault.api.pages import add_page_routes
from household_vault.api.papers import add_paper_routes
from household_vault.api.people import add_people_routes
from household_vault.api.push import add_push_routes
from household_vault.api.reminders import add_reminder_routes
from household_vault.api.retype import add_retype_routes
from household_vault.api.search import add_search_routes, drive_path
from household_vault.api.share import ShareFallback
from household_vault.api.summary import add_summary_routes
from household_vault.api.visits import add_visit_routes
from household_vault.api.web import add_web_routes
from household_vault.api.who_may import NotYours, Owners, who_may
from household_vault.app_state import AppState
from household_vault.checks import contains_card_number
from household_vault.db import Item
from household_vault.doctypes import LABEL, DocType
from household_vault.emergency import sheet_html
from household_vault.fieldlines import field_lines_of
from household_vault.filing.cardness import is_card_photo, shares_card_photo
from household_vault.filing.filer import RemoveError, TargetGone, UndoError
from household_vault.filing.questions import (
    OTHER_COPY_GONE,
    Option,
    Question,
    copy_context,
    question_for,
    short_need,
)
from household_vault.filing.records import DocumentRecord
from household_vault.intake.papers import (
    MAX_PAPER_BYTES,
    MAX_RECORDING_BYTES,
    MAX_UPLOAD_BYTES,
    RECORDING_TOO_LARGE,
    TOO_LARGE,
)
from household_vault.intake.sniff import FileKind
from household_vault.logging_setup import configure
from household_vault.reading.ollama import ModelUnavailable
from household_vault.reasons import Reason
from household_vault.schemas import SCHEMAS
from household_vault.schemas._coerce import field_kind
from household_vault.secrets.cards import CardUploadError
from household_vault.secrets.mask import MaskError
from household_vault.secrets.reveal import WRONG_MASTER_PASSWORD, read_card_secret
from household_vault.secrets.store import NO_SECRETS_FILE, SecretsLocked
from household_vault.vaultroot import SECRETS_FILE, VaultGone, VaultPathError, VaultRoot

log = logging.getLogger(__name__)

_MAX_BODY_BYTES = 2 * MAX_UPLOAD_BYTES + 1024 * 1024  # two files and the form around them
# The largest thing `/v1/papers` takes (a recording, or the pages of one paper) and the form
_PAPER_BODY_BYTES = max(MAX_PAPER_BYTES, MAX_RECORDING_BYTES) + 1024 * 1024
_LOCAL_HOSTS = ("localhost", "127.0.0.1", "[::1]", "::1")
_MEDIA = {
    ".pdf": "application/pdf",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".heic": "image/heic",
    **dict.fromkeys((".m4a", ".m4b", ".mp4", ".mov"), "audio/mp4"),
    **dict.fromkeys((".3gp", ".3gpp"), "audio/3gpp"),
    **dict.fromkeys((".ogg", ".oga", ".opus"), "audio/ogg"),
    ".mp3": "audio/mpeg",
    ".aac": "audio/aac",
    ".wav": "audio/wav",
    ".flac": "audio/flac",
    ".caf": "audio/x-caf",
    ".amr": "audio/amr",
}
_COPY_REASONS = (Reason.duplicate, Reason.possible_copy)

GONE_FILE = "The file is no longer there. Nothing was changed."
GONE_FOLDER = "The folder is not there at the moment. Nothing was changed. Try again in a moment."
NOT_ALLOWED = "That path is not available. Nothing was changed."
VAULT_AWAY = "The vault folder cannot be reached right now. Nothing was changed."
READER_DOWN = "The reader is not running. Start Ollama and try again."
BAD_PHOTO = "That photo could not be used. Upload a clearer, straighter photo of the card."
ONLY_COPY = (
    "This deletes the only copy of the file (Drive keeps it in its trash for 30 days). "
    "Confirm to go on."
)
ONLY_COPY_HERE = (
    "This deletes the only copy of this paper. It is kept on this Mac until it is filed, and it "
    "cannot be brought back. Confirm to go on."
)
SECRETS_EXIST = "The secrets file already exists. Unlock it instead of making a new one."
SECRETS_SYNCING = (
    "A secrets file may still be syncing from Drive. Wait until Drive has finished, then try again."
)
SECRETS_MISSING = (
    "Cards are filed here and their numbers are kept in Secrets.kdbx, which is not in the "
    "folder. Restore Secrets.kdbx (from Drive's trash or a backup) instead of making a new one, "
    "because a new file would lose those numbers."
)
CARD_PHOTO_PRIVATE = "Card photos open from the secrets store."
SOMETHING_WENT_WRONG = "Something went wrong. Nothing was changed."
COULD_NOT_READ = "This could not be read."  # the same failure on a read, which changes nothing
# POST routes that only read (the query travels in the body). The web client keeps the same list.
READ_POSTS = frozenset({"/v1/search", "/v1/search/list"})
NOT_UNDERSTOOD = "The request was not understood."
CARD_NOTE = "Card numbers go in Secrets.kdbx."


class TooManyTries(Exception):
    """The master password may not be tried again for `wait` seconds."""

    def __init__(self, wait: float) -> None:
        super().__init__(TOO_MANY)
        self.wait = wait


def _too_many(wait: float) -> JSONResponse:
    return JSONResponse(
        status_code=429,
        content={"detail": TOO_MANY},
        headers={"Retry-After": str(max(1, math.ceil(wait)))},
    )


def _master_key(request: Request) -> str:
    """Throttle key for master-password tries: one bucket per tailnet login, one for the Mac."""
    kind = request.state.kind
    if kind == "mac":
        return f"master:{MAC_DEVICE}"
    if kind == "tailnet":
        login = request.state.login
        if isinstance(login, str) and login:
            return f"master:{login}"
    raise HTTPException(401, "Sign in to Arca on this device first.")


def _detail(status: int, message: str, **extra: Any) -> JSONResponse:
    return JSONResponse(status_code=status, content={"detail": message, **extra})


def _is_private(rel: str) -> bool:
    """The secrets file, any KeePass file and the app's own folder are never served."""
    parts = PurePosixPath(rel).parts
    low = rel.lower()
    return bool(parts) and (parts[0] == "_system" or rel == SECRETS_FILE or ".kdbx" in low)


def _is_syncing(name: str) -> bool:
    """A name that looks like a copy, a conflict or a partial download of the secrets file
    (the word `secrets` with `.kdbx` after it), or KeePassXC's lock file for it."""
    if name == SECRETS_FILE:
        return False
    low = name.lower()
    at = low.find("secrets")
    return at >= 0 and ".kdbx" in low[at:]


def _drive_is_busy(vault: VaultRoot, names: list[str]) -> bool:
    """Drive for desktop keeps what is on its way in these two entries of the folder."""
    for name in names:
        if name not in _DRIVE_CACHES:
            continue
        try:
            if vault.list_dir(name):
                return True
        except VaultPathError:
            return True  # a file, or not readable now: treat as busy
    return False


_DRIVE_CACHES = (".tmp.drivedownload", ".tmp.driveupload")
_UNSAFE_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})
OTHER_SITE = "Requests from another site are not accepted."


async def _send_json(send: Send, status: int, message: str) -> None:
    body = json.dumps({"detail": message}).encode()
    await send(
        {
            "type": "http.response.start",
            "status": status,
            "headers": [
                (b"content-type", b"application/json"),
                (b"content-length", str(len(body)).encode()),
            ],
        }
    )
    await send({"type": "http.response.body", "body": body})


class BodyLimit:
    """Counts the bytes of a request body as they arrive and answers 413 once the limit is
    passed, without reading the rest. A Content-Length that is already too big is refused at
    once; a chunked body carries none, so the count is what stops it."""

    def __init__(
        self,
        app: ASGIApp,
        limit: int,
        path_limits: Mapping[str, int] | None = None,
        path_messages: Mapping[str, str] | None = None,
    ) -> None:
        self.app = app
        self.limit = limit
        self.path_limits = dict(path_limits or {})
        self.path_messages = dict(path_messages or {})

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        path = scope.get("path", "")
        limit = self.path_limits.get(path, self.limit)
        message = self.path_messages.get(path, TOO_LARGE)
        length = dict(scope["headers"]).get(b"content-length", b"")
        if length.isdigit() and int(length) > limit:
            await _send_json(send, 413, message)
            return
        seen = 0
        answered = False

        async def counted() -> Message:
            nonlocal seen, answered
            message_in = await receive()
            if message_in["type"] == "http.request" and not answered:
                seen += len(message_in.get("body", b""))
                if seen > limit:
                    answered = True
                    await _send_json(send, 413, message)
                    return {"type": "http.disconnect"}
            return message_in

        async def guarded(message: Message) -> None:
            if not answered:
                await send(message)

        try:
            await self.app(scope, counted, guarded)
        except Exception:
            if not answered:
                raise


class SameOrigin:
    """Refuses a POST, PUT, PATCH or DELETE that a page on another site sent: its Origin header
    names a different host than the one this request was made to."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope["method"] in _UNSAFE_METHODS:
            headers = Headers(scope=scope)  # the first of a repeated header, as everywhere else
            origin = headers.get("origin")
            if origin is not None:
                host = headers.get("host", "").lower()
                try:
                    origin_host = urlparse(origin).netloc.lower()
                except ValueError:  # a malformed Origin is no host of ours
                    origin_host = None
                if origin_host != host:
                    await _send_json(send, 403, OTHER_SITE)
                    return
        await self.app(scope, receive, send)


def create_app(
    state: AppState, *, start_worker: bool = True, web_dist: Path | None = None
) -> FastAPI:
    settings = state.settings
    configure(settings.log_dir)
    # Uploads stay in memory (the default spools files over 1 MB to a temporary file on disk, and
    # a card photo is never written anywhere but the secrets store). BodyLimit lets up to
    # _MAX_BODY_BYTES through (or _PAPER_BODY_BYTES on `/v1/papers`), and the spool cap matches
    # the highest route limit so no part can roll over to a temp file before the route checks it.
    MultiPartParser.spool_max_size = _PAPER_BODY_BYTES

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        state.worker.sweep_staging()
        stop = threading.Event()
        thread: threading.Thread | None = None
        if start_worker:
            thread = threading.Thread(
                target=state.worker.run_forever, args=(stop,), name="worker", daemon=True
            )
            thread.start()
        try:
            yield
        finally:
            stop.set()
            if thread is not None:
                thread.join(timeout=15)
            state.gate.lock()

    app = FastAPI(
        title="household-docs-vault",
        version=__version__,
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        dependencies=[Depends(who_may(state))],
    )
    owners = Owners(state)
    # Starlette wraps the middleware added last outermost, so they are added innermost first. A
    # request meets them in this order: ShareFallback, BodyLimit, the host check, the sign-in gate,
    # SameOrigin, then the app (ADR 0029). A name that is not ours is refused as such, never
    # answered 401.
    guard_hosts = settings.host in ("localhost", "127.0.0.1", "::1")
    app.add_middleware(SameOrigin)
    app.add_middleware(SignInGate, state=state)
    if guard_hosts:
        # A page on another site cannot reach this app through a name that points here. The
        # tailnet name is allowed too, when it is known: phones arrive under it.
        hosts = list(_LOCAL_HOSTS) + ([state.tailnet_host] if state.tailnet_host else [])
        app.add_middleware(TrustedHostMiddleware, allowed_hosts=hosts)
    app.add_middleware(
        BodyLimit,
        limit=_MAX_BODY_BYTES,
        path_limits={"/v1/papers": _PAPER_BODY_BYTES},
        # Only a recording can be this large: pages over their own limit are refused above.
        path_messages={"/v1/papers": RECORDING_TOO_LARGE},
    )
    app.add_middleware(ShareFallback)

    # -- errors --------------------------------------------------------------------------------

    @app.exception_handler(NotYours)
    async def _not_yours(_: Request, exc: NotYours) -> JSONResponse:
        return _detail(403, str(exc))

    @app.exception_handler(PartlyAnswered)
    async def _partly(_: Request, exc: PartlyAnswered) -> JSONResponse:
        return _detail(
            409,
            str(exc),
            answered=[i.id for i in exc.answered],
            refused={str(k): v for k, v in exc.refused.items()},
        )

    @app.exception_handler(AnswerError)
    async def _answer_error(_: Request, exc: AnswerError) -> JSONResponse:
        return _detail(409, str(exc))

    @app.exception_handler(UndoError)
    async def _undo_error(_: Request, exc: UndoError) -> JSONResponse:
        return _detail(409, str(exc))

    @app.exception_handler(RemoveError)
    async def _remove_error(_: Request, exc: RemoveError) -> JSONResponse:
        return _detail(409, str(exc))

    @app.exception_handler(TooManyTries)
    async def _slow_down(_: Request, exc: TooManyTries) -> JSONResponse:
        return _too_many(exc.wait)

    @app.exception_handler(SecretsLocked)
    async def _locked(_: Request, exc: SecretsLocked) -> JSONResponse:
        return _detail(423, str(exc))

    @app.exception_handler(VaultGone)
    async def _gone(_: Request, exc: VaultGone) -> JSONResponse:
        return _detail(409, GONE_FILE)

    @app.exception_handler(TargetGone)
    async def _target_gone(_: Request, exc: TargetGone) -> JSONResponse:
        return _detail(409, GONE_FOLDER)

    @app.exception_handler(VaultPathError)
    async def _path(_: Request, exc: VaultPathError) -> JSONResponse:
        return _detail(409, NOT_ALLOWED)

    @app.exception_handler(CardUploadError)
    async def _upload_error(_: Request, exc: CardUploadError) -> JSONResponse:
        return _detail(422, str(exc))

    @app.exception_handler(MaskError)
    async def _mask_error(_: Request, exc: MaskError) -> JSONResponse:
        return _detail(422, BAD_PHOTO)

    @app.exception_handler(ModelUnavailable)
    async def _reader_down(_: Request, exc: ModelUnavailable) -> JSONResponse:
        return _detail(503, READER_DOWN)

    @app.exception_handler(OSError)
    async def _os_error(_: Request, exc: OSError) -> JSONResponse:
        log.warning("a request failed: %s", type(exc).__name__)
        return _detail(503, VAULT_AWAY)

    @app.exception_handler(RequestValidationError)
    async def _invalid(_: Request, exc: RequestValidationError) -> JSONResponse:
        # The default response repeats the input, which can be a password.
        where = [".".join(str(p) for p in e["loc"]) for e in exc.errors()]
        return _detail(422, NOT_UNDERSTOOD, fields=where)

    @app.exception_handler(Exception)
    async def _unexpected(request: Request, exc: Exception) -> JSONResponse:
        log.warning("a request failed: %s", type(exc).__name__)
        read = request.method in ("GET", "HEAD") or request.url.path in READ_POSTS
        return _detail(500, COULD_NOT_READ if read else SOMETHING_WENT_WRONG)

    # -- helpers -------------------------------------------------------------------------------

    def known_item(item_id: int) -> Item:
        try:
            return state.store.item(item_id)
        except KeyError:
            raise HTTPException(404, "That file is not in the list.") from None

    def known_document(doc_id: str) -> Any:
        doc = state.store.document(doc_id)
        if doc is None:
            raise HTTPException(404, "That document is not in the vault.")
        return doc

    def field_kinds_of(doc: Any) -> dict[str, str]:
        if doc.doc_type is DocType.visit_recording:  # no schema: nothing was read from it
            return {name: "date" if name == "date" else "text" for name in doc.fields}
        schema = SCHEMAS.get(doc.doc_type)
        return {
            name: field_kind(schema, name) if schema and name in schema.model_fields else "text"
            for name in doc.fields
        }

    def media_of(name: str) -> str:
        return _MEDIA.get(PurePosixPath(name).suffix.lower(), "application/octet-stream")

    def serve(rel: str | None, request: Request) -> Response:
        if rel is None or _is_private(rel):
            raise HTTPException(404, "That file is not available.")
        try:
            file = state.vault.open_file(rel)
        except VaultPathError:  # outside the vault, a link, gone: all the same to the caller
            raise HTTPException(404, "That file is not available.") from None
        return file_response(file, media_of(rel), request.headers.get("range"))

    def serve_staged_recording(item: Item, request: Request) -> Response:
        """A recording sent from a phone waits on this Mac, not in the vault: it is played from
        there while Arca asks whose visit it was."""
        staged = state.store.staged_name(item.id)
        if staged is not None and item.kind == FileKind.audio.value:
            try:
                ((_, path),) = state.staging.files(staged)
                file = path.open("rb")
            except (FileNotFoundError, ValueError):
                pass
            else:
                return file_response(file, media_of(path.name), request.headers.get("range"))
        raise HTTPException(404, "That file is not available.")

    def live_question(item: Item) -> Question | None:
        """The item's question. A copy question is rebuilt from a live check, so it names where
        the other copy is now, or says it is gone and offers only to keep both."""
        stored = item.question
        if stored is None:
            return None
        question = Question(
            Reason(stored["reason"]),
            stored["text"],
            stored["answer_kind"],
            [Option(o["value"], o["label"]) for o in stored["options"]],
            stored.get("field"),
        )
        if question.reason not in _COPY_REASONS:
            return question
        path = state.actions.other_copy_path(item)
        if path is None:
            keep = [o for o in question.options if o.value == "keep_both"]
            return dataclasses.replace(question, text=OTHER_COPY_GONE, options=keep)
        context = {"path": path}
        other_id = item.overrides.get("copy_of")
        other = state.store.document(other_id) if isinstance(other_id, str) else None
        if other is not None:
            context = {**copy_context(other), "path": path}
        return question_for([question.reason], None, state.household, context)

    def question_out(question: Question) -> QuestionOut:
        return QuestionOut(
            reason=question.reason.value,
            text=question.text,
            short=short_need(question),
            answer_kind=question.answer_kind,
            options=[OptionOut(value=o.value, label=o.label) for o in question.options],
            field=question.field,
        )

    def _paper_label(item: Item) -> str | None:
        doc_type = item_doc_type(item)
        if doc_type is None or doc_type is DocType.other:
            return None
        return LABEL.get(doc_type)

    def actions_of(item: Item) -> list[str]:
        if item.state == "filed" and item.document_id is not None:
            return ["open", "undo"]
        if item.state == "held":
            return ["retry", "discard"]
        if item.state != "asked":
            return []
        question = live_question(item)
        out = ["open", "undo"]
        if question is None:
            return [*out, "discard"]
        if question.answer_kind == "copy":
            out += [o.value for o in question.options if o.value != "discard"]
        elif question.answer_kind == "unlock":
            out.append("unlock")
        else:
            out.append("answer")
        return [*out, "discard"]

    def newest_entry_ids(entries: list[ActivityEntry]) -> dict[int, tuple[int, int]]:
        """For each item, its newest entry and its newest Undo (0 when there is none). A
        hearing's line is not counted as the newest: the paper's buttons stay where they were."""
        ids = sorted({e.item_id for e in entries if e.item_id is not None})
        if not ids:
            return {}
        marks = ",".join("?" * len(ids))
        with state.store.lock:
            rows = state.store.conn.execute(
                "select item_id, max(case when step != ? then id else 0 end), "
                "max(case when step = ? then id else 0 end) "
                f"from activity where item_id in ({marks}) group by item_id",
                [Step.heard.value, Step.undone.value, *ids],
            ).fetchall()
        return {r[0]: (r[1], r[2]) for r in rows}

    _READ_SECONDS = re.compile(r" in \d+(?:\.\d+)? s$")

    def activity_out(entry: ActivityEntry, newest: dict[int, tuple[int, int]]) -> ActivityOut:
        actions: list[str] = []
        document_id: str | None = None
        latest, undone = newest.get(entry.item_id, (0, 0)) if entry.item_id is not None else (0, 0)
        if entry.item_id is not None and latest == entry.id:
            try:
                item = state.store.item(entry.item_id)
                actions = actions_of(item)
                if owners.waiting(item) is not None:  # this phone may look, and change nothing
                    actions = [a for a in actions if a == "open"]
                if "open" in actions and item.state == "filed":
                    document_id = item.document_id  # what the viewer opens
            except KeyError:
                actions = []
        detail = _READ_SECONDS.sub("", entry.detail) if entry.step is Step.read else entry.detail
        return ActivityOut(
            id=entry.id,
            time=entry.time,
            item_id=entry.item_id,
            step=entry.step.value,
            outcome=entry.outcome,
            file=entry.file,
            detail=detail,
            actions=actions,
            document_id=document_id,
            undone_later=entry.step is Step.filed and undone > entry.id,
            by_name=entry.by_name,
            by_device=entry.by_device,
        )

    def opener(request: Request) -> Callable[[str], None]:
        """Opens the secrets store with a master password, counting the try first. Every route
        that takes the master password to open the store goes through here."""
        key = _master_key(request)

        def open_store(master_password: str) -> None:
            if not state.vault.exists(SECRETS_FILE):
                raise SecretsLocked(NO_SECRETS_FILE)
            wait = state.throttle.reserve(key)
            if wait > 0:
                raise TooManyTries(wait)
            state.gate.unlock(master_password)
            state.throttle.succeeded(key)

        return open_store

    def item_out(item: Item) -> ItemOut:
        return ItemOut(id=item.id, state=item.state)

    # -- routes --------------------------------------------------------------------------------

    # Registered on the app itself, so every route shows in `app.routes` for the card-photo check.
    add_access_routes(app, state)
    add_calendar_routes(app, state)
    add_push_routes(app, state)
    add_paper_routes(app, state)
    add_search_routes(app, state)
    add_reminder_routes(app, state)
    add_retype_routes(app, state)
    add_visit_routes(app, state)
    add_people_routes(app, state)
    add_summary_routes(app, state)
    add_page_routes(
        app, state, known_document, known_item, lambda: _detail(423, CARD_PHOTO_PRIVATE)
    )

    @app.get("/healthz", response_model=Health)
    def healthz(request: Request) -> Response | Health:
        if not from_the_mac(request):
            return JSONResponse({"status": "ok"})  # through serve: nothing else about this Mac
        return Health(status="ok", version=__version__, reader=settings.reader)

    @app.get("/v1/activity")
    def activity(
        limit: Annotated[int, Query(ge=1, le=500)] = 100,
        before: Annotated[int | None, Query(ge=1)] = None,
        day: Annotated[date | None, Query()] = None,
    ) -> list[ActivityOut]:
        effective_limit = 2000 if day is not None else limit
        entries = state.activity.entries(
            effective_limit, before, day.isoformat() if day is not None else None
        )
        newest = newest_entry_ids(entries)
        return [activity_out(e, newest) for e in entries]

    @app.get("/v1/activity/days")
    def activity_days(
        limit: Annotated[int, Query(ge=1, le=90)] = 30,
        before: Annotated[date | None, Query()] = None,
    ) -> ActivityDaysOut:
        days, more = state.activity.days(
            limit=limit, before=before.isoformat() if before is not None else None
        )
        return ActivityDaysOut(
            days=[ActivityDayOut(**dataclasses.asdict(d)) for d in days],
            more=more,
        )

    @app.get("/v1/inbox/progress")
    def progress() -> ProgressOut:
        return ProgressOut(**dataclasses.asdict(state.worker.progress()))

    @app.get("/v1/needs-a-look")
    def needs_a_look() -> list[NeedsALookOut]:
        out: list[NeedsALookOut] = []
        asked = state.activity.asked_at()
        for item in state.store.items(["asked"]):
            question = live_question(item)
            if question is None:
                continue
            out.append(
                NeedsALookOut(
                    id=item.id,
                    name=item.original_name,
                    # A type question has no paper yet: a guessed type beside "What kind of paper?"
                    # would read as decided, so the title falls back to the file's name.
                    paper=None if question.answer_kind == "type" else _paper_label(item),
                    recording=item.kind == FileKind.audio.value,
                    file=item.rel_path,
                    reasons=[r.value for r in item.reasons],
                    question=question_out(question),
                    since=asked.get(item.id, item.updated_at),
                    locked=owners.waiting(item),
                )
            )
        return out

    @app.post("/v1/needs-a-look/answer-many")
    def answer_many(body: AnswerManyIn) -> list[ItemOut]:
        return [
            item_out(i)
            for i in state.actions.answer_many(body.item_ids, body.value, owners.waiting)
        ]

    @app.post("/v1/needs-a-look/{item_id}/answer")
    def answer(item_id: int, body: AnswerIn) -> ItemOut:
        item = known_item(item_id)
        # A copy question's own "Discard" is refused later when the other copy is gone. Any other
        # discard may delete the only copy, so the screen has to have asked.
        if (
            body.kind == "discard"
            and not body.confirm
            and state.actions.other_copy_path(item) is None
        ):
            if item.rel_path is not None:
                raise AnswerError(ONLY_COPY)
            if state.worker.has_staging(item.id):  # sent from the app, so Drive never had it
                raise AnswerError(ONLY_COPY_HERE)
        return item_out(state.actions.answer(item_id, body.kind, body.value, body.field))

    @app.post("/v1/needs-a-look/{item_id}/unlock")
    def unlock(item_id: int, body: UnlockIn, request: Request) -> ItemOut:
        known_item(item_id)
        return item_out(
            state.actions.unlock(
                item_id, body.password, body.save, body.master_password, opener(request)
            )
        )

    @app.post("/v1/needs-a-look/{item_id}/undo")
    def undo_item(item_id: int) -> ItemOut:
        known_item(item_id)
        return item_out(state.actions.undo_item(item_id))

    @app.post("/v1/documents/{doc_id}/undo")
    def undo_document(doc_id: str) -> ItemOut:
        known_document(doc_id)
        return item_out(state.actions.undo_document(doc_id))

    @app.post("/v1/documents/{doc_id}/remove")
    def remove_document(doc_id: str, body: RemoveIn) -> ItemOut:
        known_document(doc_id)
        if not body.confirm:  # the screen has to have asked
            raise RemoveError("Say that you want to remove this paper. Nothing was changed.")
        return item_out(state.filer.remove(doc_id))

    @app.post("/v1/items/{item_id}/retry")
    def retry(item_id: int) -> ItemOut:
        known_item(item_id)
        return item_out(state.actions.retry(item_id))

    @app.get("/v1/documents/{doc_id}")
    def document(doc_id: str) -> DocumentOut:
        doc = known_document(doc_id)
        stored = state.store.lines_of(doc.id)
        # A card document, or a file that was ever a card photo, never gets a line to point at.
        card = doc.doc_type is DocType.card_front or is_card_photo(state.store, doc.sha256)
        located = {} if card else field_lines_of(doc, stored)
        # A card keeps to its pages with words: another one is its back, with the security code.
        worded = max([ln.page for ln in stored], default=0) + 1
        pages = worded if card else max(worded, state.store.pages_of(doc.id))
        if doc.doc_type is DocType.visit_recording:
            pages = 0  # it has no pages: the screen plays it
        change = state.store.retype(doc.id)
        return DocumentOut(
            id=doc.id,
            item_id=doc.item_id,
            doc_type=doc.doc_type.value,
            owner=doc.owner,
            area=doc.area,
            rel_path=doc.rel_path,
            doc_date=doc.doc_date,
            date_source=doc.date_source,
            description=doc.description,
            fields=doc.fields,
            issues=doc.issues,
            created_at=doc.created_at,
            drive_path=drive_path(settings.drive_prefix, doc.rel_path),
            people=[p for p, _ in state.store.people_of(doc.id)],
            field_kinds=field_kinds_of(doc),
            page_count=pages,
            field_lines={n: FieldLine(page=p, lines=ls) for n, (p, ls) in located.items()},
            has_secret=bool(doc.secret_ref),
            changing_to=change.doc_type.value if change else None,
            locked=owners.paper(doc.id),
        )

    @app.get("/v1/documents/{doc_id}/notes")
    def notes_get(doc_id: str) -> NotesOut:
        known_document(doc_id)
        n = state.store.notes_of(doc_id)
        return NotesOut(paper=n.paper, login=n.login)

    @app.put("/v1/documents/{doc_id}/notes")
    def notes_put(doc_id: str, body: NotesIn) -> NotesOut:
        doc = known_document(doc_id)
        if contains_card_number(body.paper) or contains_card_number(body.login):
            raise HTTPException(422, CARD_NOTE)
        try:
            n = state.store.set_notes(doc_id, body.paper, body.login)
        except sqlite3.IntegrityError:  # the document was removed (an Undo) since the check
            raise HTTPException(404, "That document is not in the vault.") from None
        state.store.enqueue_summary(doc.item_id)  # the page shows the notes
        # The text is never logged: only how long it was.
        log.info("notes saved: %d characters", len(body.paper) + len(body.login))
        return NotesOut(paper=n.paper, login=n.login)

    @app.get("/v1/documents/{doc_id}/file")
    def document_file(doc_id: str, request: Request) -> Response:
        doc = known_document(doc_id)
        if is_card_photo(state.store, doc.sha256):  # raw card bytes filed as something else
            return _detail(423, CARD_PHOTO_PRIVATE)
        return serve(doc.rel_path, request)

    @app.get("/v1/items/{item_id}/file")
    def item_file(item_id: int, request: Request) -> Response:
        item = known_item(item_id)
        if shares_card_photo(state.store, item):
            return _detail(423, CARD_PHOTO_PRIVATE)
        if item.rel_path is None:
            return serve_staged_recording(item, request)
        return serve(item.rel_path, request)

    @app.post("/v1/cards")
    async def upload_card(request: Request) -> CardOut:
        # Read the form here so the parser is limited to the three parts the route takes: a
        # front photo, an optional back photo and the master password.
        form = await request.form(max_files=2, max_fields=1)
        try:
            master_password = form.get("master_password")
            front = form.get("front")
            back = form.get("back")
            unknown = [k for k in form if k not in ("front", "back", "master_password")]
            if (
                unknown
                or not isinstance(master_password, str)
                or not isinstance(front, UploadFile)
                or not (back is None or isinstance(back, UploadFile))
            ):
                return _detail(422, NOT_UNDERSTOOD)  # type: ignore[return-value]
            photos: list[bytes] = []
            for part in (front, back):
                if part is None or not part.filename:
                    continue
                data = await part.read(MAX_UPLOAD_BYTES + 1)
                if len(data) > MAX_UPLOAD_BYTES:
                    raise HTTPException(413, TOO_LARGE)
                photos.append(data)
            result = await run_in_threadpool(
                state.cards.upload, photos, master_password, opener(request)
            )
            if isinstance(result, DocumentRecord):
                return CardOut(status="filed", document_id=result.id)
            return CardOut(status=result.state, item_id=result.id)
        finally:
            await form.close()  # drop the parsed parts, memory-backed or not

    @app.get("/v1/secrets/status")
    def secrets_status() -> SecretsStatusOut:
        # Two booleans and nothing else: no path, count or time.
        return SecretsStatusOut(
            exists=state.vault.exists(SECRETS_FILE), unlocked=state.gate.is_open()
        )

    @app.post("/v1/secrets/create")
    def secrets_create(body: MasterPasswordIn) -> dict[str, str]:
        if state.vault.exists(SECRETS_FILE):
            raise AnswerError(SECRETS_EXIST)
        names = [e.name for e in state.vault.list_root()]
        if any(_is_syncing(n) for n in names) or _drive_is_busy(state.vault, names):
            raise AnswerError(SECRETS_SYNCING)
        if state.store.count_documents_with_secrets() > 0:
            raise AnswerError(SECRETS_MISSING)
        try:
            state.gate.create(body.master_password)
        except FileExistsError:
            raise AnswerError(SECRETS_EXIST) from None
        return {"status": "created"}

    @app.post("/v1/secrets/unlock", response_model=None)
    def secrets_unlock(body: MasterPasswordIn, request: Request) -> dict[str, str]:
        opener(request)(body.master_password)
        return {"status": "unlocked"}

    @app.post("/v1/documents/{doc_id}/secret", response_model=SecretOut)
    def reveal_card_secret(
        doc_id: str, body: MasterPasswordIn, request: Request, response: Response
    ) -> Response | SecretOut:
        doc = known_document(doc_id)
        if doc.doc_type is not DocType.card_front or not doc.secret_ref:
            raise HTTPException(404, "That document is not in the vault.")
        if not state.vault.exists(SECRETS_FILE):
            raise SecretsLocked(NO_SECRETS_FILE)
        device_id = request.state.device_id
        key = _master_key(request)
        wait = state.throttle.reserve(key)
        if wait > 0:
            return _too_many(wait)
        try:
            secret = read_card_secret(state.vault, doc.secret_ref, body.master_password)
        except SecretsLocked:
            return _detail(403, WRONG_MASTER_PASSWORD)
        except KeyError:
            state.throttle.succeeded(key)
            raise HTTPException(404, "That document is not in the vault.") from None
        state.store.record_reveal(doc.id, device_id)
        state.throttle.succeeded(key)
        response.headers["Cache-Control"] = "no-store"
        response.headers["Pragma"] = "no-cache"
        return SecretOut(number=secret.number, expiry=secret.expiry, cvv=secret.cvv)

    @app.get("/v1/emergency-sheet")
    def emergency_sheet() -> HTMLResponse:
        return HTMLResponse(sheet_html(state.vault.root, state.worker.clock().date()))

    # Last, so that no API route is shadowed by the app's catch-all.
    add_web_routes(app, web_dist)
    return app
