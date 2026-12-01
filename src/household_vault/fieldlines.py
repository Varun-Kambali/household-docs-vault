"""Where each stored field of a document is printed: the line an answer would cite for it."""

from __future__ import annotations

from collections.abc import Sequence

from household_vault.db import DocumentRow, StoredLine
from household_vault.schemas import SCHEMAS
from household_vault.schemas._coerce import field_kind, secret_fields
from household_vault.search.answer import locate, normalised_lines


def field_lines_of(
    doc: DocumentRow, lines: Sequence[StoredLine]
) -> dict[str, tuple[int, list[int]]]:
    """For each field whose value is printed on a stored line: the page (from 1) and the line
    numbers (as the API counts them, from 0) on the first page and first line that print it,
    the same lines `locate` gives an answer. A secret field never gets one. A field no line
    prints is left out."""
    schema = SCHEMAS.get(doc.doc_type)
    secret = secret_fields(schema) if schema else frozenset()
    out: dict[str, tuple[int, list[int]]] = {}
    shared = normalised_lines(lines)
    for name, value in doc.fields.items():
        if name in secret:
            continue
        kind = field_kind(schema, name) if schema and name in schema.model_fields else "text"
        refs = locate(value, kind, lines, shared)
        if not refs:
            continue
        first = min(refs, key=lambda r: (r.page, r.idx))
        out[name] = (first.page + 1, [first.idx])
    return out
