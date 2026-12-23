"""Paper intake from the phone and Mac: validation, idempotent staging, and status mapping."""

from __future__ import annotations

import sqlite3
import threading
from collections.abc import Callable, Iterator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import PurePosixPath
from typing import Literal, cast
from uuid import UUID

from household_vault.access.who import sender
from household_vault.activity import Activity, Step
from household_vault.db import Item, ItemState, Store
from household_vault.filing.names import scrub_identifiers
from household_vault.intake.sniff import (
    EXTENSION,
    FileKind,
    broken_recording,
    recording_extension,
    sniff,
)
from household_vault.intake.staging import Staging
from household_vault.reading.source import document_key

MAX_UPLOAD_BYTES = 25 * 1024 * 1024
MAX_PAGES_PER_PAPER = 20
MAX_PAPER_BYTES = 100 * 1024 * 1024
MAX_RECORDING_BYTES = 200 * 1024 * 1024

TOO_LARGE = "That file is too large. Files can be up to 25 MB."
TOO_MANY_PAGES = f"A paper can have at most {MAX_PAGES_PER_PAPER} pages."
PAPER_TOO_LARGE = "That paper is too large. Papers can be up to 100 MB."
RECORDING_TOO_LARGE = "Recordings can be up to 200 MB, about two hours."
UNSUPPORTED_PAGE = "Arca can add photos, PDFs and recordings."
# Both causes, because the bytes do not tell them apart: a whole file of a kind the Mac cannot
# open reads the same as one that was cut short.
DAMAGED_RECORDING = (
    "This recording is damaged, or is of a kind Arca cannot open. "
    "Send it again from the recorder, or as an M4A or MP3."
)
ONE_PAPER_ONLY = "Send each PDF on its own, or send photos together as one paper."
ONE_RECORDING = "Send each recording on its own."
HELD_REASON = "Moved back to Inbox to be checked again."
DISCARDED_REASON = "Discarded."
GONE_REASON = "The file was removed before it could be filed."

# Keys match `worker.py` READER_DOWN, VAULT_AWAY, FOLDER_GONE.
_WAIT_REASONS: dict[str, str] = {
    "Waiting for the reader (Ollama is not running)": (
        "Waiting for the reader on the Mac. Arca tries again by itself."
    ),
    "Waiting for the vault folder to come back": (
        "Waiting for the vault folder on the Mac to come back."
    ),
    "Waiting for the folder to come back": ("Waiting for its folder on the Mac to come back."),
}
_WAIT_FALLBACK = "Waiting on the Mac. Arca tries again by itself."


PaperState = Literal["reading", "filed", "needs-answer", "waiting-secrets", "not-read"]

_STATE_MAP: dict[ItemState, PaperState] = {
    "queued": "reading",
    "reading": "reading",
    "filing": "reading",
    "undoing": "reading",
    "removing": "filed",
    "moving": "reading",
    "filed_pending_clear": "filed",
    "filed": "filed",
    "asked": "needs-answer",
    "held": "needs-answer",
    "waiting_secrets": "waiting-secrets",
    "gone": "not-read",
    "discarded": "not-read",
}


class PaperError(Exception):
    """Base error for rejected paper uploads, carrying the HTTP status for the route."""

    status: int = 400


class PaperValidationError(PaperError):
    status = 400


class PaperTooLargeError(PaperError):
    status = 413


class UnsupportedPageError(PaperError):
    status = 415


@dataclass(frozen=True)
class PaperReceipt:
    client_id: UUID
    item_id: int
    state: PaperState
    title: str
    created: bool


@dataclass(frozen=True)
class PaperStatus:
    client_id: UUID
    item_id: int
    state: PaperState
    title: str
    document_id: str | None = None
    where: str | None = None
    reason: str | None = None


def paper_state(item: Item) -> PaperState:
    """Map an internal item state to the phone-facing paper state."""
    return _STATE_MAP[item.state]


def _utc_iso(when: datetime) -> str:
    return when.astimezone(UTC).isoformat()


def page_limit(kind: FileKind, size: int) -> str | None:
    """Why one file of this kind and size is too large, or None when it is not."""
    if kind is FileKind.audio:
        return RECORDING_TOO_LARGE if size > MAX_RECORDING_BYTES else None
    return TOO_LARGE if size > MAX_UPLOAD_BYTES else None


def _safe_name(filename: str, kind: FileKind, first: bytes) -> str:
    base = PurePosixPath(filename.replace("\\", "/")).name
    scrubbed = scrub_identifiers(base) if base else ""
    if scrubbed:
        return scrubbed
    if kind is FileKind.audio:
        return f"recording.{recording_extension('', first)}"
    return f"paper.{EXTENSION[kind]}"


def _folder_of(rel_path: str | None) -> str | None:
    if not rel_path:
        return None
    parent = PurePosixPath(rel_path).parent
    return None if parent == PurePosixPath(".") else parent.as_posix()


def _title_of(original_name: str, state: PaperState, description: str | None) -> str:
    if state == "filed" and description and description != "Document":
        return description.replace(" - ", ", ")
    return original_name


def _reason_of(item: Item, state: PaperState) -> str | None:
    if state == "needs-answer":
        if isinstance(item.question, dict):
            text = item.question.get("text")
            if isinstance(text, str) and text:
                return text
        if item.state == "held":
            return HELD_REASON
        return None
    if state == "not-read":
        if item.state == "discarded":
            return DISCARDED_REASON
        if item.state == "gone":
            return GONE_REASON
    return None


class PaperIntake:
    """Receives, validates, stages, and tracks papers sent from the app."""

    def __init__(
        self,
        store: Store,
        staging: Staging,
        clock: Callable[[], datetime],
        activity: Activity,
    ) -> None:
        self.store = store
        self.staging = staging
        self.clock = clock
        self.activity = activity
        self._inflight_guard = threading.Lock()
        self._inflight: dict[str, tuple[threading.Lock, int]] = {}

    @contextmanager
    def _lock_for(self, client_id: UUID) -> Iterator[None]:
        key = str(client_id)
        with self._inflight_guard:
            lock, count = self._inflight.get(key, (threading.Lock(), 0))
            self._inflight[key] = (lock, count + 1)
        try:
            with lock:
                yield
        finally:
            with self._inflight_guard:
                cur_lock, cur_count = self._inflight[key]
                if cur_count <= 1:
                    self._inflight.pop(key, None)
                else:
                    self._inflight[key] = (cur_lock, cur_count - 1)

    def _find_upload(self, client_id: UUID) -> PaperReceipt | None:
        with self.store.lock:
            row = self.store.conn.execute(
                "select u.client_id, u.item_id, i.state, i.original_name,"
                " d.description as doc_description"
                " from uploads u"
                " join items i on i.id = u.item_id"
                " left join documents d on d.id = i.document_id"
                " where u.client_id = ?",
                (str(client_id),),
            ).fetchone()
        if row is None:
            return None
        state = _STATE_MAP[cast(ItemState, row["state"])]
        return PaperReceipt(
            client_id=UUID(row["client_id"]),
            item_id=int(row["item_id"]),
            state=state,
            title=_title_of(str(row["original_name"]), state, row["doc_description"]),
            created=False,
        )

    @staticmethod
    def _validate_pages(
        pages: Sequence[tuple[str, bytes]], types: Sequence[str]
    ) -> list[tuple[FileKind, bytes]]:
        if not pages:
            raise PaperValidationError("Attach at least one page.")
        if len(pages) > MAX_PAGES_PER_PAPER:
            raise PaperTooLargeError(TOO_MANY_PAGES)

        total = 0
        typed: list[tuple[FileKind, bytes]] = []
        for index, (name, data) in enumerate(pages):
            kind = sniff(data)
            # What it is comes before how large it is: only a known kind has a limit to name.
            if kind is None:
                said = types[index] if index < len(types) else ""
                if broken_recording(name, data, said):
                    raise UnsupportedPageError(DAMAGED_RECORDING)
                raise UnsupportedPageError(UNSUPPORTED_PAGE)
            too_large = page_limit(kind, len(data))
            if too_large is not None:
                raise PaperTooLargeError(too_large)
            if kind is not FileKind.audio:  # a recording is one paper, with a limit of its own
                total += len(data)
                if total > MAX_PAPER_BYTES:
                    raise PaperTooLargeError(PAPER_TOO_LARGE)
            typed.append((kind, data))

        if len(typed) > 1:
            if any(kind is FileKind.audio for kind, _ in typed):
                raise PaperValidationError(ONE_RECORDING)
            if any(kind is FileKind.pdf for kind, _ in typed):
                raise PaperValidationError(ONE_PAPER_ONLY)
        return typed

    def receive(
        self,
        client_id: UUID,
        pages: list[tuple[str, bytes]],
        device_id: str,
        person: str | None = None,
        types: Sequence[str] = (),
    ) -> PaperReceipt:
        """Stage and queue a paper idempotently by `client_id`. `person` is whose visit a
        recording was; it means nothing for a paper, which is read. A person who is not in the
        household is not an error: the Mac asks. `types` is what the sender called each page; it
        is only used to word a refusal."""
        existing = self._find_upload(client_id)
        if existing is not None:
            return existing

        typed = self._validate_pages(pages, types)

        with self._lock_for(client_id):
            existing = self._find_upload(client_id)
            if existing is not None:
                return existing

            name = str(client_id)
            try:
                self.staging.put(client_id, typed)
            except FileExistsError:
                existing = self._find_upload(client_id)
                if existing is not None:
                    return existing
                raise

            saved = False
            try:
                sha = document_key([data for _, data in typed])
                original_name = _safe_name(pages[0][0], *typed[0])
                now = self.clock()
                with self.store.transaction():
                    item = self.store.add_item(sha, original_name, None, now, origin="upload")
                    self.store.update_item(item.id, kind=typed[0][0].value, **sender())
                    # Looked up here, inside the transaction a change of household also takes.
                    people = {p.id for p in self.store.household().people}
                    if typed[0][0] is FileKind.audio and person in people:
                        self.store.update_item(item.id, overrides={"owner": person})
                    self.store.enqueue(item.id, "process")
                    self.store.conn.execute(
                        "insert into uploads"
                        " (client_id, item_id, device_id, staged, pages, created_at)"
                        " values (?, ?, ?, ?, ?, ?)",
                        (name, item.id, device_id, name, len(typed), _utc_iso(now)),
                    )
                    self.activity.record(item.id, Step.added, "added", f"Added {original_name}")
                    # Last, inside the transaction: the worker cannot claim the job before the
                    # pages are in place, and a stop here leaves no row that would answer the
                    # phone's resend as received. A folder without a row is swept at the start.
                    self.staging.commit(name)
                saved = True
                stored = self.store.item(item.id)
                return PaperReceipt(
                    client_id=client_id,
                    item_id=stored.id,
                    state=paper_state(stored),
                    title=stored.original_name,
                    created=True,
                )
            except sqlite3.IntegrityError:
                self.staging.remove(f"{name}.partial")
                existing = self._find_upload(client_id)
                if existing is not None:
                    return existing
                raise
            except BaseException:
                # Once the transaction is in, the paper is: its row and folder stay, and a resend
                # finds the row. Before that the rows are rolled back, so the pages go too.
                if not saved:
                    self.staging.remove(f"{name}.partial")
                    self.staging.remove(name)
                raise

    def _build_statuses(self, rows: list[sqlite3.Row]) -> list[PaperStatus]:
        statuses: list[PaperStatus] = []
        for row in rows:
            item = self.store.item(int(row["item_id"]))
            state = paper_state(item)
            doc_id = item.document_id if state == "filed" else None
            where = _folder_of(row["doc_rel_path"]) if state == "filed" else None
            detail = self.store.deferred_waiting_detail(item.id) if item.state == "queued" else None
            reason = (
                _WAIT_REASONS.get(detail, _WAIT_FALLBACK)
                if detail is not None
                else _reason_of(item, state)
            )
            statuses.append(
                PaperStatus(
                    client_id=UUID(row["client_id"]),
                    item_id=item.id,
                    state=state,
                    title=_title_of(item.original_name, state, row["doc_description"]),
                    document_id=doc_id,
                    where=where,
                    reason=reason,
                )
            )
        return statuses

    def status(self, client_ids: list[UUID]) -> list[PaperStatus]:
        """Return the current status of each known `client_id`, preserving request order."""
        unique = list(dict.fromkeys(str(cid) for cid in client_ids))
        if not unique:
            return []
        marks = ",".join("?" * len(unique))
        with self.store.lock:
            rows = self.store.conn.execute(
                "select u.client_id, u.item_id, d.rel_path as doc_rel_path,"
                " d.description as doc_description"
                " from uploads u"
                " join items i on i.id = u.item_id"
                " left join documents d on d.id = i.document_id"
                f" where u.client_id in ({marks})",
                unique,
            ).fetchall()
            by_id = {s.client_id: s for s in self._build_statuses(rows)}
        return [by_id[UUID(cid)] for cid in unique if UUID(cid) in by_id]

    def recent(self, device_id: str, limit: int = 20) -> list[PaperStatus]:
        """Return up to `limit` most recent papers sent by `device_id`, newest first."""
        if limit <= 0:
            return []
        with self.store.lock:
            rows = self.store.conn.execute(
                "select u.client_id, u.item_id, d.rel_path as doc_rel_path,"
                " d.description as doc_description"
                " from uploads u"
                " join items i on i.id = u.item_id"
                " left join documents d on d.id = i.document_id"
                " where u.device_id = ?"
                " order by u.created_at desc, u.item_id desc"
                " limit ?",
                (device_id, limit),
            ).fetchall()
            return self._build_statuses(rows)
