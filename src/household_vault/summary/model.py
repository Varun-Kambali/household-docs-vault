"""What we have: one person's documents, what needs attention and what is missing. Worked out
from the stored fields on every read. Identifier values keep only their last four characters."""

import re
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Literal

from household_vault.checks import contains_card_number
from household_vault.db import DocumentRow, Store
from household_vault.doctypes import AREA, Area, DocType
from household_vault.reminders.compute import due_of
from household_vault.reminders.renewal import replaced_by
from household_vault.reminders.rules import RUNS_OUT_TYPES
from household_vault.schemas import SCHEMAS
from household_vault.schemas._coerce import field_kind, parse_amount, parse_date
from household_vault.schemas.parse import mask_card_shapes
from household_vault.search.answer import (
    format_amount,
    format_date,
    format_number,
    format_percent,
)
from household_vault.search.vocab import FIELD_LABELS, KEY_FIELDS, TYPE_LABELS
from household_vault.summary.checklist import DEFAULT_WINDOW, load_checklist, load_window

Status = Literal["on file", "running out", "expired", "renewed", "missing"]
HOME = "home"
HOME_NAME = "Home"
DOTS = "••••"
_IDENTIFIER_KINDS = frozenset({"identifier", "aadhaar", "gstin"})
# Identifier-kind fields that are not sensitive, shown whole: the assessment year is a year
# range, and `last4` already is the last four digits of a card.
_SHOWN_WHOLE = frozenset({"assessment_year", "last4"})
# Policies that name a nominee. Gadget, travel and home policies rarely print one, so a missing
# nominee on those would be a permanent row in Needs attention.
_NOMINEE_POLICIES = frozenset(
    {DocType.life_policy, DocType.health_policy, DocType.accident_policy, DocType.vehicle_policy}
)
# What a person may have typed into a note that looks like an identifier: a GSTIN, a PAN, or
# nine or more digits with single spaces, hyphens, dots or slashes between them (an Aadhaar, a
# policy number). A phone number or a "date time" of ten digits is over-masked on purpose.
_NOTE_SHAPES = (
    re.compile(r"\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]{3}\b", re.IGNORECASE),
    re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b", re.IGNORECASE),
    re.compile(r"\d(?:[ \-./]?\d){8,}"),
)
_AREA_ORDER = {a: i for i, a in enumerate(Area)}


@dataclass(frozen=True)
class SummarySettings:
    window_days: int = DEFAULT_WINDOW
    checklist: dict[str, list[DocType]] = field(default_factory=dict)


@dataclass(frozen=True)
class Row:
    document_id: str | None
    doc_type: DocType
    area: Area
    status: Status
    key_details: list[tuple[str, str]]
    due: date | None
    paper: str
    login: str
    rel_path: str | None
    reason: str | None = None
    date_missing: bool = False
    identifier_labels: frozenset[str] = frozenset()  # key detail labels shown in last-four form


@dataclass(frozen=True)
class Summary:
    person_id: str
    name: str
    attention: list[Row]
    groups: list[tuple[Area, list[Row]]]
    window_days: int
    generated: date


def valid_owner_ids(store: Store) -> set[str]:
    """Every id that can own a summary page: the household's people and Home."""
    return {p.id for p in store.household().people} | {HOME}


def load_summary_settings(store: Store) -> SummarySettings:
    return SummarySettings(load_window(store), load_checklist(store))


def last_four(value: str) -> str:
    """The same shape as `lastFour` in web/src/common/labels.ts."""
    compact = "".join(value.split())
    return f"{DOTS} {compact[-4:]}" if len(compact) > 4 else DOTS


def _show(doc: DocumentRow, name: str, value: object) -> str | None:
    if value is None:
        return None
    if isinstance(value, list):
        parts = [_show(doc, name, v) for v in value]
        text = ", ".join(p for p in parts if p)
        return text or None
    if isinstance(value, dict):
        return None
    text = str(value).strip()
    if not text:
        return None
    if contains_card_number(text) or _is_identifier(doc, name):
        return last_four(text)
    return _as_written(doc, name, text)


def _as_written(doc: DocumentRow, name: str, text: str) -> str:
    """Amounts and dates as answers write them ("Rs 1,00,000", "10 Jan 2028"); anything that
    does not read as one stays as stored."""
    schema = SCHEMAS.get(doc.doc_type)
    if schema is None or name not in schema.model_fields:
        return text
    kind = field_kind(schema, name)
    try:
        if kind == "amount":
            return format_amount(parse_amount(text))
        if kind == "number":
            return format_number(parse_amount(text))
        if kind == "percent":
            return format_percent(parse_amount(text))
        if kind == "date":
            return format_date(parse_date(text))
    except ValueError:
        pass
    return text


def _is_identifier(doc: DocumentRow, name: str) -> bool:
    if name in _SHOWN_WHOLE:
        return False
    schema = SCHEMAS.get(doc.doc_type)  # a few types (visit_recording) have no schema
    return (
        schema is not None
        and name in schema.model_fields
        and field_kind(schema, name) in _IDENTIFIER_KINDS
    )


def own_numbers(doc: DocumentRow) -> list[str]:
    """This document's own identifier values, as read."""
    return [
        value.strip()
        for name, value in doc.fields.items()
        if _is_identifier(doc, name) and isinstance(value, str) and len(value.strip()) > 4
    ]


def mask_text(text: str, doc: DocumentRow) -> str:
    """A note as typed, except that this document's own identifier values become their
    last-four form, any card-shaped run keeps only its last four digits (run first, so a CVV
    after the number goes with it), and any other identifier shape (GSTIN, PAN, nine or more
    digits in a row) shows its last four. The web page and the PDF both show this string."""
    for value in own_numbers(doc):
        text = text.replace(value, last_four(value))
    text = mask_card_shapes(text)
    for shape in _NOTE_SHAPES:
        text = shape.sub(lambda m: last_four(m.group()), text)
    return text


def _key_details(doc: DocumentRow) -> tuple[list[tuple[str, str]], frozenset[str]]:
    """The key details, and which of their labels hold an identifier (so the page can set them in
    the mono stack without guessing from the text)."""
    out: list[tuple[str, str]] = []
    ids: set[str] = set()
    for name in KEY_FIELDS.get(doc.doc_type, ()):
        text = _show(doc, name, doc.fields.get(name))
        if text is not None:
            label = FIELD_LABELS.get(name, name.replace("_", " "))
            out.append((label, text))
            if _is_identifier(doc, name):
                ids.add(label)
    return out, frozenset(ids)


def _has_date_role(kind: DocType) -> bool:
    """True when this type's date is one that runs out (`RUNS_OUT_TYPES`), so a document of it
    with no readable date is shown as "date unknown"."""
    return kind in RUNS_OUT_TYPES


def _status(due: date | None, today: date, window: int) -> tuple[Status, str | None]:
    if due is None:
        return "on file", None
    if due < today:
        return "expired", "Expired"
    days = (due - today).days
    if due <= today + timedelta(days=window):
        return "running out", "Runs out today" if days == 0 else f"Runs out in {days} days"
    return "on file", None


def _mine(store: Store, person_id: str) -> list[DocumentRow]:
    found: list[DocumentRow] = []
    for kind in DocType:
        for doc in store.documents_of_type(kind):
            if doc.owner == person_id or person_id in {p for p, _r in store.people_of(doc.id)}:
                found.append(doc)
    return found


def summarise(store: Store, person_id: str, today: date, settings: SummarySettings) -> Summary:
    name = (
        HOME_NAME
        if person_id == HOME
        else next((p.name for p in store.household().people if p.id == person_id), person_id)
    )
    window = settings.window_days
    rows: list[Row] = []
    renewed = replaced_by(store)
    for doc in _mine(store, person_id):
        due = due_of(doc)
        status: Status
        reason: str | None
        if doc.id in renewed:
            status, reason = "renewed", None
        elif doc.doc_type in RUNS_OUT_TYPES:
            status, reason = _status(due, today, window)
        else:  # a due date (a bill's), not an end: shown as a detail
            status, reason = "on file", None
        if (
            doc.id not in renewed
            and doc.doc_type in _NOMINEE_POLICIES
            and not str(doc.fields.get("nominee") or "").strip()
        ):
            note = "No nominee found"
            reason = note if reason is None else f"{reason}; {note.lower()}"
        notes = store.notes_of(doc.id)
        details, identifiers = _key_details(doc)
        rows.append(
            Row(doc.id, doc.doc_type, Area(doc.area), status, details, due,
                mask_text(notes.paper, doc), mask_text(notes.login, doc), doc.rel_path, reason,
                due is None and _has_date_role(doc.doc_type) and doc.id not in renewed, identifiers)
        )  # fmt: skip
    have = {r.doc_type for r in rows}
    for kind in settings.checklist.get(person_id, []):
        if kind not in have and kind in AREA:
            rows.append(
                Row(None, kind, AREA[kind], "missing", [], None, "", "", None, "Not on file")
            )
    order = {"expired": 0, "running out": 1, "missing": 2}

    def attention_rank(r: Row) -> int | None:
        if r.status in order:
            return order[r.status]
        return 3 if r.reason else None

    flagged = [r for r in rows if attention_rank(r) is not None]
    flagged.sort(key=lambda r: (attention_rank(r), r.due or date.max, TYPE_LABELS[r.doc_type]))

    def sort_key(r: Row) -> tuple[date, str, str]:
        return (r.due or date.max, TYPE_LABELS[r.doc_type], r.document_id or "")

    groups = [
        (area, sorted((r for r in rows if r.area is area), key=sort_key))
        for area in sorted({r.area for r in rows}, key=_AREA_ORDER.__getitem__)
    ]
    return Summary(person_id, name, flagged, groups, window, today)
