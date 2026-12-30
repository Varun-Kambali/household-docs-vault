"""The worker: one background loop that takes files from Inbox through the checks, the reader,
the filing decision and the filer, one job at a time (so one model-heavy step runs at a time).

Every outcome of a check or a read ends in one of three places: the document is filed, the file
waits in `Needs a look` with one question, or (for a card, until the secrets store is open) it
stays in `Inbox`. A file that is being worked on or is filed (`BUSY`) is never routed or filed
again: the filer refuses it too. Passwords for locked PDFs live only in `pending_passwords`, in
memory, and are dropped when the job ends.
"""

from __future__ import annotations

import contextlib
import dataclasses
import logging
import threading
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta
from io import BytesIO
from typing import Any, Literal, Protocol

from household_vault import nightly, push, retype
from household_vault.access.tailnet import ServeWatch
from household_vault.activity import Activity, Step
from household_vault.config import Settings
from household_vault.db import QUIET_JOBS, DocumentRow, Item, ItemState, Job, RetypeState, Store
from household_vault.doctypes import LABEL, DocType
from household_vault.filing.cardness import is_card_photo, shares_card_photo
from household_vault.filing.decide import (
    Decision,
    Overrides,
    base_field,
    decide,
    decision_as_filed,
)
from household_vault.filing.filer import BUSY, Filer, PersonGone, RelocateError, TargetGone
from household_vault.filing.names import folder_key, person_folder
from household_vault.filing.questions import (
    copy_context,
    question_for,
    upload_again_question,
)
from household_vault.filing.records import stored_reading
from household_vault.gcal.sync import GcalSync
from household_vault.intake.checks import CheckResult, check_file, check_staged
from household_vault.intake.join import join_photos
from household_vault.intake.mp4 import recorded_day
from household_vault.intake.sniff import (
    EXTENSION,
    FileKind,
    names_a_recording,
    recording_extension,
)
from household_vault.intake.staging import Staging
from household_vault.intake.watcher import Settler, inbox_listing
from household_vault.periods import local_today
from household_vault.push.send import PushSender
from household_vault.reading.engines import Engines
from household_vault.reading.ollama import ModelUnavailable
from household_vault.reading.pipeline import Reading, read_document
from household_vault.reading.render import DamagedFileError, LockedPdfError
from household_vault.reading.source import DocumentSource
from household_vault.reasons import Reason
from household_vault.search.vectors import VectorIndex
from household_vault.summary.model import load_summary_settings
from household_vault.summary.pdf import page_in, write_all
from household_vault.vaultroot import (
    INBOX,
    SYSTEM,
    CopyMismatch,
    VaultGone,
    VaultPathError,
    VaultRoot,
)
from household_vault.visits.job import Drafting, Hearing, Later, wait_after
from household_vault.visits.store import Visits

log = logging.getLogger(__name__)

# Items are added before their file is read, so their hash is not known yet.
UNKNOWN_SHA = "0" * 64
FIRST_WAIT_SECONDS = 30
LONGEST_WAIT_SECONDS = 600
READER_DOWN = "Waiting for the reader (Ollama is not running)"
FOLDER_GONE = "Waiting for the folder to come back"
VAULT_AWAY = "Waiting for the vault folder to come back"
SUMMARY_AWAY = "Waiting to write the What we have pages (the vault folder is not reachable)"
SUMMARY_RETRY_SECONDS = 600
MOVE_TRIES = 8  # about an hour of growing waits
_LEFT = "Its file was changed or removed in Drive, or is a photo of a card, so it was not moved."
SECRETS_CLOSED = "Waiting for the secrets store to be unlocked"

_CHECK_REASONS: dict[str, Reason] = {
    "empty": Reason.empty_file,
    "unsupported": Reason.unsupported_type,
    "damaged": Reason.damaged,
    "locked": Reason.locked,
    "duplicate": Reason.duplicate,
}
_WHY: dict[Reason, str] = {
    Reason.empty_file: "it is empty",
    Reason.unsupported_type: "it is not a PDF, a photo or a recording",
    Reason.damaged: "it is damaged",
}
# States of a finished item for the batch count.
_FINISHED: frozenset[ItemState] = frozenset(
    {"filed", "filed_pending_clear", "asked", "gone", "discarded", "waiting_secrets", "held"}
)


class CardHandler(Protocol):
    """Reads a card photo into the secrets store and files its masked copy (Task 20)."""

    def handle(
        self,
        item: Item,
        reading: Reading,
        source: DocumentSource,
        origin: Literal["inbox", "upload"],
    ) -> Literal["filed", "waiting", "asked"]: ...

    def ready(self) -> bool: ...

    def held_reading(self, item_id: int, sha256: str) -> Reading | None:
        """The reading kept while the gate was closed (so the card is read once), or None."""
        ...

    def reading_now(self) -> bool:
        """True while a card is read outside the worker (an upload)."""
        ...


class HoldCards:
    """The handler until the secrets store exists: the file stays in `Inbox`, untouched, and the
    worker marks it `waiting_secrets` and logs why."""

    def ready(self) -> bool:
        return False

    def held_reading(self, item_id: int, sha256: str) -> Reading | None:
        return None

    def reading_now(self) -> bool:
        return False

    def handle(
        self,
        item: Item,
        reading: Reading,
        source: DocumentSource,
        origin: Literal["inbox", "upload"],
    ) -> Literal["filed", "waiting", "asked"]:
        return "waiting"


@dataclass(frozen=True)
class Progress:
    waiting: int
    current: str | None
    step: str | None
    total_in_batch: int
    done_in_batch: int
    asked_in_batch: int
    batch_started_at: datetime | None


def overrides_of(item: Item) -> Overrides:
    """The owner's answers stored on an item, as the filing rules take them."""
    stored = item.overrides
    doc_type = stored.get("doc_type")
    return Overrides(
        doc_type=DocType(doc_type) if doc_type else None,
        owner=stored.get("owner"),
        fields=dict(stored.get("fields") or {}),
        keep_copy=bool(stored.get("keep_copy")),
    )


def effective_reading(reading: Reading, ov: Overrides) -> Reading:
    """The reading with the owner's answers applied, so a question is asked about what is still
    wrong and not about what was already answered."""
    overridden = {base_field(k) for k in ov.fields}
    return reading.model_copy(
        update={
            "doc_type": ov.doc_type or reading.doc_type,
            "fields": {**reading.fields, **ov.fields},
            "issues": {k: v for k, v in reading.issues.items() if base_field(k) not in overridden},
        }
    )


class Worker:
    def __init__(
        self,
        settings: Settings,
        vault: VaultRoot,
        store: Store,
        activity: Activity,
        engines: Engines,
        filer: Filer,
        cards: CardHandler,
        clock: Callable[[], datetime],
        vectors: VectorIndex | None = None,
        serve_watch: ServeWatch | None = None,
        staging: Staging | None = None,
        push_sender: PushSender | None = None,
        ts_host: str | None = None,
        gcal: GcalSync | None = None,
    ) -> None:
        self.settings = settings
        self.serve_watch = serve_watch
        self.push_sender = push_sender
        self.ts_host = ts_host
        self.gcal = gcal
        self.vectors = vectors
        self.staging = staging if staging is not None else Staging.from_settings(settings)
        self.vault = vault
        self.store = store
        self.activity = activity
        self.engines = engines
        self.filer = filer
        self.cards = cards
        self.clock = clock
        # Passwords of locked PDFs, by item id. In memory only, dropped when the job ends.
        self.pending_passwords: dict[int, str] = {}
        # The same for a filed PDF that is read again as another type, by document id.
        self.retype_passwords: dict[str, str] = {}
        self._recover_after: datetime | None = None
        self._recover_tries = 0
        self._settler = Settler(settings.settle_seconds, lambda: clock().timestamp())
        self._seen: dict[str, str] = {}
        self._seen_ids: dict[str, int] = {}
        self._tidy_after: datetime | None = None
        self._secrets_tried: set[int] = set()
        self._batch_lock = threading.Lock()
        self._batch: set[int] = set()
        self._batch_open = False
        self._batch_started: datetime | None = None
        self._current: str | None = None
        self._step: str | None = None
        # Set when the app is being stopped, so that a long job can end early.
        self._stop = threading.Event()
        self.visits = Visits(store)
        # When a held or waiting file was first missing from Inbox, by item id.
        self._missing_since: dict[int, tuple[datetime, int]] = {}

    # -- the loop ------------------------------------------------------------------------------

    def scan(self) -> int:
        """Queue what is new in Inbox and what can go on. Returns how many items it queued."""
        self._finish_what_was_left()
        self._tidy_old_folders()
        queued = 0
        try:
            listing: Mapping[str, tuple[int, int]] | None = inbox_listing(self.vault)
        except VaultGone:
            listing = self._listing_after_making_inbox()
        ready = self._settler.ready(listing) if listing is not None else []
        for name in ready:
            rel = f"{INBOX}/{name}"
            if self.store.item_at(rel) is not None:
                continue
            with self.store.transaction():
                item = self.store.add_item(UNKNOWN_SHA, name, rel, self.clock())
                self.store.enqueue(item.id, "process")
            self.activity.record(item.id, Step.noticed, "new", f"Found {name} in Inbox", file=rel)
            queued += 1
        if self.cards.ready():
            for item in self.store.items(["waiting_secrets"]):
                if item.id not in self._secrets_tried:
                    self._secrets_tried.add(item.id)
                    self.store.requeue(item.id)
                    queued += 1
        if listing is not None:
            self._notice_vanished(listing)
        queued += self._start_visits()
        self._refresh_batch()
        return queued

    def _start_visits(self) -> int:
        """A visit, and the job that hears it, for each filed recording that has none."""
        started = 0
        for doc_id, item_id in self.visits.unstarted():
            try:
                with self.store.transaction():
                    self.visits.start(doc_id)
                    self.store.enqueue(item_id, "hear")
            except KeyError:  # removed since it was listed
                continue
            started += 1
        return started

    def _finish_what_was_left(self) -> None:
        """A move or a filing that was cut off is finished once the vault folder is there, with
        no restart; one that keeps failing is tried again after a longer and longer wait."""
        if not self.filer.unfinished or not self._vault_present():
            return
        if self._recover_after is not None and self.clock() < self._recover_after:
            return
        wait = min(FIRST_WAIT_SECONDS * 2 ** min(self._recover_tries, 10), LONGEST_WAIT_SECONDS)
        self._recover_after = self.clock() + timedelta(seconds=wait)
        self._recover_tries += 1
        self._recover()

    def _recover(self) -> None:
        for item_id in self.filer.recover():
            if self.store.item(item_id).state == "filed":
                self.remove_staging(item_id)
        if not self.filer.unfinished:
            self._recover_after, self._recover_tries = None, 0
        # A paper whose filing was cut off while its person got another name is in the old folder,
        # and so is one whose move was given up.
        self.filer.queue_out_of_place()

    def _listing_after_making_inbox(self) -> Mapping[str, tuple[int, int]] | None:
        """Inbox could not be listed. With the vault present the owner (or Drive) removed the
        folder, so it is made again; with the vault away nothing is done."""
        if not self._vault_present():
            return None
        try:
            self.vault.mkdirs(INBOX)
            return inbox_listing(self.vault)
        except VaultGone:
            return None

    def _notice_vanished(self, listing: Mapping[str, tuple[int, int]]) -> None:
        """A held, waiting or asked file that left Inbox (moved on the phone, removed in Drive)
        ends as gone, so its name is free again. Only when Inbox was listed, and only when the file
        is missing on two scans at least `settle_seconds` apart, so a sync that hides a file for
        a moment does not end it."""
        now = self.clock()
        watching = self.store.items(["held", "waiting_secrets", "asked"])
        for item in watching:
            rel = item.rel_path
            if rel is None:
                continue
            if rel.startswith(f"{INBOX}/"):
                here = rel.removeprefix(f"{INBOX}/") in listing
            else:  # Needs a look and anywhere else: by path, with the vault known to be there
                try:
                    here = self.vault.exists(rel) or not self._vault_present()
                except VaultPathError:
                    continue
            if here:
                self._missing_since.pop(item.id, None)
                continue
            since, scans = self._missing_since.get(item.id, (now, 0))
            self._missing_since[item.id] = (since, scans + 1)
            if scans + 1 >= 2 and (now - since).total_seconds() >= self.settings.settle_seconds:
                self._missing_since.pop(item.id, None)
                self._gone(item)
        live = {i.id for i in watching}
        for item_id in [i for i in self._missing_since if i not in live]:
            del self._missing_since[item_id]

    def run_once(self) -> bool:
        """Claim one job and run it. False when there is none to run."""
        self._refresh_batch()
        job = self.store.claim_next(self.clock())
        if job is None:
            return False
        if job.kind == "embed":
            self._run_embed_job(job)
            self._refresh_batch()
            return True
        if job.kind == "summary":
            self._run_summary_job(job)
            self._refresh_batch()
            return True
        if job.kind == "retype":
            self._run_retype_job(job)
            self._refresh_batch()
            return True
        if job.kind == "relocate":
            self._run_move_job(job)
            self._refresh_batch()
            return True
        if job.kind in ("hear", "draft"):
            self._run_visit_job(job)
            self._refresh_batch()
            return True
        deferred = False
        failed = False
        try:
            item = self.store.item(job.item_id)
            if item.state in ("queued", "reading"):
                deferred = self._run(job.id, job.kind, job.attempts, item)
        except Exception as exc:  # the job's own bookkeeping failed; the item is held
            failed = True
            self._give_up(job.item_id, exc)
        finally:
            self._current = None
            self._step = None
            if not deferred:
                self.pending_passwords.pop(job.item_id, None)
                self.store.finish(job.id, "failed" if failed else "done")
        self._refresh_batch()
        return True

    def _run_embed_job(self, job: Job) -> None:
        """Run an embed job on its own. Whatever goes wrong, the item it belongs to is left as
        it is: no held state, no error row, no change to a password waiting for a reprocess."""
        deferred = False
        try:
            deferred = self._embed(job.id, job.attempts, self.store.item(job.item_id))
        except Exception as exc:
            log.warning("embed job %s ended badly: %s", job.id, type(exc).__name__)
        finally:
            self._current = None
            self._step = None
            if not deferred:
                try:
                    self.store.finish(job.id, "done")
                except KeyError:
                    log.warning("embed job %s was not running when it ended", job.id)

    def _run_visit_job(self, job: Job) -> None:
        """Hear a filed recording, or draft what was heard of it (see `visits.job`). The paper
        stays filed whatever happens."""
        step: Hearing | Drafting
        if job.kind == "hear":
            step = Hearing(
                self.store,
                self.vault,
                self.activity,
                self.settings,
                self.clock,
                self._stop.is_set,
                self._vault_present,
                self.cards.reading_now,
                self.engines.make_room,
            )
        else:
            step = Drafting(
                self.store,
                self.engines.ask,
                self._stop.is_set,
                self.cards.reading_now,
                self.vault,
                self.settings,
                self._vault_present,
                self.engines.make_room,
            )
        later: Later | None = None
        # no `current`: a recording is not a paper on its way in
        self._step = "hearing" if job.kind == "hear" else "drafting"
        try:
            later = step.run(job.item_id, job.attempts)
        except Exception as exc:  # its own bookkeeping failed: the type is all that is logged
            log.warning("%s job %s ended badly: %s", job.kind, job.id, type(exc).__name__)
            later = Later(wait_after(job.attempts))  # never left without a job
        finally:
            self._step = None
            if later is None:
                self.store.finish(job.id, "done")
            else:
                self.store.defer(job.id, self.clock() + later.wait, tried=later.tried)

    def _run_retype_job(self, job: Job) -> None:
        """Read a filed paper again as the type that was chosen. The paper stays filed as it is
        whatever happens here: what was read waits to be confirmed (see `retype`)."""
        deferred = False
        try:
            deferred = self._read_again(job)
        except Exception as exc:
            log.warning("retype job %s ended badly: %s", job.id, type(exc).__name__)
        finally:
            self._current = None
            self._step = None
            if not deferred:
                self.store.finish(job.id, "done")

    def _read_again(self, job: Job) -> bool:
        """True when it was put off because the reader or the vault folder is away."""
        item = self.store.item(job.item_id)
        asked = self.store.retype(item.document_id) if item.document_id else None
        if asked is None or asked.state != "reading":
            self._forget_retype_passwords()
            return False
        self._current = item.original_name
        self._step = "reading"
        waiting: str | None = None
        state: RetypeState = "failed"
        reading: dict[str, Any] | None = None
        problem: str | None = None
        try:
            state, reading, problem = retype.read_again(
                self.store,
                self.vault,
                self.engines,
                self.settings.mode,
                asked,
                self.retype_passwords.get(asked.document_id),
            )
        except ModelUnavailable:
            waiting = READER_DOWN
        except VaultGone:
            if self._vault_present():
                problem = retype.CHANGED
            else:
                waiting = VAULT_AWAY
        except Exception as exc:  # the type of the error is all that is logged
            log.warning("reading item %s again failed: %s", item.id, type(exc).__name__)
            problem = retype.NOT_READ
        if waiting is not None:
            self.store.end_retype(asked, "reading", problem=waiting)
            wait = min(FIRST_WAIT_SECONDS * 2 ** min(job.attempts, 10), LONGEST_WAIT_SECONDS)
            self.store.defer(job.id, self.clock() + timedelta(seconds=wait))
            return True
        self.store.end_retype(asked, state, reading, problem)
        self._forget_retype_passwords()
        return False

    def _forget_retype_passwords(self) -> None:
        """Keep a password only while its paper is still to be read: another kind chosen during a
        reading needs it again, a finished or undone paper does not."""
        with self.store.lock:
            for doc_id in list(self.retype_passwords):
                row = self.store.retype(doc_id)
                if row is None or row.state != "reading":
                    self.retype_passwords.pop(doc_id, None)

    def _run_move_job(self, job: Job) -> None:
        """Move a filed paper to its person's folder of now, or to the person it was given to
        (see `household_book`). The paper stays filed whatever happens here."""
        deferred = False
        try:
            deferred = self._move_paper(job)
        except Exception as exc:  # the paper still waits to move: tried again, later at a start
            log.warning("move job %s ended badly: %s", job.id, type(exc).__name__)
            deferred = job.attempts + 1 < MOVE_TRIES
            if deferred:
                self._put_off(job)
        finally:
            self._current = None
            self._step = None
            if not deferred:
                self.store.finish(job.id, "done")

    def _put_off(self, job: Job) -> None:
        wait = min(FIRST_WAIT_SECONDS * 2 ** min(job.attempts, 10), LONGEST_WAIT_SECONDS)
        self.store.defer(job.id, self.clock() + timedelta(seconds=wait))

    def _move_paper(self, job: Job) -> bool:
        """True when it was put off: the vault folder is away or the paper is busy. The lock is
        held to the end, so a name or a person asked for meanwhile comes after this move and is
        not taken for the one that was just done or given up."""
        with self.filer.lock:
            return self._move_paper_now(job)

    def _move_paper_now(self, job: Job) -> bool:
        item = self.store.item(job.item_id)
        doc = self.store.document(item.document_id) if item.document_id else None
        waiting = self.store.move_of(doc.id) if doc is not None else None
        if doc is None or waiting is None:
            return False
        to = waiting[0]
        try:
            decision = decision_as_filed(doc, to or doc.owner, self.filer.household)
        except KeyError:  # removed by an edit of the household file by hand
            self.store.drop_move(doc.id)
            return False
        assert decision.folder is not None
        here = doc.rel_path.rpartition("/")[0]
        if decision.owner == doc.owner and folder_key(here) == folder_key(decision.folder):
            self.store.drop_move(doc.id)
            return False
        self._current = item.original_name
        self._step = "moving"
        again = "Move their papers again" if to else "Save their name again"
        why = f"{doc.description} stays where it is. It could not be moved. {again} in Household."
        try:
            if doc.secret_ref is None and shares_card_photo(self.store, item):
                raise RelocateError(retype.CARD_IN)  # only the masked copy of a card is ever moved
            self.filer.relocate(doc, decision, None, answers={"owner": to} if to else None)
            return False
        except RelocateError as exc:
            final = self._vault_present() and self._still_so(item, doc)
            why = f"{doc.description} stays where it is. {exc}"
            if final and to:
                whose = self._give_without_moving(doc, decision)
                why = why if whose is None else f"{doc.description} is now under {whose}. {_LEFT}"
        except Exception as exc:  # the folder is away, or the disk refused: the type is logged
            log.warning("moving the paper of item %s failed: %s", item.id, type(exc).__name__)
            final = self._vault_present() and job.attempts + 1 >= MOVE_TRIES
        if not final:
            self._put_off(job)
            return True
        self.store.drop_move(doc.id)
        self.activity.record(item.id, Step.error, "not_moved", why, file=doc.rel_path)
        return False

    def _give_without_moving(self, doc: DocumentRow, decision: Decision) -> str | None:
        """A paper given to someone whose file cannot be moved is theirs all the same, so that
        the person it was can be removed. Returns the new person's name, or None when refused."""
        try:
            owner = self.filer.reassign(doc, decision).owner
        except RelocateError:
            return None
        return "Home" if owner == "home" else self.filer.household.by_id(owner).name

    def _still_so(self, item: Item, doc: DocumentRow) -> bool:
        """The paper is filed as it was when its move was refused, so trying again is no use."""
        return self.store.item(item.id).state == "filed" and self.store.document(doc.id) == doc

    def _tidy_old_folders(self) -> None:
        """Once every paper has moved: write the What we have pages under the new names, then
        remove the old page and the folders that are empty. A folder with anything else in it
        stays, and nothing in it is touched."""
        old = self.store.old_folders()
        if not old or self.store.moves_by_owner() or not self._vault_present():
            return
        if self.filer.unfinished:  # a filing that was cut off may still end in one of them
            return
        if self._tidy_after is not None and self.clock() < self._tidy_after:
            return
        try:
            self._write_summaries()
            for was, now in old.items():
                self._tidy_folder(was, now)
                self.store.drop_old_folder(was)
            self._tidy_after = None
        except Exception as exc:
            self._tidy_after = self.clock() + timedelta(seconds=SUMMARY_RETRY_SECONDS)
            log.warning("an old folder could not be tidied: %s", type(exc).__name__)

    def _tidy_folder(self, was: str, now: str | None) -> None:
        household = self.filer.household
        with self.filer.lock:
            if now is not None and folder_key(was) == folder_key(now):
                self.vault.respell_dir(was, now)
                return
            in_use = {folder_key(person_folder(p.id, household)) for p in household.people}
            if folder_key(was) in in_use | {folder_key("Home")}:
                return  # someone has that name again
            with contextlib.suppress(VaultGone):
                self.vault.unlink(page_in(was))
            with contextlib.suppress(VaultGone):
                self.vault.remove_empty_dirs(was)

    def _run_summary_job(self, job: Job) -> None:
        """Write every What we have page that changed. Like an embed job it never touches the
        item it carries. When the vault folder is away or a write fails, the job runs again in
        ten minutes, with one activity line for the first failure only."""
        deferred = False
        failed = False
        try:
            self._write_summaries()
        except (VaultPathError, OSError) as exc:
            self.store.defer(job.id, self.clock() + timedelta(seconds=SUMMARY_RETRY_SECONDS))
            deferred = True
            if job.attempts == 0:
                self.activity.record(None, Step.waiting, "waiting", SUMMARY_AWAY)
            log.warning("the What we have pages were not written: %s", type(exc).__name__)
        except Exception as exc:  # the job must not stop the queue, and is not run again
            failed = True
            log.warning("the What we have pages failed: %s", type(exc).__name__)
        finally:
            if not deferred:
                try:
                    self.store.finish(job.id, "failed" if failed else "done")
                except KeyError:
                    log.warning("summary job %s was not running when it ended", job.id)

    def _write_summaries(self) -> None:
        """Every What we have page that changed, by `write_all`; a page that cannot be drawn is
        one activity line naming the owner id (never the content)."""

        today = local_today(self.clock)

        def record_error(person_id: str, error: str) -> None:
            nightly.record_page_error(self.store, self.activity, person_id, error, today)

        write_all(self.vault, self.store, today, load_summary_settings(self.store), record_error)

    def drain(self, max_seconds: float = 600.0, stop: threading.Event | None = None) -> None:
        """Scan and run jobs until nothing is left to do, or until `stop` is set (checked
        between jobs, so a shutdown waits for the job in hand and no longer)."""
        if stop is not None:
            self._stop = stop
        self._seen = {}
        self._seen_ids = {}
        self._secrets_tried = set()
        deadline = time.monotonic() + max_seconds
        while time.monotonic() < deadline and not (stop is not None and stop.is_set()):
            queued = self.scan()
            ran = self.run_once()
            if not ran and not queued:
                break

    def sweep_staging(self) -> int:
        """Sweep orphan, `.partial`, and finished staging folders before intake serves requests."""
        removed = self.staging.sweep(self.store.active_staged_names())
        self.store.clear_finished_staged()
        return removed

    def start_up(self) -> None:
        """Finish what a stop left half done, and run again the jobs it cut off."""
        started = self.clock()
        try:
            self.vault.mkdirs(SYSTEM)
        except VaultGone:
            log.warning("the vault folder is not there yet")
        self._recover()
        self.visits.end_cut_off()
        for job in self.store.running_jobs():
            self.store.finish(job.id, "done")
            if job.kind == "summary":
                self.store.enqueue_summary(job.item_id)
            elif job.kind in ("retype", "relocate"):
                self.store.enqueue(job.item_id, job.kind)
            elif job.kind != "embed" and self.store.item(job.item_id).state in (
                "queued",
                "reading",
            ):
                self.store.requeue(job.item_id, job.kind)
        for item_id in self.store.moves_without_a_job():
            self.store.enqueue(item_id, "relocate")
        # Recordings that waited, for a listener that was not set up or a file that was not there.
        for item_id in self.visits.without_job("waiting", "hear"):
            self.store.enqueue(item_id, "hear")
        # Heard visits with no draft yet: cut off, or heard before there were drafts.
        for item_id in self.visits.without_job("drafting", "draft"):
            self.store.enqueue(item_id, "draft")
        self._queue_missing_embeddings()
        # A recording left waiting before recordings could be filed is asked whose visit it was.
        for item in self.store.items(["asked"]):
            old = (item.question or {}).get("answer_kind") == "retry"
            if old and Reason.recording in item.reasons:
                self.store.requeue(item.id, "refile")
        # An upload with no staging folder keeps its photos in memory only, so a stop leaves it
        # `reading` with nothing to run again: the owner is asked to upload it again. A staged
        # upload keeps its pages on disk and is requeued instead.
        active = self._active_ids()
        for item in self.store.items(["reading", "queued"]):
            # Only an upload made before this start: one accepted since is being read right now.
            if item.origin == "upload" and item.id not in active and item.created_at <= started:
                if self.has_staging(item.id):
                    self.store.requeue(item.id, "process")
                else:
                    self._upload_again(item)

    def has_staging(self, item_id: int) -> bool:
        """True when `item_id` has an existing staging folder on disk."""
        staged = self.store.staged_name(item_id)
        if staged is None:
            return False
        folder = self.staging.root / staged
        return not folder.is_symlink() and folder.is_dir()

    def staged_pdf(self, item_id: int) -> bytes | None:
        """Return staged PDF bytes for `item_id`, or None when not a staged PDF."""
        staged = self.store.staged_name(item_id)
        if staged is None:
            return None
        try:
            pages = self.staging.pages(staged)
        except FileNotFoundError:
            return None
        if len(pages) == 1 and pages[0][0] is FileKind.pdf:
            return pages[0][1]
        return None

    def remove_staging(self, item_id: int) -> None:
        """Delete `item_id`'s staging folder if present and clear its `uploads.staged` column."""
        staged = self.store.staged_name(item_id)
        if staged is None:
            return
        try:
            self.staging.remove(staged)
        except Exception as exc:
            log.warning("could not remove staging for item %s: %s", item_id, type(exc).__name__)
            return
        self.store.clear_staged(item_id)

    def _staged_pages(self, item_id: int) -> list[tuple[FileKind, bytes]] | None:
        staged = self.store.staged_name(item_id)
        if staged is None:
            return None
        try:
            return self.staging.pages(staged)
        except FileNotFoundError:
            self.store.clear_staged(item_id)
            return None

    def _queue_missing_embeddings(self) -> None:
        """Queue an embed job for every filed document that has no vectors yet: documents
        filed before search had vectors, and ones whose job was cut off."""
        vectors = self.vectors
        if vectors is None or vectors.embedder is None or vectors.stale():
            return
        for _doc_id, item_id in vectors.missing():
            if not self.store.has_open_job(item_id, "embed"):
                self.store.enqueue(item_id, "embed")

    def tick_nightly(self) -> None:
        """The backup and the pages, when the day's run is due (see `nightly`)."""
        try:
            nightly.tick(self.vault, self.store, self.clock(), self.activity)
        except Exception as exc:  # the loop stays alive; the type is all that is logged
            log.warning("the nightly run failed: %s", type(exc).__name__)

    def tick_push(self) -> None:
        """Send today's due-soon digest once a day, when due (see `push`)."""
        if self.push_sender is None:
            return
        try:
            push.tick(
                self.store,
                self.push_sender,
                self.clock(),
                ts_host=self.ts_host,
                hour=self.settings.push_hour,
                minute=self.settings.push_minute,
            )
        except Exception as exc:  # the loop stays alive; the type is all that is logged
            log.warning("the push digest failed: %s", type(exc).__name__)

    def tick_gcal(self) -> None:
        """Keep the Google calendar equal to the reminders, when it is connected (see `gcal`)."""
        if self.gcal is None:
            return
        try:
            self.gcal.tick()
        except Exception as exc:  # the loop stays alive; the type is all that is logged
            log.warning("the Google Calendar check failed: %s", type(exc).__name__)

    def run_forever(self, stop: threading.Event) -> None:
        try:
            self.start_up()
        except Exception as exc:  # keep the loop alive; the type is all that is logged
            log.warning("worker start-up failed: %s", type(exc).__name__)
        while not stop.is_set():
            if self.serve_watch is not None:
                self.serve_watch.tick(self.clock())
            try:
                self.drain(stop=stop)
            except Exception as exc:  # keep the loop alive; the type is all that is logged
                log.warning("the worker pass failed: %s", type(exc).__name__)
            self.tick_nightly()
            self.tick_push()
            self.tick_gcal()
            stop.wait(self.settings.poll_seconds)

    # -- progress ------------------------------------------------------------------------------

    def _active_ids(self) -> set[int]:
        with self.store.lock:
            rows = self.store.conn.execute(
                "select distinct item_id from jobs where state in ('queued', 'running')"
                f" and kind not in {QUIET_JOBS}"
            ).fetchall()
        return {r[0] for r in rows}

    def _refresh_batch(self) -> None:
        """A batch is the items queued since the queue was last empty."""
        active = self._active_ids()
        with self._batch_lock:
            if not active:
                self._batch_open = False
                return
            if not self._batch_open:
                self._batch = set()
                self._batch_started = self.clock()
                self._batch_open = True
            self._batch |= active

    def progress(self) -> Progress:
        self._refresh_batch()
        active = self._active_ids()
        with self._batch_lock:
            ids, started = set(self._batch), self._batch_started
        with self.store.lock:
            waiting = self.store.conn.execute(
                f"select count(*) from jobs where state = 'queued' and kind not in {QUIET_JOBS}"
            ).fetchone()[0]
        done = asked = 0
        for item_id in ids:
            state = self.store.item(item_id).state
            if item_id not in active and state in _FINISHED:
                done += 1
                asked += state == "asked"
        return Progress(waiting, self._current, self._step, len(ids), done, asked, started)

    # -- one job -------------------------------------------------------------------------------

    def _run(self, job_id: int, kind: str, attempts: int, item: Item) -> bool:
        """Run a job. True when it was put off to run again later."""
        self.store.update_item(item.id, state="reading")
        self._current = item.original_name
        deferred = False
        try:
            if kind == "refile":
                self._refile(item)
            else:
                self._process(item)
        except ModelUnavailable:
            deferred = self._defer(job_id, attempts, item, READER_DOWN)
        except TargetGone:
            deferred = self._defer(job_id, attempts, item, FOLDER_GONE)
        except VaultGone:
            if item.rel_path is not None and self._vault_present():
                self._gone(self.store.item(item.id))
            else:  # Drive is away (or the upload is staged locally): wait for it
                deferred = self._defer(job_id, attempts, item, VAULT_AWAY)
        except CopyMismatch:
            self._copy_mismatch(kind, item)
        except PersonGone:  # removed while the paper was read: decide again, and ask
            self.store.requeue(item.id, "refile")
        except Exception as exc:
            self._failed(item, exc)
        else:
            self._forget_copy_mismatches(item.id)
        finally:
            if not deferred:
                self.pending_passwords.pop(item.id, None)
        return deferred

    def _embed(self, job_id: int, attempts: int, item: Item) -> bool:
        """Embed the item's filed document. True when it was put off because Ollama is not
        there; the document stays filed and keyword search works meanwhile."""
        if self.vectors is None or item.document_id is None:
            return False
        self._current = item.original_name
        self._step = "Indexing for search"
        try:
            self.vectors.add(item.document_id)
        except ModelUnavailable:
            wait = min(FIRST_WAIT_SECONDS * 2 ** min(attempts, 10), LONGEST_WAIT_SECONDS)
            self.store.defer(job_id, self.clock() + timedelta(seconds=wait))
            return True
        except Exception as exc:  # search by meaning is extra; the filing is not at risk
            log.warning("embedding failed for item %s: %s", item.id, type(exc).__name__)
        return False

    def _defer(self, job_id: int, attempts: int, item: Item, detail: str) -> bool:
        wait = min(FIRST_WAIT_SECONDS * 2 ** min(attempts, 10), LONGEST_WAIT_SECONDS)
        self.store.update_item(item.id, state="queued")
        self.store.defer(job_id, self.clock() + timedelta(seconds=wait))
        if attempts == 0:
            self.activity.record(item.id, Step.waiting, "waiting", detail, file=item.rel_path)
        return True

    def _vault_present(self) -> bool:
        """True when the vault folder is there and holds the app's own `_system` folder (made at
        start-up). Inbox missing alone does not mean the vault is away."""
        try:
            return self.vault.root.is_dir() and self.vault.exists(SYSTEM)
        except VaultGone:
            return False

    def _forget_copy_mismatches(self, item_id: int) -> None:
        """A job that ran through starts the count again for the next time."""
        current = self.store.item(item_id)
        if current.overrides.get("copy_mismatches"):
            rest = {k: v for k, v in current.overrides.items() if k != "copy_mismatches"}
            self.store.update_item(item_id, overrides=rest)

    def _gone(self, item: Item) -> None:
        current = self.store.item(item.id)
        if current.state in BUSY:  # being filed or moved: `recover` finishes it
            log.warning("item %s is busy (%s), so it is not ended as gone", item.id, current.state)
            return
        self.pending_passwords.pop(item.id, None)
        self.store.update_item(item.id, state="gone")
        self.activity.record(
            item.id,
            Step.gone,
            "gone",
            "The file left the vault before it could be filed, so nothing was filed",
            file=item.rel_path,
        )

    def _copy_mismatch(self, kind: str, item: Item) -> None:
        """The first mismatch tries again; the second asks (ruling 17)."""
        current = self.store.item(item.id)
        if current.state in BUSY:
            return
        count = int(current.overrides.get("copy_mismatches", 0)) + 1
        if count == 1:
            with self.store.transaction():
                self.store.update_item(
                    item.id, overrides={**current.overrides, "copy_mismatches": count}
                )
                self.store.requeue(item.id, "refile" if kind == "refile" else "process")
            self.activity.record(
                item.id,
                Step.retried,
                "copy_mismatch",
                "The copy did not match the file, trying once more",
                file=current.rel_path,
            )
            return
        self.store.update_item(item.id, overrides={**current.overrides, "copy_mismatches": 0})
        self._ask(self.store.item(item.id), [Reason.copy_mismatch], None, {})

    def _failed(self, item: Item, exc: Exception) -> None:
        """Any other failure: the file goes to Needs a look, and the log names only the type."""
        current = self.store.item(item.id)
        if current.state in BUSY:  # being filed or filed already: never route it
            log.warning("a job found item %s busy: %s", item.id, type(exc).__name__)
            return
        log.warning("reading item %s failed: %s", item.id, type(exc).__name__)
        self.activity.record(
            item.id,
            Step.error,
            "read_failed",
            f"Could not read this file: {type(exc).__name__}",
            file=current.rel_path,
        )
        try:
            context = {"what": "recording"} if current.kind == FileKind.audio.value else {}
            self._ask(current, [Reason.read_failed], None, context)
        except VaultGone:
            self._gone(current)

    def _give_up(self, item_id: int, exc: Exception) -> None:
        """Even the failure path failed: keep the file where it is and hold the item."""
        log.warning("job for item %s ended badly: %s", item_id, type(exc).__name__)
        try:
            self.pending_passwords.pop(item_id, None)
            if self.store.item(item_id).state not in BUSY:
                self.store.update_item(item_id, state="held")
                self.activity.record(
                    item_id, Step.error, "held", f"Held after an error: {type(exc).__name__}"
                )
        except Exception as inner:
            log.warning("could not hold item %s: %s", item_id, type(inner).__name__)

    # -- process and refile --------------------------------------------------------------------

    def _process(self, item: Item) -> None:
        rel = item.rel_path
        ov = overrides_of(item)
        self._step = "checking"
        if rel is None:
            pages = self._staged_pages(item.id)
            if pages is None:  # an upload stopped with only in-memory photos
                self._upload_again(item)
                return
            result = check_staged(
                pages,
                item.sha256,
                item.original_name,
                self.store,
                self._seen,
                item_id=item.id,
                skip_duplicate=ov.keep_copy,
                seen_ids=self._seen_ids,
            )
            self.activity.record(
                item.id, Step.checked, result.outcome, f"Checked: {result.outcome}"
            )
            item = self.store.item(item.id)
            outcome = result.outcome
            if outcome == "locked" and item.id in self.pending_passwords:
                outcome = "ok"
            reason = _CHECK_REASONS.get(outcome)
            if reason is not None:
                self._ask_check(item, reason, result)
                return
            if pages[0][0] is FileKind.audio:
                self._file_recording(item, ov, pages[0][1])
                return
            source = (
                DocumentSource(FileKind.pdf, data=pages[0][1])
                if len(pages) == 1 and pages[0][0] is FileKind.pdf
                else DocumentSource(pages[0][0], images=[data for _, data in pages])
            )
            self._read_and_file(item, source, result.sha256, ov, rel=None, staged_pages=pages)
            return

        result = check_file(
            self.vault, rel, self.store, self._seen, item_id=item.id, skip_duplicate=ov.keep_copy
        )
        self.activity.record(
            item.id, Step.checked, result.outcome, f"Checked: {result.outcome}", file=rel
        )
        self.store.update_item(
            item.id, sha256=result.sha256, kind=result.kind.value if result.kind else None
        )
        item = self.store.item(item.id)
        outcome = result.outcome
        if outcome == "locked" and item.id in self.pending_passwords:
            outcome = "ok"  # the owner gave the password; the reader opens it with that
        reason = _CHECK_REASONS.get(outcome)
        if reason is not None:
            self._ask_check(item, reason, result)
            return
        assert result.kind is not None
        if result.kind is FileKind.audio:
            self._file_recording(item, ov, None)
            return
        source = DocumentSource(result.kind, data=self.vault.read_bytes(rel))
        self._read_and_file(item, source, result.sha256, ov, rel=rel, staged_pages=None)

    def _file_recording(self, item: Item, ov: Overrides, data: bytes | None) -> None:
        """A recording is filed under the person whose visit it was, or asks who that is. Nothing
        reads it: all that is taken from the file is the day it was recorded. `data` is an upload's
        bytes; None for a file in the vault, which is not loaded."""
        household = self.filer.household
        if all(p.id != ov.owner for p in household.people):
            self._ask(item, [Reason.recording], None, {})
            return
        assert ov.owner is not None
        today = local_today(self.clock)
        if data is None:
            assert item.rel_path is not None
            with self.vault.open_file(item.rel_path) as file:
                recorded = recorded_day(file, today)
        else:
            recorded = recorded_day(BytesIO(data), today)
        day = recorded or local_today(item.created_at)
        reading = Reading(
            pages=[],
            english_letters=0,
            doc_type=DocType.visit_recording,
            fields={"patient": household.by_id(ov.owner).name, "date": day.isoformat()},
        )
        decision = decide(reading, household, day, [], Overrides(owner=ov.owner))
        # The day of the visit is the recording's own date, wherever it was learnt: lists and
        # search show and find a paper by the date it carries itself.
        decision = dataclasses.replace(decision, date_source="document")
        self._step = "filing"
        if data is None:
            self.filer.file(item, reading, decision)
            return
        ext = recording_extension(item.original_name, data)
        assert ext is not None
        self.filer.file_new(item, data, ext, reading, decision, None)
        # Not while the filed copy is still to be checked: the staged one is the only other copy.
        if self.store.item(item.id).state == "filed":
            self.remove_staging(item.id)

    def _read_and_file(
        self,
        item: Item,
        source: DocumentSource,
        sha256: str,
        ov: Overrides,
        *,
        rel: str | None,
        staged_pages: list[tuple[FileKind, bytes]] | None,
    ) -> None:
        self._step = "reading"
        held = None if "reread" in item.overrides else self.cards.held_reading(item.id, item.sha256)
        try:
            reading = held or read_document(
                source,
                sha256,
                self.engines,
                mode=self.settings.mode,
                password=self.pending_passwords.get(item.id),
                forced_type=ov.doc_type,
            )
        except LockedPdfError:
            self._ask(item, [Reason.locked], None, {})
            return
        except DamagedFileError:
            self._ask(item, [Reason.damaged], None, {"why": _WHY[Reason.damaged]})
            return
        label = LABEL[reading.doc_type] if reading.doc_type else "an unknown type"
        self.activity.record(
            item.id,
            Step.read,
            reading.doc_type.value if reading.doc_type else "no_type",
            f"Read as {label}",
            file=rel,
        )
        if "reread" in item.overrides:
            rest = {k: v for k, v in item.overrides.items() if k != "reread"}
            self.store.update_item(item.id, overrides=rest)
            item = self.store.item(item.id)
        if (ov.doc_type or reading.doc_type) is DocType.card_front:
            self._step = "filing"
            try:
                outcome_of_card = self.cards.handle(item, reading, source, item.origin)
            except (ModelUnavailable, TargetGone, VaultGone, CopyMismatch, PersonGone):
                raise
            except Exception as exc:  # a card is never moved: it is asked about where it is
                self._card_failed(item, reading, exc)
                return
            if outcome_of_card == "waiting":
                self.store.update_item(item.id, state="waiting_secrets")
                self.activity.record(item.id, Step.waiting, "waiting", SECRETS_CLOSED, file=rel)
            elif outcome_of_card == "filed" and staged_pages is not None:
                self.remove_staging(item.id)
            return
        self._decide_and_file(item, reading, ov, staged_pages=staged_pages)

    def _upload_again(self, item: Item) -> None:
        question = upload_again_question()
        self.store.update_item(
            item.id,
            state="asked",
            reasons=[question.reason],
            question=dataclasses.asdict(question),
        )
        self.activity.record(item.id, Step.needs_a_look, "needs_a_look", question.text)

    def _card_failed(self, item: Item, reading: Reading, exc: Exception) -> None:
        """The card handler failed in a way nothing expects. The item is asked about in place:
        the photo is not moved to Needs a look, because it is not masked."""
        log.warning("filing a card for item %s failed: %s", item.id, type(exc).__name__)
        self.activity.record(
            item.id,
            Step.error,
            "read_failed",
            f"Could not file this card: {type(exc).__name__}",
            file=item.rel_path,
        )
        question = question_for([Reason.read_failed], reading, self.filer.household, {})
        self.store.update_item(
            item.id,
            state="asked",
            reasons=[Reason.read_failed],
            question=dataclasses.asdict(question),
            reading=stored_reading(reading, card_item=True),
        )
        self.activity.record(
            item.id, Step.needs_a_look, "needs_a_look", question.text, file=item.rel_path
        )

    def _refile(self, item: Item) -> None:
        """After an answer: decide again from the stored reading. A new type, a retry, a card
        (its number is never stored) or no stored reading means reading the file again first."""
        ov = overrides_of(item)
        reading = Reading.model_validate(item.reading) if item.reading else None
        stored_type = reading.doc_type if reading else None
        again = (
            reading is None
            or item.kind == FileKind.audio.value  # there is nothing to decide from a reading
            or bool(item.overrides.get("reread"))
            or (ov.doc_type is not None and ov.doc_type != stored_type)
            or (ov.doc_type or stored_type) is DocType.card_front
        )
        if again or reading is None:
            self._process(item)
            return
        self._decide_and_file(item, reading, ov)

    def _decide_and_file(
        self,
        item: Item,
        reading: Reading,
        ov: Overrides,
        *,
        staged_pages: list[tuple[FileKind, bytes]] | None = None,
    ) -> None:
        item = self.store.item(item.id)
        if is_card_photo(self.store, item.sha256):  # raw card bytes are never filed or moved
            self._ask(item, [Reason.card_unreadable], reading, {})
            return
        doc_type = ov.doc_type or reading.doc_type
        filed = self.store.documents_of_type(doc_type) if doc_type else []
        decision = decide(reading, self.filer.household, self.clock().date(), filed, ov)
        if decision.outcome == "file":
            self._step = "filing"
            if item.rel_path is not None:
                self.filer.file(item, reading, decision)
                return
            pages = staged_pages if staged_pages is not None else self._staged_pages(item.id)
            if pages is None:
                self._upload_again(item)
                return
            data = (
                pages[0][1]
                if len(pages) == 1 and pages[0][0] is FileKind.pdf
                else join_photos(pages)
            )
            self.filer.file_new(item, data, EXTENSION[FileKind.pdf], reading, decision, None)
            # Not while the filed copy is still to be checked: these pages are the only other copy.
            if self.store.item(item.id).state == "filed":
                self.remove_staging(item.id)
            return
        context: dict[str, str] = {}
        if decision.printed_names:
            context["printed"] = next(iter(decision.printed_names.values()))
        if decision.possible_copy_of:
            other = self.store.document(decision.possible_copy_of)
            if other is not None:
                context.update(copy_context(other))
                # Kept so a discard can check that this document is still there.
                self.store.update_item(item.id, overrides={**item.overrides, "copy_of": other.id})
        self._ask(item, decision.reasons, reading, context, effective_reading(reading, ov))

    # -- asking --------------------------------------------------------------------------------

    def _ask_check(self, item: Item, reason: Reason, result: CheckResult) -> None:
        context: dict[str, str] = {}
        if result.duplicate_of:
            context["path"] = result.duplicate_of
        if reason in _WHY:
            context["why"] = _WHY[reason]
        if reason is Reason.damaged and names_a_recording(item.original_name):
            context["why"] = "it is damaged, or of a kind Arca cannot open"
        self._ask(item, [reason], None, context)

    def _ask(
        self,
        item: Item,
        reasons: list[Reason],
        stored: Reading | None,
        context: dict[str, str],
        shown: Reading | None = None,
    ) -> None:
        with self.filer.lock:  # nobody is added or removed between the question and its saving
            question = question_for(reasons, shown or stored, self.filer.household, context)
            if item.rel_path is not None and self._seen.get(item.sha256) == item.rel_path:
                del self._seen[item.sha256]  # the file is leaving this path; not "seen" there
            self.filer.to_needs_a_look(item, reasons, question, stored)
