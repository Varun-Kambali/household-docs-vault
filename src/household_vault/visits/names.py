"""The names of a person's medicines, from their papers and their confirmed visits, for the second
listen of a visit and for the name it may offer (ADR 0045). Only the owner's are read."""

from __future__ import annotations

from household_vault.db import DocumentRow, Store
from household_vault.schemas.medical import Medicine
from household_vault.visits import note
from household_vault.visits.medicines import name_key
from household_vault.visits.store import Visits


def medicines_of(doc: DocumentRow) -> list[Medicine]:
    return [Medicine.model_validate(m) for m in doc.fields.get("medicines") or []]


def spellings(store: Store, owner: str) -> list[str]:
    """Newest first, each once, without a strength. Of one day a paper's comes first: it is
    printed."""
    with store.lock:
        papers = store.documents_of_owner(owner)
        visits = Visits(store).confirmed_of(owner)
    dated = [
        (
            (d.doc_date, 1, d.created_at.isoformat(), d.id),
            [m.name for m in medicines_of(d) if m.name],
        )
        for d in papers
    ]
    for visit in visits:
        if note.SETTLED in visit.answers:
            names = note.settled_names(note.settled_from(visit.answers[note.SETTLED]))
            dated.append(((visit.day, 0, "", f"{visit.id:012}"), names))
    out: dict[str, str] = {}
    for _, names in sorted(dated, reverse=True):
        for name in map(note.plain_name, names):
            out.setdefault(name_key(name), name)
    out.pop("", None)
    return list(out.values())
