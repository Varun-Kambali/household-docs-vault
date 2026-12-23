"""Calendar titles and links. A title carries only the verb, the type label, a warranty part
and the place: never an identifier, an amount, a date of birth or a run of four digits."""

import re
from datetime import timedelta
from typing import TYPE_CHECKING
from urllib.parse import urlencode

from household_vault.db import DocumentRow
from household_vault.reminders.rules import Rule
from household_vault.schemas import SCHEMAS
from household_vault.schemas._coerce import field_kind
from household_vault.search.vocab import PLACE_FIELDS, TYPE_LABELS

if TYPE_CHECKING:
    from household_vault.reminders.compute import Reminder

CALENDAR_URL = "https://calendar.google.com/calendar/render"
MAX_TITLE = 60
# Four or more digits, with a single space, dot, comma, slash or hyphen allowed between them (a
# serial like 356-938-035 or an amount like 1,25,000). `\d` is any script, so Devanagari or
# Kannada digits go too.
_DIGITS = re.compile(r"\d(?:[\s.,/-]?\d){3,}")
_PRIVATE_KINDS = frozenset({"identifier", "aadhaar", "gstin", "amount", "number", "date"})


def place_of(doc: DocumentRow) -> str | None:
    schema = SCHEMAS.get(doc.doc_type)  # a few types (visit_recording) have no schema
    for name in PLACE_FIELDS.get(doc.doc_type, ()):
        value = doc.fields.get(name)
        if (
            schema is not None
            and name in schema.model_fields
            and field_kind(schema, name) in _PRIVATE_KINDS
        ):
            continue
        if isinstance(value, str) and value.strip():
            return value
    return None


def _tidy(text: str) -> str:
    while True:
        cleaned = re.sub(r"\s+", " ", _DIGITS.sub("", text))
        if cleaned == text:
            break
        text = cleaned
    text = re.sub(r"(\s*,)+", ",", text)
    text = re.sub(r",(?=\S)", ", ", text)
    return text.strip(" ,")


def _clip(text: str) -> str:
    if len(text) <= MAX_TITLE:
        return text
    cut = text[:MAX_TITLE]
    if text[MAX_TITLE] != " ":
        cut = cut.rsplit(" ", 1)[0] if " " in cut else cut
    return cut.rstrip(" ,")


def calendar_title(text: str) -> str:
    """Apply the M4a calendar title rule: drop four-digit runs, tidy, and clip to 60 chars."""
    return _clip(_tidy(text))


def title_of(rule: Rule, doc: DocumentRow, part: str | None) -> str:
    label = TYPE_LABELS[doc.doc_type]
    head = rule.verb.rstrip(":") if label.lower() in rule.verb.lower() else f"{rule.verb} {label}"
    pieces = [head]
    if part:
        pieces.append(part)
    place = place_of(doc)
    if place:
        pieces.append(place)
    return calendar_title(", ".join(pieces))


# Remind me has no rule of its own; it borrows the shape of one for its title.
CUSTOM_RULE = Rule("custom", frozenset(), "", (), True, "Check")


def custom_title(doc: DocumentRow) -> str:
    """The name the app gives a reminder that a person adds without one."""
    return title_of(CUSTOM_RULE, doc, None)


def calendar_link(reminder: "Reminder") -> str | None:
    """An all-day event on the due date, or None when the rule has no calendar entry."""
    if not reminder.calendar:
        return None
    day = reminder.due
    query = urlencode(
        {
            "action": "TEMPLATE",
            "text": reminder.title,
            "dates": f"{day:%Y%m%d}/{day + timedelta(days=1):%Y%m%d}",
        }
    )
    return f"{CALENDAR_URL}?{query}"
