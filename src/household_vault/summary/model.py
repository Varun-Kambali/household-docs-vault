"""What we have: one person's documents, what needs attention and what is missing. Worked out
from the stored fields on every read. Identifier values keep only their last four characters."""

from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Literal

from household_vault.checks import contains_card_number
from household_vault.db import DocumentRow, Store
from household_vault.doctypes import AREA, Area, DocType
from household_vault.reminders.compute import _as_date, _dues
from household_vault.reminders.rules import RULES_BY_NAME
from household_vault.schemas import SCHEMAS
from household_vault.schemas._coerce import field_kind
from household_vault.search.vocab import DATE_ROLES, FIELD_LABELS, KEY_FIELDS, TYPE_LABELS
from household_vault.summary.checklist import DEFAULT_WINDOW, load_checklist, load_window

Status = Literal["on file", "running out", "expired", "missing"]
HOME = "home"
DOTS = "••••"
_IDENTIFIER_KINDS = frozenset({"identifier", "aadhaar", "gstin"})
_POLICIES = RULES_BY_NAME["policy_renewal"].types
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


@dataclass(frozen=True)
class Summary:
    person_id: str
    name: str
    attention: list[Row]
    groups: list[tuple[Area, list[Row]]]
    window_days: int
    generated: date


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
    schema = SCHEMAS[doc.doc_type]
    if (name in schema.model_fields and field_kind(schema, name) in _IDENTIFIER_KINDS) or (
        contains_card_number(text)
    ):
        return last_four(text)
    return text


def _key_details(doc: DocumentRow) -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    for name in KEY_FIELDS.get(doc.doc_type, ()):
        text = _show(doc, name, doc.fields.get(name))
        if text is not None:
            out.append((FIELD_LABELS.get(name, name.replace("_", " ")), text))
    return out


def due_of(doc: DocumentRow) -> date | None:
    """The date the document runs out or is renewed; the latest part end for a warranty card."""
    if doc.doc_type is DocType.warranty_card:
        ends = [d for d, _p in _dues(RULES_BY_NAME["warranty_end"], doc)]
        return max(ends) if ends else None
    if doc.doc_type is DocType.card_front:
        ends = [d for d, _p in _dues(RULES_BY_NAME["card_expiry"], doc)]
        return ends[0] if ends else None
    name = DATE_ROLES[doc.doc_type].get("expiry") or DATE_ROLES[doc.doc_type].get("renewal")
    return _as_date(doc.fields.get(name)) if name else None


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
            if doc.owner in (person_id, HOME) or person_id in {
                p for p, _r in store.people_of(doc.id)
            }:
                found.append(doc)
    return found


def summarise(store: Store, person_id: str, today: date, settings: SummarySettings) -> Summary:
    name = next((p.name for p in store.household().people if p.id == person_id), person_id)
    window = settings.window_days
    rows: list[Row] = []
    for doc in _mine(store, person_id):
        due = due_of(doc)
        status, reason = _status(due, today, window)
        if doc.doc_type in _POLICIES and not str(doc.fields.get("nominee") or "").strip():
            note = "No nominee found"
            reason = note if reason is None else f"{reason}; {note.lower()}"
        notes = store.notes_of(doc.id)
        rows.append(
            Row(doc.id, doc.doc_type, Area(doc.area), status, _key_details(doc), due,
                notes.paper, notes.login, doc.rel_path, reason)
        )  # fmt: skip
    have = {r.doc_type for r in rows}
    for kind in settings.checklist.get(person_id, []):
        if kind not in have:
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
