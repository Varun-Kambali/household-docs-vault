"""The filer: copy a document into its folder, verify the copy, record it, then clear `Inbox`.

Nothing here overwrites a file, and two steps delete one. The `Inbox` copy is removed after the
filed copy has been verified by its SHA-256 and the database knows about it, and only while it
is still the file that was copied. `remove` deletes a filed paper that a person asked to remove,
and only while it is still the file that was filed.

Every move of a file follows one pattern, so a stop at any point is finished or rolled back by
`recover` from the database and the files alone:

1. One commit writes the intent: the item's state (`filing`, `undoing`, `removing` or
   `moving`), `target`
   (where the file is going) and `pending` (what is needed to finish: the SHA-256, for a filing
   the decision, secret reference, extra fields and the new document's id and time, and for a
   filed paper that moves its whole new record).
2. The file is copied or moved. Nothing is ever replaced.
3. One transaction records the outcome (the document row, or its removal) with the item's final
   state and the activity row.
4. The `Inbox` copy of a filing is removed last, only if it still has the copied content.

An ordinary exception before step 3 of a filing rolls the copy back and is raised to the worker.
After step 3 the document is filed: a failure to clear `Inbox` is logged, not raised, and
`recover` clears it later. A stop of the process (not an exception) keeps the intent for `recover`.
"""

from __future__ import annotations

import contextlib
import dataclasses
import hashlib
import logging
import re
import threading
import uuid
from collections.abc import Callable, Mapping
from datetime import datetime
from pathlib import PurePosixPath
from typing import Any, Literal

from pydantic import JsonValue

from household_vault import typed
from household_vault.access.who import ASKING, Who
from household_vault.activity import Activity, Step
from household_vault.db import DocumentRow, Item, ItemState, Store
from household_vault.doctypes import DocType
from household_vault.filing import records
from household_vault.filing.cardness import is_card_photo, mark_card, shares_card_photo
from household_vault.filing.decide import Decision
from household_vault.filing.names import (
    clean_component,
    filed_name,
    folder_for,
    folder_key,
    person_folder,
)
from household_vault.filing.questions import Question
from household_vault.filing.records import (
    LONG_RUN_TYPES,
    DocumentRecord,
    build_record,
    check_extra_fields,
    decision_from_json,
    decision_to_json,
    record_path,
    record_rows,
    stored_reading,
)
from household_vault.intake.sniff import EXTENSION, FileKind, recording_extension
from household_vault.people import Household
from household_vault.reading.pipeline import Reading
from household_vault.reasons import Reason
from household_vault.reminders.calendar import custom_title
from household_vault.search.index import KeywordIndex
from household_vault.vaultroot import (
    INBOX,
    NEEDS_A_LOOK,
    VaultGone,
    VaultPathError,
    VaultRoot,
)

log = logging.getLogger(__name__)

# A file in one of these states is being worked on or is done: the filer will not start on it.
BUSY: frozenset[ItemState] = frozenset(
    {"filing", "filed_pending_clear", "undoing", "removing", "moving", "filed"}
)
_FILING_KEYS = frozenset(
    {"doc_id", "created_at", "sha256", "decision", "secret_ref", "extra_fields"}
)


class UndoError(Exception):
    """Undo was refused. The message is shown to the owner as it is."""


CHANGED_IN_DRIVE = (
    "The file was changed in Drive after it was filed, so nothing was removed."
    " Delete it in Drive first, then remove it here."
)


class RemoveError(Exception):
    """A filed paper was not removed. The message is shown to the owner as it is."""


class RelocateError(Exception):
    """Moving a filed paper was refused. The message is shown to the owner as it is."""


class CardPhotoError(ValueError):
    """The file is a card photo: only its masked copy may be filed."""


class PersonGone(ValueError):
    """The paper's person was removed from the household after the decision was made. Nothing was
    changed; the paper is to be decided again."""


class TargetGone(Exception):
    """The folder a copy was going into vanished (Drive, or the owner). The source is fine and
    nothing was changed; the job can be tried again."""


CHANGED_SINCE = "This paper was moved or changed just now. Nothing was changed. Look at it again."
PERSON_GONE = "That person is not in the household any more. Nothing was changed."
FINISHED_LATER = (
    "The paper could not be moved just now. It is finished by itself once the folder can be"
    " written again."
)
LOST_IN_A_STOP = (
    "This paper was being moved when the app stopped, and its file is not there any more."
    " Look for it in Drive's trash."
)


def _place(doc: DocumentRow) -> tuple[DocType, str, str, str]:
    """What a decision to move a paper was based on."""
    return doc.doc_type, doc.owner, doc.rel_path, doc.sha256


def _suffix_of(path: str) -> str:
    return PurePosixPath(path).suffix


class Filer:
    def __init__(
        self,
        vault: VaultRoot,
        store: Store,
        activity: Activity,
        household: Household,
        clock: Callable[[], datetime],
    ) -> None:
        self.vault = vault
        self.store = store
        self.activity = activity
        self.household = household
        self.clock = clock
        # Held around every move of a file, here and by callers that remove an Inbox photo.
        # Re-entrant: a change of the household and a question to ask each hold it over more than
        # one step here.
        self.lock = threading.RLock()
        # Something half done could not be finished: `recover` is to be called again.
        self.unfinished = False
        self._recovery_failed: set[int] = set()

    # -- filing --------------------------------------------------------------------------------

    def file(
        self,
        item: Item,
        reading: Reading,
        decision: Decision,
        secret_ref: str | None = None,
        extra_fields: Mapping[str, JsonValue] | None = None,
    ) -> DocumentRecord:
        """File the item's own file. `CopyMismatch`, `VaultGone` (the source is gone),
        `TargetGone` and any other exception leave the item and the vault as they were; a stop
        of the process is finished by `recover`."""
        if item.rel_path is None:
            raise ValueError("this item has no file in the vault; use file_new for made bytes")
        with self.lock:
            return self._file(
                item, self._extension(item), reading, decision, secret_ref, extra_fields, None
            )

    def file_new(
        self,
        item: Item,
        data: bytes,
        ext: str,
        reading: Reading,
        decision: Decision,
        secret_ref: str | None,
        extra_fields: Mapping[str, JsonValue] | None = None,
    ) -> DocumentRecord:
        """File bytes the app made (the masked card copy). The item's own file is never touched:
        for an Inbox card the caller removes the photo afterwards (under `lock`)."""
        if is_card_photo(self.store, hashlib.sha256(data).hexdigest()):
            raise CardPhotoError("only the masked copy of a card may be filed as made bytes")
        with self.lock:
            return self._file(item, ext, reading, decision, secret_ref, extra_fields, data)

    def _file(
        self,
        item: Item,
        ext: str,
        reading: Reading,
        decision: Decision,
        secret_ref: str | None,
        extra_fields: Mapping[str, JsonValue] | None,
        data: bytes | None,
    ) -> DocumentRecord:
        item = self._idle(item)
        if data is None and is_card_photo(self.store, item.sha256):
            raise CardPhotoError("the raw bytes of a card photo are never filed")
        if decision.outcome != "file" or decision.folder is None or decision.owner is None:
            raise ValueError("a decision that asks a question cannot be filed")
        effective = self._effective_type(item, reading)
        if effective is None:
            raise ValueError("a document without a type cannot be filed")
        decision = self._as_of_now(decision, effective)
        assert decision.folder is not None
        extra = dict(extra_fields or {})
        check_extra_fields(effective, extra)
        name = filed_name(decision.doc_date, decision.description, ext)
        try:
            self.vault.mkdirs(decision.folder)
            target = f"{decision.folder}/{self.vault.free_name(decision.folder, name)}"
        except VaultGone as exc:
            raise TargetGone("the folder for this document cannot be made") from exc
        sha = item.sha256 if data is None else hashlib.sha256(data).hexdigest()
        pending: dict[str, Any] = {
            "doc_id": uuid.uuid4().hex,
            "created_at": self.clock().isoformat(),
            "sha256": sha,
            "decision": decision_to_json(decision),
            "secret_ref": secret_ref,
            "extra_fields": extra,
            "new": data is not None,
        }
        stored = stored_reading(reading, card_item=effective in LONG_RUN_TYPES)
        before = item.state
        self.store.update_item(
            item.id, state="filing", target=target, pending=pending, reading=stored
        )
        try:
            if data is None:
                assert item.rel_path is not None
                self.vault.copy_verified(item.rel_path, target, sha)
            else:
                self._write_bytes(target, data)
        except FileExistsError:
            # Something else took the name first, even identical bytes: never ours to adopt.
            self._abandon(item.id, before, target)
            raise
        except VaultGone as exc:
            self._abandon(item.id, before, target)
            if data is None and item.rel_path is not None and not self.vault.exists(item.rel_path):
                raise  # the file itself is gone
            raise TargetGone("the folder for this document is gone") from exc
        except Exception:
            self._abandon(item.id, before, target)
            raise
        try:
            record = self._commit(item.id)
        except Exception:
            self._roll_back(item.id, before, target, sha, pending["doc_id"])
            raise
        self._clear_quietly(item.id)
        return record

    def _write_bytes(self, target: str, data: bytes) -> None:
        folder, _, name = target.rpartition("/")
        partial = f"{folder}/.{name}.partial"
        self.vault.write_atomic(partial, data)
        self.vault.move(partial, target)

    def _abandon(self, item_id: int, before: ItemState, target: str) -> None:
        """The copy did not happen: drop the partial and the intent. The target is not touched."""
        self._remove_partials(target)
        self.store.update_item(item_id, state=before, target=None, pending=None)

    def _roll_back(
        self, item_id: int, before: ItemState, target: str, sha: str, doc_id: str
    ) -> None:
        """The copy is in place but the filing cannot be recorded: remove what this filing made
        and restore the item. If a file cannot be removed the intent stays, so `recover`
        finishes the filing rather than losing track of the copy."""
        try:
            if self._ours(target, sha):
                self.vault.unlink(target)
            with contextlib.suppress(VaultPathError):
                self.vault.unlink(record_path(doc_id))
        except Exception as exc:
            log.warning("could not roll back filing of item %s: %s", item_id, type(exc).__name__)
            self.unfinished = True
            return
        self.store.update_item(item_id, state=before, target=None, pending=None)

    def _commit(self, item_id: int) -> DocumentRecord:
        """Step 3 from the item row alone, so a restart runs the same code: the record file,
        then one transaction with the document and the state `filed_pending_clear`."""
        item = self.store.item(item_id)
        pending, target = item.pending, item.target
        if pending is None or target is None:
            raise ValueError(f"item {item_id} has no filing under way")
        record = build_record(
            item,
            item.reading or {},
            decision_from_json(pending["decision"]),
            target,
            pending["secret_ref"],
            datetime.fromisoformat(pending["created_at"]),
            pending["extra_fields"],
            doc_id=pending["doc_id"],
            sha256=pending["sha256"],
        )
        records.write_record(self.vault, record)
        row, people, pages = record_rows(record)
        with self.store.transaction():
            if self.store.document(record.id) is None:
                self.store.add_document(row, people, pages)
                typed.restore(self.store, record.id, {item.sha256, record.sha256})
                KeywordIndex(self.store).add(record.id)
                self.store.enqueue(item_id, "embed")
                self.store.enqueue_summary(item_id)
            self.store.update_item(item_id, state="filed_pending_clear", document_id=record.id)
        return record

    def _clear_quietly(self, item_id: int) -> None:
        """Step 4 after the document is filed: a failure here is not a failed filing."""
        try:
            self._finish_clear(self.store.item(item_id))
        except Exception as exc:
            log.warning(
                "could not clear the Inbox copy of item %s: %s", item_id, type(exc).__name__
            )
            with contextlib.suppress(Exception):
                self.activity.record(
                    item_id,
                    Step.error,
                    "clear_failed",
                    f"The Inbox copy could not be removed yet: {type(exc).__name__}",
                )

    def _finish_clear(self, item: Item) -> bool:
        """Remove the `Inbox` copy and mark the item filed, when the filed copy verifies and the
        `Inbox` file is still the one that was copied. True when the item is now `filed`."""
        doc = self.store.document(item.document_id) if item.document_id else None
        if doc is None or not self._ours(doc.rel_path, doc.sha256):
            return False  # keep the Inbox copy: the filed one is not there as recorded
        made = bool((item.pending or {}).get("new"))
        if not made and item.rel_path is not None and self._ours(item.rel_path, item.sha256):
            with contextlib.suppress(VaultGone):
                self.vault.unlink(item.rel_path)
        with self.store.transaction():
            self.store.update_item(item.id, state="filed", target=None, pending=None)
            self.activity.record(
                item.id, Step.filed, "filed", f"Filed as {doc.description}", file=doc.rel_path
            )
        self.activity.backfill_csv()
        return True

    def clear_card_photo(self, item_id: int) -> bool:
        """Remove the `Inbox` photo of a filed card, under the filer's lock, only while it is
        still the file that was photographed. True when it was removed."""
        with self.lock:
            item = self.store.item(item_id)
            if item.state != "filed" or item.document_id is None:
                return False
            with contextlib.suppress(VaultGone):
                return self._clear_card_photo(item)
            self.store.update_item(item.id, rel_path=None)  # it vanished by itself
            return False

    # -- Needs a look, Undo --------------------------------------------------------------------

    def to_needs_a_look(
        self, item: Item, reasons: list[Reason], question: Question, reading: Reading | None
    ) -> Item:
        with self.lock:
            item = self._idle(item)
            if item.rel_path is None and self.store.staged_name(item.id) is None:
                raise ValueError("this item has no file in the vault to move")
            stored = None
            if reading is not None:
                effective = self._effective_type(item, reading)
                stored = stored_reading(reading, card_item=effective in LONG_RUN_TYPES)
            columns: dict[str, Any] = {
                "reasons": reasons,
                "question": dataclasses.asdict(question),
                "reading": stored,
            }
            card = is_card_photo(self.store, item.sha256)
            if card:  # a card photo is asked about where it is, never moved
                mark_card(self.store, item)
            if (
                card or item.rel_path is None or item.rel_path.startswith(f"{NEEDS_A_LOOK}/")
            ):  # the file stays
                with self.store.transaction():
                    self.store.update_item(item.id, state="asked", **columns)
                    self.activity.record(
                        item.id,
                        Step.needs_a_look,
                        "needs_a_look",
                        question.text,
                        file=item.rel_path,
                    )
                self.activity.backfill_csv()
                return self.store.item(item.id)
            name = self.vault.free_name(NEEDS_A_LOOK, PurePosixPath(item.rel_path).name)
            self._move(item, item.rel_path, f"{NEEDS_A_LOOK}/{name}", "moving", "asked", columns)
            return self.store.item(item.id)

    def undo(self, doc_id: str) -> Item:
        """Move a filed document back to `Inbox` and hold it. Refused, with nothing changed, when
        the filed copy is not at its recorded path with its recorded content any more."""
        with self.lock:
            doc = self.store.document(doc_id)
            if doc is None:
                raise UndoError(f"There is no filed document {doc_id}. Nothing was changed.")
            if doc.secret_ref is not None:
                raise UndoError("Undo for cards needs the secrets store. Nothing was changed.")
            if not self._ours(doc.rel_path, doc.sha256):
                raise UndoError(
                    f"The filed copy is no longer at {doc.rel_path}. Nothing was changed."
                )
            item = self.store.item(doc.item_id)
            if item.state != "filed":
                raise UndoError("This document is still being filed. Nothing was changed.")
            dest = self._inbox_path(item, _suffix_of(doc.rel_path))
            self._move(
                item,
                doc.rel_path,
                dest,
                "undoing",
                "held",
                {},
                {"doc_id": doc_id, "sha256": doc.sha256},
            )
            return self.store.item(item.id)

    def undo_card(self, doc_id: str, original: bytes, ext: str) -> Item:
        """Undo a filed card: write the original photo (from its attachment in the secrets
        store) to `Inbox` as a held file, and remove the masked copy and the record. The
        store entry stays and `secret_ref` stays in the item's overrides, so a refile reuses
        it. Refused, with nothing changed, when the masked copy is not as it was filed."""
        with self.lock:
            doc = self.store.document(doc_id)
            if doc is None or doc.secret_ref is None:
                raise UndoError(f"There is no filed card {doc_id}. Nothing was changed.")
            if not self._ours(doc.rel_path, doc.sha256):
                raise UndoError(
                    f"The filed copy is no longer at {doc.rel_path}. Nothing was changed."
                )
            item = self.store.item(doc.item_id)
            if item.origin == "upload":  # there is no Inbox photo, and none may be written
                raise UndoError("This card came from an upload. Nothing was changed.")
            if item.state != "filed":
                raise UndoError("This document is still being filed. Nothing was changed.")
            dest = self._inbox_path(item, f".{ext}")
            original_sha = hashlib.sha256(original).hexdigest()
            before = dataclasses.replace(item)
            pending = {
                "from": doc.rel_path,
                "sha256": doc.sha256,
                "final": "held",
                "doc_id": doc_id,
                "card": True,
                "item_sha256": original_sha,
            }
            self.store.update_item(
                item.id,
                state="undoing",
                target=dest,
                rel_path=dest,
                pending=pending,
                overrides={**item.overrides, "secret_ref": doc.secret_ref},
            )
            try:
                self._write_bytes(dest, original)
            except Exception:
                self._remove_partials(dest)
                if not self._ours(dest, original_sha):
                    self._restore(before)
                    raise
            self._finish_move(item.id)
            return self.store.item(item.id)

    def remove(self, doc_id: str) -> Item:
        """Remove a filed paper: its file, which Drive keeps in its trash, its record, and all
        that Arca knew about it. A file that was edited in Drive since is never deleted; one that
        is already gone only has its entry cleared."""
        with self.lock:
            doc = self.store.document(doc_id)
            if doc is None:
                raise RemoveError("This paper is not in Arca any more.")
            item = self.store.item(doc.item_id)
            if item.state != "filed":
                raise RemoveError(
                    "This paper is being worked on. Nothing was changed. Try again in a moment."
                )
            if not self.vault.root.is_dir():  # or every file would look as if it were gone
                raise OSError("the vault folder is away")
            if self.vault.exists(doc.rel_path) and not self._ours(doc.rel_path, doc.sha256):
                raise RemoveError(CHANGED_IN_DRIVE)
            who = ASKING.get()
            pending = {
                "doc_id": doc_id,
                "from": doc.rel_path,
                "sha256": doc.sha256,
                "by": None if who is None else [who.device, who.name],
                "before": item.pending,
            }
            self.store.update_item(item.id, state="removing", pending=pending)
            try:
                self._finish_remove(self.store.item(item.id))
            except Exception as exc:
                try:
                    there = self._ours(doc.rel_path, doc.sha256)
                except OSError:  # Drive does not answer, so nobody can say
                    there = False
                if there:  # not deleted: it is filed as it was
                    self.store.update_item(item.id, state="filed", pending=item.pending)
                    raise
                self.unfinished = True
                raise RemoveError(
                    "Drive stopped answering in the middle. Arca finishes removing this paper by"
                    " itself."
                ) from exc
            if self.store.item(item.id).state == "filed":  # edited since the look above
                raise RemoveError(CHANGED_IN_DRIVE)
            return self.store.item(item.id)

    def _finish_remove(self, item: Item, *, after_a_stop: bool = False) -> bool:
        """The rest of a removal, from the item row alone, so a restart runs the same code. After
        a stop, a file that is not there may have been deleted by us or before, so nothing is said
        about it, and one that was edited in Drive meanwhile is kept, and its paper with it."""
        pending = item.pending or {}
        doc_id, src, sha = pending["doc_id"], pending["from"], pending["sha256"]
        doc = self.store.document(doc_id)
        there = self._ours(src, sha)
        if not there and doc is not None and self.vault.exists(src):
            self.store.update_item(item.id, state="filed", pending=pending.get("before"))
            self.activity.record(
                item.id,
                Step.error,
                "not_removed",
                f"{doc.description} was not removed: its file was changed in Drive.",
                file=src,
            )
            return True
        if there:
            self.vault.unlink(src)
        with contextlib.suppress(VaultGone):
            self.vault.unlink(record_path(doc_id))
        if doc is not None and doc.secret_ref is not None and item.rel_path is not None:
            # A card's photo that is still in Inbox would come back as a new paper.
            with contextlib.suppress(VaultGone):
                self._clear_card_photo(item)
        what = doc.description if doc is not None else item.original_name
        if there:
            where = " Its file is in Drive's trash."
        else:
            where = "" if after_a_stop else " Its file was no longer in Drive."
        with self.store.transaction():
            KeywordIndex(self.store).remove(doc_id)
            self.store.remove_document(doc_id)
            self.store.enqueue_summary(item.id)
            self.store.update_item(
                item.id,
                state="discarded",
                rel_path=None,
                target=None,
                pending=None,
                document_id=None,
            )
            for content in {item.sha256, sha}:
                typed.drop(self.store, content)
            self.activity.record(
                item.id, Step.discarded, "removed", f"Removed {what}.{where}", file=src
            )
        self.activity.backfill_csv()
        return True

    def _recover_remove(self, item: Item) -> bool:
        """Finish a removal that was stopped, in the name of the one who asked for it."""
        by = (item.pending or {}).get("by")
        asking = ASKING.set(None if by is None else Who(device=by[0], name=by[1]))
        try:
            return self._finish_remove(item, after_a_stop=True)
        finally:
            ASKING.reset(asking)

    def _restore(self, before: Item) -> None:
        self.store.update_item(
            before.id,
            state=before.state,
            rel_path=before.rel_path,
            target=before.target,
            pending=before.pending,
            overrides=before.overrides,
        )

    # -- moving a filed paper ------------------------------------------------------------------

    def relocate(
        self,
        seen: DocumentRow,
        decision: Decision,
        reading: Reading | None,
        *,
        answers: Mapping[str, JsonValue] | None = None,
        said: str | None = None,
    ) -> DocumentRow:
        """File a filed document again somewhere else, under the same id, so its notes and
        reminders stay with it. `seen` is the document the decision was made for: when it was
        moved or changed since, the move is refused. `reading` gives it a new type, fields and
        lines; None keeps the ones it has. `answers` join the item's own, so a later Undo and
        refiling end in the same place. `said` is the activity line; None leaves none.
        `RelocateError`, `TargetGone` and any other exception leave everything as it was, unless
        the message says otherwise; a stop is finished by `recover`."""
        with self.lock:
            doc = self.store.document(seen.id)
            if doc is None:
                raise RelocateError("This paper is not filed any more. Nothing was changed.")
            if _place(doc) != _place(seen):
                raise RelocateError(CHANGED_SINCE)
            if decision.outcome != "file" or decision.folder is None or decision.owner is None:
                raise ValueError("a decision that asks a question cannot be filed")
            kind = doc.doc_type if reading is None else reading.doc_type
            if kind is None:
                raise ValueError("a document without a type cannot be filed")
            try:
                decision = self._as_of_now(decision, kind)
            except PersonGone:
                raise RelocateError(PERSON_GONE) from None
            if reading is not None and DocType.card_front in (doc.doc_type, reading.doc_type):
                raise RelocateError(
                    "A card is kept apart from other papers, so its type cannot be changed."
                    " Nothing was changed."
                )
            item = self.store.item(doc.item_id)
            if item.state != "filed":
                raise RelocateError("This paper is still being filed. Nothing was changed.")
            if not self._ours(doc.rel_path, doc.sha256):
                raise RelocateError(
                    f"The filed copy is no longer at {doc.rel_path}. Nothing was changed."
                )
            before = self._record_of(doc)
            dest = self._place_for(doc.rel_path, decision)
            record = self._moved_record(item, doc, decision, reading, dest)
            pending = {
                "from": doc.rel_path,
                "sha256": doc.sha256,
                "final": "filed",
                "relocate": record.model_dump(mode="json"),
                "new_pages": reading is not None,
                "answers": dict(answers or {}),
                "said": said,
            }
            self.store.update_item(item.id, state="moving", target=dest, pending=pending)
            try:
                if dest != doc.rel_path:
                    self.vault.move(doc.rel_path, dest)
            except Exception as exc:
                if not self._ours(dest, doc.sha256):  # nothing was placed: put the item back
                    self.store.update_item(item.id, state="filed", target=None, pending=None)
                else:
                    self.unfinished = True
                if isinstance(exc, VaultGone):
                    raise TargetGone("the folder for this document is gone") from exc
                raise
            try:
                self._finish_move(item.id)
            except Exception as exc:
                self._put_back(item.id, doc, dest, before, exc)
                raise
            moved = self.store.document(doc.id)
            assert moved is not None
            return moved

    def reassign(self, seen: DocumentRow, decision: Decision) -> DocumentRow:
        """Whose a paper is, when its file cannot go along because it was edited or removed in
        Drive: the record and the database name the new person, and the file is left alone."""
        with self.lock:
            doc = self.store.document(seen.id)
            if doc is None or _place(doc) != _place(seen):
                raise RelocateError(CHANGED_SINCE)
            item = self.store.item(doc.item_id)
            if item.state != "filed":
                raise RelocateError("This paper is still being filed. Nothing was changed.")
            try:
                decision = self._as_of_now(decision, doc.doc_type)
            except PersonGone:
                raise RelocateError(PERSON_GONE) from None
            assert decision.owner is not None
            row = dataclasses.replace(doc, owner=decision.owner)
            linked = [p for p in decision.linked if p != decision.owner]
            record = self._record_of(doc)
            if record is not None:
                record = record.model_copy(
                    update={
                        "fields": self._fields_for(record, decision.owner),
                        "owner": decision.owner,
                        "linked_people": linked,
                    }
                )
                records.write_record(self.vault, record)
            if record is not None:
                row = dataclasses.replace(row, fields=record.fields)
            with self.store.transaction():
                self.store.drop_move(doc.id)
                people: list[tuple[str, Literal["owner", "linked"]]] = [(decision.owner, "owner")]
                people += [(p, "linked") for p in linked]
                self.store.replace_document(row, people, None)
                self.store.enqueue_summary(item.id)
                self.store.update_item(
                    item.id, overrides={**item.overrides, "owner": decision.owner}
                )
            return row

    def queue_out_of_place(self, owner: str | None = None) -> None:
        """Queue a move for the filed papers (of one person, or of everyone) that are outside
        their person's folder, as after a move that was given up. A paper that was edited or
        removed in Drive cannot be moved, so it stays without another word, and one that cannot
        be read now is left for the next start."""
        with self.lock:
            folders = {
                p: person_folder(p, self.household)
                for p in ("home", *(p.id for p in self.household.people))
            }
            in_use = {folder_key(f) for f in folders.values()}
            for person, folder in folders.items():
                if owner not in (None, person):
                    continue
                for doc in self.store.documents_of_owner(person):
                    top = doc.rel_path.partition("/")[0]
                    if (
                        folder_key(top) == folder_key(folder)
                        or self.store.move_of(doc.id) is not None
                        or (
                            doc.secret_ref is None
                            and shares_card_photo(self.store, self.store.item(doc.item_id))
                        )
                    ):
                        continue
                    try:
                        if not self._ours(doc.rel_path, doc.sha256):
                            continue
                    except OSError as exc:  # Drive did not answer for this one
                        log.warning(
                            "item %s was not looked at: %s", doc.item_id, type(exc).__name__
                        )
                        continue
                    self.store.queue_move(doc, None)
                    if folder_key(top) not in in_use:  # it goes once it is empty
                        self.store.add_old_folder(top, folder)

    def on_its_way_to(self, person_id: str) -> bool:
        """True when a filing or a move that was cut off is still to end with this person."""
        for item in self.store.items(["filing", "moving"]):
            pending = item.pending or {}
            for part in (pending.get("decision"), pending.get("relocate")):
                named = (part or {}).get
                if person_id in (named("owner"), *named("linked", ()), *named("linked_people", ())):
                    return True
        return False

    def _record_of(self, doc: DocumentRow) -> DocumentRecord | None:
        try:
            return records.read_record(self.vault, doc.id)
        except (VaultPathError, ValueError):
            return None

    def _put_back(
        self,
        item_id: int,
        doc: DocumentRow,
        dest: str,
        record: DocumentRecord | None,
        why: Exception,
    ) -> None:
        """The file is at its new place but the move cannot be recorded: undo it. When that
        fails too the intent stays, `recover` finishes the move, and the message says so."""
        try:
            if dest != doc.rel_path:
                self.vault.move(dest, doc.rel_path)
            if record is not None and self._record_of(doc) != record:
                records.write_record(self.vault, record)
            self.store.update_item(item_id, state="filed", target=None, pending=None)
        except Exception as exc:
            log.warning("could not put item %s back: %s", item_id, type(exc).__name__)
            self.unfinished = True
            raise RelocateError(FINISHED_LATER) from why

    def _place_for(self, current: str, decision: Decision) -> str:
        """Where a filed file belongs by a decision: where it is when the folder and the name
        (or its numbered form, "name (2).pdf") are the same already, else a free name."""
        assert decision.folder is not None
        here = PurePosixPath(current)
        name = filed_name(decision.doc_date, decision.description, here.suffix.lstrip("."))
        if str(here.parent) == decision.folder:
            stem = PurePosixPath(name).stem
            if here.name == name or re.fullmatch(re.escape(stem) + r" \(\d+\)", here.stem):
                return current
        try:
            self.vault.mkdirs(decision.folder)
            return f"{decision.folder}/{self.vault.free_name(decision.folder, name)}"
        except VaultGone as exc:
            raise TargetGone("the folder for this document cannot be made") from exc

    def _moved_record(
        self, item: Item, doc: DocumentRow, decision: Decision, reading: Reading | None, dest: str
    ) -> DocumentRecord:
        if reading is not None:
            # what was answered before belongs to the old type; the reading holds what counts now
            return build_record(
                dataclasses.replace(item, overrides={}),
                stored_reading(reading, card_item=reading.doc_type in LONG_RUN_TYPES),
                decision,
                dest,
                doc.secret_ref,
                doc.created_at,
                doc_id=doc.id,
                sha256=doc.sha256,
            )
        try:
            record = records.read_record(self.vault, doc.id)
        except (VaultPathError, ValueError) as exc:
            raise RelocateError(
                "The record of this paper could not be read. Nothing was changed."
            ) from exc
        assert decision.owner is not None and decision.area is not None
        return record.model_copy(
            update={
                "fields": self._fields_for(record, decision.owner),
                "owner": decision.owner,
                "linked_people": [p for p in decision.linked if p != decision.owner],
                "area": str(decision.area.value),
                "rel_path": dest,
                "doc_date": decision.doc_date,
                "date_source": decision.date_source,
                "description": decision.description,
            }
        )

    def _fields_for(self, record: DocumentRecord, owner: str) -> dict[str, JsonValue]:
        """A recording's patient is whoever it is filed under, not a name that was read from it."""
        if record.doc_type is not DocType.visit_recording or owner == "home":
            return record.fields
        return {**record.fields, "patient": self.household.by_id(owner).name}

    def _finish_relocate(self, item: Item, pending: dict[str, Any], dest: str) -> None:
        """The last step of moving a filed paper, from the item row alone: the record file, then
        one transaction with the row in place, the search index and the item back to `filed`."""
        record = DocumentRecord.model_validate({**pending["relocate"], "rel_path": dest})
        records.write_record(self.vault, record)
        row, people, pages = record_rows(record)
        with self.store.transaction():
            before = self.store.document(record.id)
            if before is not None and before.doc_type is not record.doc_type:
                self.store.add_type_correction(item.id, before.doc_type, record.doc_type)
                self.store.drop_retype(record.id)
            if before is not None:
                self.store.retitle_custom_reminders(
                    record.id, custom_title(before), custom_title(row)
                )
            asked = self.store.move_of(record.id)
            to = asked[0] if asked is not None else None
            if to in (None, record.owner) or before is None or before.owner != record.owner:
                self.store.drop_move(record.id)
            # else it is still to be given to someone, and nothing here chose another person
            KeywordIndex(self.store).remove(record.id)
            self.store.replace_document(row, people, pages if pending["new_pages"] else None)
            KeywordIndex(self.store).add(record.id)
            self.store.enqueue(item.id, "embed")
            self.store.enqueue_summary(item.id)
            self.store.update_item(
                item.id,
                state="filed",
                target=None,
                pending=None,
                overrides={**item.overrides, **pending["answers"]},
            )
            if pending["said"] is not None:
                self.activity.record(item.id, Step.filed, "moved", pending["said"], file=dest)
        self.activity.backfill_csv()

    def undo_needs_a_look(self, item_id: int) -> Item:
        with self.lock:
            item = self.store.item(item_id)
            if item.state != "asked" or item.rel_path is None:
                raise ValueError(f"item {item_id} is not waiting in {NEEDS_A_LOOK}")
            dest = self._inbox_path(item, _suffix_of(item.rel_path))
            self._move(item, item.rel_path, dest, "moving", "held", {})
            return self.store.item(item_id)

    def _move(
        self,
        item: Item,
        src: str,
        dest: str,
        state: ItemState,
        final: ItemState,
        columns: dict[str, Any],
        extra: dict[str, Any] | None = None,
    ) -> None:
        """Move a file with its intent saved first (see the module note). While the file is in
        flight the item claims whichever of the two paths is in `Inbox`, so the watcher does
        not take it for a new file."""
        pending = {"from": src, "sha256": item.sha256, "final": final, **(extra or {})}
        claim = dest if dest.startswith(f"{INBOX}/") else src
        self.store.update_item(
            item.id, state=state, target=dest, rel_path=claim, pending=pending, **columns
        )
        try:
            self.vault.move(src, dest)
        except Exception:
            if not self._ours(dest, pending["sha256"]):  # nothing was placed: put the item back
                self.store.update_item(
                    item.id,
                    state=item.state,
                    rel_path=item.rel_path,
                    target=item.target,
                    pending=item.pending,
                    reasons=item.reasons,
                    question=item.question,
                    reading=item.reading,
                )
            else:  # a file that was placed keeps its intent; `recover` finishes the move
                self.unfinished = True
            raise
        try:
            self._finish_move(item.id)
        except Exception:
            self.unfinished = True
            raise

    def _finish_move(self, item_id: int) -> None:
        """The last step of a move, from the item row alone: for an Undo the record file goes;
        then one transaction with the document row's removal, the final state and the activity."""
        item = self.store.item(item_id)
        pending, dest = item.pending, item.target
        if pending is None or dest is None:
            raise ValueError(f"item {item_id} has no move under way")
        if pending.get("relocate"):
            return self._finish_relocate(item, pending, dest)
        doc_id = pending.get("doc_id")
        if doc_id:
            with contextlib.suppress(VaultGone):
                self.vault.unlink(record_path(doc_id))
        if pending.get("card"):  # the masked copy goes; the original is back in Inbox
            with contextlib.suppress(VaultGone):
                self.vault.unlink(pending["from"])
        changes: dict[str, Any] = {
            "state": pending["final"],
            "rel_path": dest,
            "target": None,
            "pending": None,
        }
        if doc_id:
            changes.update(sha256=pending.get("item_sha256", pending["sha256"]), document_id=None)
        with self.store.transaction():
            if doc_id:
                KeywordIndex(self.store).remove(doc_id)
                typed.keep(self.store, doc_id, {item.sha256, pending["sha256"], changes["sha256"]})
                self.store.remove_document(doc_id)
                self.store.enqueue_summary(item_id)
            self.store.update_item(item_id, **changes)
            if doc_id or pending["final"] == "held":
                self.activity.record(
                    item_id, Step.undone, "undone", "Moved back to Inbox", file=dest
                )
            else:
                text = (item.question or {}).get("text", "")
                self.activity.record(item_id, Step.needs_a_look, "needs_a_look", text, file=dest)
        self.activity.backfill_csv()

    # -- recovery ------------------------------------------------------------------------------

    def recover(self) -> list[int]:
        """Finish or roll back what a stop left half done. Returns the ids it changed. Without
        the vault folder nothing can be known about the files, so everything is left for a later
        call; `unfinished` says that one is needed."""
        touched: list[int] = []
        with self.lock:
            if not self.vault.root.is_dir():
                self.unfinished = True
                return []
            self.unfinished = False
            for item in self.store.items(["filing"]):
                if self._guarded(item, self._recover_filing):
                    touched.append(item.id)
            for item in self.store.items(["filed_pending_clear"]):
                if self._guarded(item, self._finish_clear):
                    touched.append(item.id)
            for item in self.store.items(["undoing", "moving"]):
                if self._guarded(item, self._recover_move):
                    touched.append(item.id)
            for item in self.store.items(["removing"]):
                if self._guarded(item, self._recover_remove):
                    touched.append(item.id)
            for item in self._filed_card_items():
                if self._guarded(item, self._clear_card_photo):
                    touched.append(item.id)
        return list(dict.fromkeys(touched))

    def _guarded(self, item: Item, step: Callable[[Item], bool | None]) -> bool:
        """Run one recovery step; a failure is logged, said once, and leaves the item as it was
        for the next call."""
        try:
            done = step(item) is not False
        except Exception as exc:
            log.warning("recovery of item %s failed: %s", item.id, type(exc).__name__)
            self.unfinished = True
            if item.id not in self._recovery_failed:
                self._recovery_failed.add(item.id)
                self.activity.record(
                    item.id, Step.error, "recover_failed", f"Recovery stopped: {type(exc).__name__}"
                )
            return False
        self._recovery_failed.discard(item.id)
        return done

    def _recover_filing(self, item: Item) -> bool:
        target, pending = item.target, item.pending
        if (
            target
            and pending
            and pending.keys() >= _FILING_KEYS
            and self._ours(target, pending["sha256"])
        ):
            self._remove_partials(target)  # a stop right after a hard link leaves one behind
            self._commit(item.id)
            self._finish_clear(self.store.item(item.id))
            return True
        # Not linked (or not ours): the partial copy goes and the item is read again. A file at
        # the target that this filing did not make is left alone.
        if target:
            self._remove_partials(target)
        if pending and pending.get("doc_id"):
            with contextlib.suppress(VaultPathError):
                self.vault.unlink(record_path(pending["doc_id"]))
        with self.store.transaction():
            self.store.update_item(item.id, target=None, pending=None)
            self.store.requeue(item.id)
        return True

    def _recover_move(self, item: Item) -> bool:
        """Finish a move by the content of the two paths: only the source has it, move it; both
        have it (a hard-link stop), remove the source; only the destination, it is done."""
        pending, dest = item.pending, item.target
        if pending is None or dest is None or "from" not in pending:
            raise ValueError("no move to finish")
        if pending.get("card"):
            return self._recover_card_undo(item, pending, dest)
        src, sha = pending["from"], pending["sha256"]
        at_dest, at_src = self._ours(dest, sha), self._ours(src, sha)
        if src == dest and at_dest:
            pass  # only the fields of a filed paper change: its file is where it belongs
        elif at_dest and at_src:
            self.vault.unlink(src)
        elif at_src:
            folder, _, name = dest.rpartition("/")
            self.vault.mkdirs(folder)  # an empty new folder may have been removed since
            if self.vault.exists(dest):  # the name was taken by other bytes during the stop
                free = f"{folder}/{self.vault.free_name(folder, name)}"
                claimed = item.rel_path == dest
                self.store.update_item(
                    item.id, target=free, **({"rel_path": free} if claimed else {})
                )
                dest = free
            self.vault.move(src, dest)
        elif not at_dest:
            there, left = self.vault.exists(dest), src != dest and self.vault.exists(src)
            if pending.get("relocate") and there and not left:
                self._finish_move(item.id)  # it was moved, and edited at its new place since
                return True
            if pending.get("relocate"):  # still filed as it was, with its file edited or gone
                self.store.update_item(item.id, state="filed", target=None, pending=None)
                if not left:
                    self.activity.record(item.id, Step.gone, "gone", LOST_IN_A_STOP, file=src)
                return True
            if left:
                # other bytes were put at the source during the stop: this item's file is lost,
                # and the new one at that name is a file of its own, read on the next scan
                self.store.update_item(item.id, state="gone", target=None, pending=None)
                self.activity.record(
                    item.id,
                    Step.gone,
                    "gone",
                    "The file was replaced while the app was stopped, so nothing was filed",
                    file=src,
                )
                return True
            raise ValueError("neither the source nor the destination holds the file")
        self._finish_move(item.id)
        return True

    def _recover_card_undo(self, item: Item, pending: dict[str, Any], dest: str) -> bool:
        """A card Undo that was stopped: with the original in `Inbox` it is finished (the masked
        copy goes); without it the card stays filed, because the original can only come from
        the secrets store, which a restart does not have open."""
        if self._ours(dest, pending["item_sha256"]):
            self._finish_move(item.id)
            return True
        self._remove_partials(dest)
        with self.store.transaction():
            self.store.update_item(item.id, state="filed", rel_path=None, target=None, pending=None)
        return True

    def _filed_card_items(self) -> list[Item]:
        """Filed card items whose Inbox photo may still be there (ruling 19)."""
        with self.store.lock:
            ids = [
                r[0]
                for r in self.store.conn.execute(
                    "select i.id from items i join documents d on d.id = i.document_id"
                    " where i.state = 'filed' and i.rel_path is not null and d.doc_type = ?"
                    " and d.secret_ref is not null",
                    (DocType.card_front.value,),
                ).fetchall()
            ]
        return [self.store.item(i) for i in ids]

    def _clear_card_photo(self, item: Item) -> bool:
        if item.rel_path is None or not self._ours(item.rel_path, item.sha256):
            return False
        self.vault.unlink(item.rel_path)
        self.store.update_item(item.id, rel_path=None)
        return True

    # -- helpers -------------------------------------------------------------------------------

    def _idle(self, item: Item) -> Item:
        """The item as the database has it now; refused while it is being worked on or filed."""
        current = self.store.item(item.id)
        if current.state in BUSY:
            raise ValueError(f"item {item.id} is busy or already filed ({current.state})")
        return current

    def _as_of_now(self, decision: Decision, doc_type: DocType) -> Decision:
        """The decision with the household as it is now: someone may have been renamed or removed
        since it was made. Called with the lock held, which every change of the household takes."""
        there = {p.id for p in self.household.people}
        assert decision.owner is not None
        if decision.owner != "home" and decision.owner not in there:
            raise PersonGone(f"{decision.owner} is not in the household")
        return dataclasses.replace(
            decision,
            folder=folder_for(doc_type, decision.owner, self.household),
            linked=[p for p in decision.linked if p in there],
        )

    def _ours(self, rel: str, sha256: str) -> bool:
        """True when a regular file at rel has exactly this content."""
        try:
            return self.vault.sha256(rel) == sha256
        except VaultPathError:  # gone, a link, a folder
            return False

    def _remove_partials(self, target: str) -> None:
        folder, _, name = target.rpartition("/")
        for leftover in (f".{name}.partial", f".{name}.tmp", f"..{name}.partial.tmp"):
            rel = f"{folder}/{leftover}"
            if self.vault.exists(rel):
                with contextlib.suppress(VaultGone):
                    self.vault.unlink(rel)

    def _inbox_path(self, item: Item, suffix: str) -> str:
        """A free name in Inbox: the file's own name when it came in, with the suffix it has now."""
        stem = clean_component(PurePosixPath(item.original_name).stem, 120)
        return f"{INBOX}/{self.vault.free_name(INBOX, stem + suffix)}"

    def _extension(self, item: Item) -> str:
        if item.kind is None:
            raise ValueError("the file's kind is not known yet")
        kind = FileKind(item.kind)
        if kind in EXTENSION:
            return EXTENSION[kind]
        assert item.rel_path is not None
        with self.vault.open_file(item.rel_path) as file:  # its own kind of sound file
            ext = recording_extension(item.original_name, file)
        if ext is None:
            raise ValueError("the file is not a recording any more")
        return ext

    @staticmethod
    def _effective_type(item: Item, reading: Reading) -> DocType | None:
        """The type the document is filed as: the owner's answer first, else what was read."""
        answer = item.overrides.get("doc_type")
        return DocType(answer) if answer else reading.doc_type


__all__ = ["BUSY", "Filer", "RelocateError", "RemoveError", "TargetGone", "UndoError"]
