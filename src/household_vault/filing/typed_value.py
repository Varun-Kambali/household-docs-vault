"""One field value a person typed, checked against the document's type."""

from __future__ import annotations

import re
from typing import Any

from pydantic import JsonValue

from household_vault.doctypes import DocType
from household_vault.reading.pipeline import CARD_FIELD_TYPES, scrub_card_fields
from household_vault.schemas import SCHEMAS
from household_vault.schemas._coerce import field_kind, secret_fields
from household_vault.schemas.parse import Mode, parse_fields


class ValueRefused(Exception):
    """A typed value that cannot be used. The message is shown to the owner as it is."""


def typed_value(doc_type: DocType | None, field: str | None, value: str, mode: Mode) -> JsonValue:
    """The value as it is stored for a field of a type."""
    schema = SCHEMAS.get(doc_type) if doc_type else None
    if schema is None or field is None or field not in schema.model_fields:
        raise ValueRefused("That is not a field of this document")
    if field in secret_fields(schema):
        raise ValueRefused("Card numbers are added from a photo, not typed")
    assert doc_type is not None  # a schema was found for it
    card_area = doc_type in CARD_FIELD_TYPES
    if card_area and field == "last4" and not re.fullmatch(r"\d{4}", value.strip()):
        raise ValueRefused("Type only the last four digits of the card")
    raw: Any = value
    if field_kind(schema, field) == "list":
        raw = [part.strip() for part in value.split(",") if part.strip()]
    parsed = parse_fields(schema, {field: raw}, mode=mode)
    dumped: JsonValue = parsed.model.model_dump(mode="json")[field]
    if card_area:  # a typed answer is scrubbed like a read one: no card number, anywhere
        dumped = scrub_card_fields({field: dumped}, None, doc_type)[field]
    if field in parsed.issues or dumped in (None, "", []):
        label = field.replace("_", " ")
        raise ValueRefused(f"That is not something I can use for the {label}")
    return dumped
