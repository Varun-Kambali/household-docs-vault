"""Change the type or the person of a paper that is already filed.

A new type means the paper is read again as that type. The reading is done by the worker, in its
turn, and kept in `retypes` until it is confirmed or dropped: the paper stays filed as it is until
then. A new person alone needs no reading. Either way the move itself is `Filer.relocate`, so the
paper keeps its id, its notes and its reminders.
"""

from __future__ import annotations

import hashlib
from collections.abc import Mapping
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Literal

from pydantic import JsonValue

from household_vault.db import DocumentRow, Item, Retype, RetypeState, Store
from household_vault.doctypes import AREA, LABEL, DocType
from household_vault.filing.cardness import shares_card_photo
from household_vault.filing.decide import (
    Overrides,
    base_field,
    decide,
    decision_as_filed,
    required_problems,
)
from household_vault.filing.filer import Filer, RelocateError
from household_vault.filing.records import stored_reading
from household_vault.filing.typed_value import ValueRefused, typed_value
from household_vault.intake.sniff import FileKind, sniff
from household_vault.people import Household
from household_vault.reading.engines import Engines
from household_vault.reading.pipeline import Reading, read_document
from household_vault.reading.render import DamagedFileError, LockedPdfError, page_count
from household_vault.reading.source import DocumentSource
from household_vault.schemas import SCHEMAS
from household_vault.schemas._coerce import field_kind, secret_fields
from household_vault.vaultroot import VaultPathError, VaultRoot

if TYPE_CHECKING:
    from household_vault.worker import Worker

CARD_IN = (
    "A bank card is kept in the secrets file, so it is added from a photo. Undo this paper,"
    " discard it, then add the card."
)
STAYS_A_RECORDING = "A visit recording stays a visit recording."
CARD_OUT = "This is a bank card. Its type cannot be changed."
NOT_FILED = "This paper is not filed any more."
READ_AGAIN = "This paper has to be read again for that type first."
CHANGED = "The file was changed or moved in Drive, so it was not read. Nothing was changed."
NOT_READ = "I could not read the paper as this type. Nothing was changed."
WRONG_PASSWORD = "That password did not open the PDF"
_HEAD = 64


class RetypeError(Exception):
    """A change that cannot be made. The message is shown to the owner as it is."""


class ValueNeeded(RetypeError):
    """The new type needs a value for this field, or cannot use the one that was typed."""

    def __init__(self, field: str, message: str) -> None:
        super().__init__(message)
        self.field = field


@dataclass(frozen=True)
class Proposal:
    """What the paper would be filed as. Fields are there once it is `ready`."""

    state: RetypeState
    doc_type: DocType
    waiting: int = 0
    owner: str | None = None
    fields: dict[str, JsonValue] | None = None
    field_kinds: dict[str, str] | None = None
    needs: list[str] | None = None
    problem: str | None = None


def read_again(
    store: Store,
    vault: VaultRoot,
    engines: Engines,
    mode: Literal["dev", "app"],
    asked: Retype,
    password: str | None,
) -> tuple[RetypeState, dict[str, Any] | None, str | None]:
    """Read a filed paper as the type that was chosen: the new state, the reading as it is
    stored (masked, like any other) and the problem in words. `ModelUnavailable` and `VaultGone`
    are the worker's to wait for."""
    doc = store.document(asked.document_id)
    if doc is None:
        return "failed", None, NOT_FILED
    data = vault.read_bytes(doc.rel_path)
    kind = sniff(data[:_HEAD])
    if kind is None or hashlib.sha256(data).hexdigest() != asked.sha256:
        return "failed", None, CHANGED
    try:
        reading = read_document(
            DocumentSource(kind, data=data),
            asked.sha256,
            engines,
            mode=mode,
            password=password,
            forced_type=asked.doc_type,
        )
    except LockedPdfError:
        return "locked", None, None
    except DamagedFileError:
        return "failed", None, NOT_READ
    return "ready", stored_reading(reading), None


class Retypes:
    """The change as the screen drives it: ask, look at the proposal, confirm or drop it."""

    def __init__(self, worker: Worker, filer: Filer, store: Store, household: Household) -> None:
        self.worker = worker
        self.filer = filer
        self.store = store
        self.household = household

    def ask(self, doc_id: str, doc_type: DocType, password: str | None = None) -> Proposal:
        """Read the paper again as this type. It takes the place of an earlier choice."""
        doc, item = self._filed(doc_id)
        self._check_type(doc, item, doc_type)
        if doc_type is doc.doc_type:
            raise RetypeError(f"It is filed as {LABEL[doc_type]} already.")
        state: RetypeState = "locked" if self._is_locked(doc, password) else "reading"
        with self.store.transaction():
            if self.store.document(doc_id) is None:  # undone while its file was looked at
                raise RetypeError(NOT_FILED)
            self.store.start_retype(doc, doc_type, state)
            if password is not None:  # in memory only, for the one job that reads the file
                self.worker.retype_passwords[doc_id] = password
            else:
                self.worker.retype_passwords.pop(doc_id, None)
        proposal = self.proposal(doc_id)
        assert proposal is not None
        return proposal

    def proposal(self, doc_id: str) -> Proposal | None:
        row = self.store.retype(doc_id)
        doc = self.store.document(doc_id)
        if row is None or doc is None:
            return None
        if row.state != "ready":
            waiting = self.store.jobs_ahead(doc.item_id, "retype") if row.state == "reading" else 0
            return Proposal(row.state, row.doc_type, waiting, problem=row.problem)
        schema = SCHEMAS[row.doc_type]
        reading = self._reading(doc, row, {})
        decision = decide(
            reading,
            self.household,
            doc.created_at.date(),
            [],
            Overrides(doc_type=row.doc_type, keep_copy=True),
        )
        missing, unusable = required_problems(row.doc_type, reading.fields, reading.issues, {})
        return Proposal(
            "ready",
            row.doc_type,
            owner=decision.owner or doc.owner,
            fields=reading.fields,
            field_kinds={name: field_kind(schema, name) for name in schema.model_fields},
            needs=[*missing, *unusable],
        )

    def drop(self, doc_id: str) -> None:
        self.worker.retype_passwords.pop(doc_id, None)
        self.store.drop_retype(doc_id)

    def move(
        self, doc_id: str, doc_type: DocType, owner: str, fields: Mapping[str, str]
    ) -> DocumentRow:
        """File the paper as this type, under this person. `fields` are values typed for what the
        paper does not show. Nothing is changed when it cannot be done."""
        doc, item = self._filed(doc_id)
        if owner != "home" and all(p.id != owner for p in self.household.people):
            raise RetypeError("That person is not in the household")
        if doc.doc_type is DocType.visit_recording and owner == "home":
            raise RetypeError("Choose whose visit it was")
        if doc_type is doc.doc_type:
            if owner == doc.owner:
                self.drop(doc_id)
                return doc
            if doc.secret_ref is None and shares_card_photo(self.store, item):
                raise RetypeError(CARD_IN)  # the raw photo of a card stays where it is
            decision = decision_as_filed(doc, owner, self.household)
            moved = self.filer.relocate(
                doc, decision, None, answers={"owner": owner}, said=self._moved_to(owner)
            )
            self.drop(doc_id)
            return moved
        self._check_type(doc, item, doc_type)
        row = self.store.retype(doc_id)
        if (
            row is None
            or row.state != "ready"
            or row.doc_type is not doc_type
            or row.sha256 != doc.sha256
        ):
            raise RetypeError(READ_AGAIN)
        typed: dict[str, JsonValue] = {}
        for name, value in fields.items():
            try:
                typed[name] = typed_value(doc_type, name, value, self.worker.settings.mode)
            except ValueRefused as exc:
                raise ValueNeeded(name, str(exc)) from None
        reading = self._reading(doc, row, typed)
        missing, unusable = required_problems(doc_type, reading.fields, reading.issues, {})
        if missing or unusable:
            name = [*missing, *unusable][0]
            raise ValueNeeded(name, f"I still need the {name.replace('_', ' ')}.")
        # Two papers that look the same both stay: nothing is overwritten, and the person has
        # just seen what this one says.
        said = Overrides(doc_type=doc_type, owner=owner, keep_copy=True)
        received = doc.doc_date if doc.date_source == "received" else doc.created_at.date()
        decision = decide(reading, self.household, received, [], said)
        if decision.outcome != "file":
            raise RetypeError(NOT_READ)
        moved = self.filer.relocate(
            doc,
            decision,
            reading,
            answers={
                "doc_type": doc_type.value,
                "owner": owner,
                "fields": {**self._typed_before(item, doc_type), **typed},
            },
            said=f"Changed from {LABEL[doc.doc_type]} to {LABEL[doc_type]}",
        )
        self.drop(doc_id)
        return moved

    # -- parts ---------------------------------------------------------------------------------

    def _filed(self, doc_id: str) -> tuple[DocumentRow, Item]:
        doc = self.store.document(doc_id)
        if doc is None:
            raise RetypeError(NOT_FILED)
        return doc, self.store.item(doc.item_id)

    def _check_type(self, doc: DocumentRow, item: Item, doc_type: DocType) -> None:
        if doc.doc_type is DocType.visit_recording:
            raise RetypeError(STAYS_A_RECORDING)
        card = doc.secret_ref is not None or shares_card_photo(self.store, item)
        if card or doc.doc_type is DocType.card_front:
            raise RetypeError(CARD_OUT)
        if doc_type is DocType.card_front:
            raise RetypeError(CARD_IN)
        if doc_type not in AREA or doc_type not in SCHEMAS:
            raise RetypeError("Choose what kind of document it is")

    def _is_locked(self, doc: DocumentRow, password: str | None) -> bool:
        """True when the filed PDF needs a password and none was given. The file is checked
        here too, so an edit in Drive or a wrong password is said at once."""
        try:
            data = self.filer.vault.read_bytes(doc.rel_path)
        except VaultPathError:
            raise RelocateError(CHANGED) from None
        if hashlib.sha256(data).hexdigest() != doc.sha256:
            raise RelocateError(CHANGED)
        if sniff(data[:_HEAD]) is not FileKind.pdf:
            return False
        try:
            page_count(data, password)
        except LockedPdfError:
            if password is not None:
                raise RetypeError(WRONG_PASSWORD) from None
            return True
        except DamagedFileError:
            raise RetypeError(NOT_READ) from None
        return False

    def _typed_before(self, item: Item, doc_type: DocType) -> dict[str, JsonValue]:
        """What was typed for this paper before, for the fields the new type has as well."""
        schema = SCHEMAS[doc_type]
        known = set(schema.model_fields) - set(secret_fields(schema))
        return {k: v for k, v in (item.overrides.get("fields") or {}).items() if k in known}

    def _reading(self, doc: DocumentRow, row: Retype, typed: Mapping[str, JsonValue]) -> Reading:
        """The stored reading with every typed value in the place of the read one."""
        reading = Reading.model_validate(row.reading or {})
        before = self._typed_before(self.store.item(doc.item_id), row.doc_type)
        said = {**before, **typed}
        overridden = {base_field(k) for k in said}
        return reading.model_copy(
            update={
                "fields": {**reading.fields, **said},
                "issues": {
                    k: v for k, v in reading.issues.items() if base_field(k) not in overridden
                },
            }
        )

    def _moved_to(self, owner: str) -> str:
        return f"Moved to {'Home' if owner == 'home' else self.household.by_id(owner).name}"
