"""Which filed document a newer one replaces. Last year's policy stays filed (nothing is thrown
away), so What we have and Coming up both ask here before they flag it: a replaced document is
"renewed", is not listed as expired, and has no reminders of its own.

A document is replaced by another of the same type and owner whose date is later, when the two
match on what identifies that kind of paper:
- vehicle papers (vehicle policy, registration certificate, PUC, FASTag): the registration number;
- passport and driving licence: nothing more than the owner (the number changes on renewal);
- other policies: the policy number, or the same insurer for the same insured people.
"""

import re
from datetime import date

from household_vault.db import DocumentRow, Store
from household_vault.doctypes import DocType as D
from household_vault.reminders.rules import RULES_BY_NAME

_VEHICLE_PAPERS = frozenset(
    {D.vehicle_policy, D.registration_certificate, D.puc_certificate, D.fastag}
)
_IDS = frozenset({D.passport, D.driving_licence})
_POLICIES = RULES_BY_NAME["policy_renewal"].types
REPLACEABLE = _VEHICLE_PAPERS | _IDS | _POLICIES
_NOT_ALNUM = re.compile(r"[^0-9a-z]")


def _norm(value: object) -> str:
    """An identifier or name without case, spaces or punctuation; empty when there is none."""
    return _NOT_ALNUM.sub("", value.casefold()) if isinstance(value, str) else ""


def _people(store: Store, doc: DocumentRow) -> frozenset[str]:
    return frozenset(person for person, _role in store.people_of(doc.id))


def _same(store: Store, old: DocumentRow, new: DocumentRow) -> bool:
    """Do these two documents of one type and owner belong to the same thing?"""
    kind = old.doc_type
    if kind in _IDS:
        return True
    if kind in _VEHICLE_PAPERS:
        a, b = (
            _norm(old.fields.get("registration_number")),
            _norm(new.fields.get("registration_number")),
        )
        if a and b:
            return a == b
        if kind is not D.vehicle_policy:
            return False
    number = _norm(old.fields.get("policy_number"))
    if number and number == _norm(new.fields.get("policy_number")):
        return True
    if kind is D.vehicle_policy:  # two cars of one household share an insurer and people
        return False
    insurer = _norm(old.fields.get("insurer"))
    people = _people(store, old)
    return (
        bool(insurer)
        and insurer == _norm(new.fields.get("insurer"))
        and bool(people)
        and (people == _people(store, new))
    )


def replaced_by(store: Store) -> dict[str, str]:
    """Replaced document id to the id of the newest document that replaces it."""
    from household_vault.reminders.compute import due_of  # compute imports this module

    dated: dict[tuple[D, str], list[tuple[date, DocumentRow]]] = {}
    for kind in REPLACEABLE:
        for doc in store.documents_of_type(kind):
            due = due_of(doc)
            if due is not None:
                dated.setdefault((kind, doc.owner), []).append((due, doc))
    found: dict[str, str] = {}
    for group in dated.values():
        for due, old in group:
            newer = [(d, new) for d, new in group if d > due and _same(store, old, new)]
            if newer:
                found[old.id] = max(newer, key=lambda pair: (pair[0], pair[1].id))[1].id
    return found
