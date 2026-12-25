"""Who may change what: one table with every route that is not a plain read, and one check that
reads it. A route that is missing from the table is refused, so none can be forgotten (ADR 0041).

Seeing and using a paper are open to everyone who is signed in. Changing one is for the person it
is filed under and for the Mac; a Home paper is for everyone who said whose phone they hold."""

import re
from collections.abc import Callable
from typing import Final, Literal

from fastapi import Request
from starlette.concurrency import run_in_threadpool

from household_vault.access.who import ASKING, SAY_WHOSE, Who
from household_vault.app_state import AppState
from household_vault.db import Item
from household_vault.filing.decide import decide
from household_vault.people import Household
from household_vault.reading.pipeline import Reading
from household_vault.reasons import Reason
from household_vault.worker import overrides_of

Rule = Literal[
    "paper",  # the document named in the path
    "waiting",  # the file in the Inbox named in the path
    "reminder",  # the document a reminder's key starts with
    "own reminder",  # the document a person's own reminder is on
    "in the route",  # what it is about is in the body, so the route asks `Owners` itself
    "said",  # nobody's paper, but the phone has to have said whose it is
    "password",  # asks for the household's or the secrets file's password instead
    "open",  # adds, looks or uses, or is about the phone itself
]

ROUTES: Final[dict[str, Rule]] = {
    "PUT /v1/documents/{doc_id}/notes": "paper",
    "POST /v1/documents/{doc_id}/undo": "paper",
    "POST /v1/documents/{doc_id}/remove": "paper",
    "POST /v1/documents/{doc_id}/retype": "paper",
    "DELETE /v1/documents/{doc_id}/retype": "paper",
    "POST /v1/documents/{doc_id}/move": "paper",
    "POST /v1/visits/{doc_id}/lines": "paper",
    "PUT /v1/visits/{doc_id}/lines/{key}": "paper",
    "PUT /v1/visits/{doc_id}/prescription": "paper",
    "PUT /v1/visits/{doc_id}/day": "paper",
    "POST /v1/visits/{doc_id}/hear-again": "paper",
    "POST /v1/visits/{doc_id}/confirm": "paper",
    "POST /v1/needs-a-look/{item_id}/answer": "waiting",
    "POST /v1/needs-a-look/{item_id}/unlock": "waiting",
    "POST /v1/needs-a-look/{item_id}/undo": "waiting",
    "POST /v1/items/{item_id}/retry": "waiting",
    "POST /v1/needs-a-look/answer-many": "in the route",
    "POST /v1/reminders": "in the route",
    "POST /v1/reminders/{key}/done": "reminder",
    "POST /v1/reminders/{key}/snooze": "reminder",
    "DELETE /v1/reminders/{key}/state": "reminder",
    "DELETE /v1/reminders/custom/{reminder_id}": "own reminder",
    "PUT /v1/settings/reminders": "said",
    "PUT /v1/settings/checklist": "in the route",
    "PUT /v1/settings/summary": "said",
    "POST /v1/people": "password",
    "PATCH /v1/people/{person_id}": "password",
    "DELETE /v1/people/{person_id}": "password",
    "POST /v1/people/{person_id}/move-papers": "password",
    "POST /v1/secrets/create": "password",
    "POST /v1/secrets/unlock": "password",
    "POST /v1/session": "password",
    "DELETE /v1/session": "open",
    "PUT /v1/devices/{device_id}/person": "in the route",
    "PATCH /v1/devices/{device_id}": "open",
    "DELETE /v1/devices/{device_id}": "open",  # a lost phone is signed out from any other
    "POST /v1/calendar-links": "open",
    "DELETE /v1/calendar-links/{token_hash}": "open",
    "PUT /v1/push/subscription": "open",
    "DELETE /v1/push/subscription": "open",
    "POST /v1/papers": "open",
    "POST /v1/cards": "open",
    "POST /v1/documents/{doc_id}/secret": "open",
    "POST /v1/documents/{doc_id}/reveal": "open",
    "POST /v1/people/{person_id}/what-we-have/reveal": "open",
    "POST /v1/search": "open",
    "POST /v1/search/list": "open",
}
_NO_SUCH_ROUTE: Final = "/{path:path}"  # what api/web.py answers 404 with, on any address
_READS = frozenset({"GET", "HEAD", "OPTIONS"})
_WHOSE = frozenset({Reason.person_unknown, Reason.person_unsure})
CANNOT_TELL: Final = "Arca cannot tell whose paper this is. Only the Mac can change it."


class NotYours(Exception):
    """This phone may not make this change. The message is shown as it is."""


def _refusal(
    who: Who | None, owner: str | None, household: Household, what: str = "paper"
) -> str | None:
    if who is not None and who.mac:
        return None
    if who is None:
        return SAY_WHOSE
    if who.person is None:  # with nobody in the household, there is nobody to be
        return SAY_WHOSE if household.people else None
    if owner in (None, "home", who.person):
        return None
    name = next((p.name for p in household.people if p.id == owner), None)
    if name is None:
        return f"This is someone else's {what}. Only the Mac can change it."
    return f"This is {name}'s {what}. Only {name} or the Mac can change it."


class Owners:
    """Why the phone that is asking may not change a paper, or None when it may."""

    def __init__(self, state: AppState) -> None:
        self._state = state

    def paper(self, doc_id: str) -> str | None:
        """An unknown paper is refused here only to a phone that has not said whose it is; the
        route has its own answer for one that is not there."""
        doc = self._state.store.document(doc_id)
        return self.of(doc.owner if doc else None)

    def of(self, owner: str | None) -> str | None:
        """A paper that is filed under this person."""
        return _refusal(ASKING.get(), owner, self._state.store.household())

    def waiting(self, item: Item) -> str | None:
        """A file that waits is the person's it was read as, and also the one's who sent it. One
        that nobody is known for yet can be answered by anyone who said whose phone they hold."""
        who, household = ASKING.get(), self._state.store.household()
        if who is not None and who.mac:
            return None
        if item.document_id is not None and self._state.store.document(item.document_id):
            return self.paper(item.document_id)  # filed: from here on it is only its owner's
        said = self.said()
        if said is not None or who is None or who.person is None:
            return said
        if item.sent_person == who.person or item.sent_device == who.device_id:
            return None
        try:
            return _refusal(who, self._read_as(item, household), household)
        except ValueError:  # its stored reading does not fit any more
            return CANNOT_TELL

    def checklist(self, person: str) -> str | None:
        """The list of papers that person should have."""
        return _refusal(ASKING.get(), person, self._state.store.household(), "list")

    def said(self) -> str | None:
        return _refusal(ASKING.get(), None, self._state.store.household())

    def unknown(self) -> str | None:
        """What was named cannot be read as anything here, so a phone may not change it."""
        who = ASKING.get()
        return None if who is not None and who.mac else self.said() or CANNOT_TELL

    def _read_as(self, item: Item, household: Household) -> str | None:
        overrides = overrides_of(item)
        if overrides.owner is not None:
            return overrides.owner
        if not item.reading:
            return None
        reading = Reading.model_validate(item.reading)
        decision = decide(reading, household, self._state.clock().date(), [], overrides)
        return None if _WHOSE & set(decision.reasons) else decision.owner


def _number(raw: str) -> int | None:
    """The id as Arca writes it. The routes also read "012" and "12.0" as 12, so any other way to
    write it is refused here, or it would name a paper that this check did not find."""
    return int(raw) if re.fullmatch(r"0|[1-9][0-9]*", raw) else None


def who_may(state: AppState) -> Callable[[Request], object]:
    """The check every route of the app runs first."""
    owners = Owners(state)

    def refusal(rule: Rule, named: dict[str, str]) -> str | None:
        store = state.store
        if rule == "paper":
            return owners.paper(named["doc_id"])
        if rule == "said":
            return owners.said()
        if rule == "reminder":
            return owners.paper(named["key"].partition(":")[0])
        if rule == "own reminder":
            number = _number(named["reminder_id"])
            if number is None:
                return owners.unknown()
            on = (c.document_id for c in store.custom_reminders() if c.id == number)
            return owners.paper(next(on, ""))
        number = _number(named["item_id"])
        if number is None:
            return owners.unknown()
        try:
            item = store.item(number)
        except (KeyError, OverflowError):  # the route says that it is not there
            return owners.said()
        return owners.waiting(item)

    async def check(request: Request) -> None:
        path = request.scope["route"].path
        if request.method in _READS or path == _NO_SUCH_ROUTE:
            return
        rule = ROUTES.get(f"{request.method} {path}")
        if rule is None:
            raise NotYours("Arca does not know who may do this, so nothing was changed.")
        if rule in ("open", "password", "in the route"):
            return
        named = {k: str(v) for k, v in request.path_params.items()}
        why = await run_in_threadpool(refusal, rule, named)
        if why is not None:
            raise NotYours(why)

    return check
