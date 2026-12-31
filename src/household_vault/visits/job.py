"""The `hear` job: a filed recording is heard, and its sentences are stored with its visit. Then
the `draft` job reads them (see `visits.draft`). Where a medicine was heard under a name that is
none of the person's, that job has the listener hear those seconds once more, with their names.

The paper stays filed whatever happens here. Nothing that was said goes anywhere but the database:
the log and the activity rows name the paper only. A recording that goes while it waits or is heard
takes its visit with it, so every write looks for the visit again, in the same transaction.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Sequence
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from typing import Any

from household_vault.activity import Activity, Step
from household_vault.config import Settings
from household_vault.db import DocumentRow, Store
from household_vault.intake.mp4 import recorded_day
from household_vault.periods import local_today
from household_vault.reading.ollama import Ask, ModelUnavailable
from household_vault.schemas.parse import mask_card_numbers
from household_vault.vaultroot import VaultRoot
from household_vault.visits import hear as hearing
from household_vault.visits.draft import (
    FIELDS,
    Draft,
    SpokenMedicine,
    Unfinished,
    draft,
    to_data,
)
from household_vault.visits.medicines import name_key
from household_vault.visits.names import spellings
from household_vault.visits.note import plain_name
from household_vault.visits.store import Visit, Visits

log = logging.getLogger(__name__)

FEWEST_WORDS = 20  # under this many words that were heard, there was no visit
TRIES = 8  # about half an hour of growing waits, counted apart for silence and for errors
_FIRST_WAIT, _LONGEST_WAIT = 30, 600
_SOON = timedelta(seconds=5)  # after a card, or a move, has had its turn
_AWAY = timedelta(seconds=120)  # until Ollama is asked for again
_AROUND = 2.0  # seconds heard again on each side of a line
_MOST_STRETCHES, _MOST_NAMES = 8, 12  # of a second listen
_WHY: dict[hearing.Why, str] = {
    "cannot_open": "Arca cannot open it",
    "too_long": "it is longer than two hours",
    "not_made": "it could not be finished",
    "crashed": "the listener stopped before it finished",
}
_MISSING = "its file is not where it was filed"
_CHANGED = "its file is not the one that was filed"


@dataclass(frozen=True)
class Later:
    """Put the job off. Waiting for something else to finish is not a try."""

    wait: timedelta
    tried: bool = True


def wait_after(attempts: int) -> timedelta:
    return timedelta(seconds=min(_FIRST_WAIT * 2 ** min(attempts, 10), _LONGEST_WAIT))


def _not_as_filed(vault: VaultRoot, doc: DocumentRow) -> str | None:
    """Why the file at the paper's place is not the recording that was filed, or None.
    Half a file, as a sync leaves it, often still opens."""
    if not vault.exists(doc.rel_path):
        return _MISSING
    return None if vault.sha256(doc.rel_path) == doc.sha256 else _CHANGED


def stretches_to_hear(
    medicines: Sequence[SpokenMedicine], sentences: Sequence[hearing.Sentence]
) -> list[tuple[float, float]]:
    """The seconds of these medicines' lines, a little wider, joined where they meet."""
    numbers = {n for m in medicines for n in m.sentences}
    out: list[tuple[float, float]] = []
    for start, end in sorted((s.start, s.end) for s in sentences if s.idx in numbers):
        a, b = round(max(0.0, start - _AROUND), 2), round(end + _AROUND, 2)
        if out and a <= out[-1][1]:
            out[-1] = (out[-1][0], max(out[-1][1], b))
        else:
            out.append((a, b))
    return out[:_MOST_STRETCHES]


@dataclass(frozen=True)
class Hearing:
    store: Store
    vault: VaultRoot
    activity: Activity
    settings: Settings
    clock: Callable[[], datetime]
    stopping: Callable[[], bool]  # the app is being stopped
    vault_present: Callable[[], bool]
    card_waiting: Callable[[], bool]  # the page reader is wanted: it never runs beside this
    make_room: Callable[[], object]  # unload the page reading model, if it is loaded

    @property
    def visits(self) -> Visits:
        return Visits(self.store)

    def run(self, item_id: int, attempts: int) -> Later | None:
        """Hear the recording of an item. Returns when to come back, or None when there is
        nothing left for this job to do."""
        item = self.store.item(item_id)
        doc = self.store.document(item.document_id) if item.document_id else None
        visit = None if doc is None else self.visits.of_recording(doc.id)
        if doc is None or visit is None or visit.state not in ("waiting", "hearing"):
            return None
        # being moved, or Drive is away
        if item.state != "filed" or not self.vault_present():
            return Later(wait_after(0), tried=False)
        if self.card_waiting():
            return Later(_SOON, tried=False)
        try:
            return self._hear(visit.id, doc, attempts)
        except hearing.Stopped:
            if self._save(visit.id, state="waiting") is None:
                return None  # the recording has gone
            return Later(timedelta(0) if self.stopping() else _SOON, tried=False)
        except Exception as exc:  # the disk or Drive, most likely: the type is all that is logged
            log.warning("hearing item %s failed: %s", item_id, type(exc).__name__)
            if not self.vault_present():
                self._save(visit.id, state="waiting")
                return Later(wait_after(0), tried=False)
            return self._again(visit.id, "not_made", _WHY["not_made"], attempts)

    def _hear(self, visit_id: int, doc: DocumentRow, attempts: int) -> Later | None:
        if wrong := _not_as_filed(self.vault, doc):
            now = self.store.document(doc.id)
            if now is None or now.rel_path != doc.rel_path:  # moved or removed just now
                return Later(_SOON, tried=False)
            return self._again(visit_id, "cannot_open", wrong, attempts)
        with self.vault.open_file(doc.rel_path) as file:
            day_known = recorded_day(file, local_today(self.clock)) == doc.doc_date
        if self._save(visit_id, state="hearing", day_known=day_known) is None:
            return None
        self.make_room()
        try:
            # No word list: what is heard is later compared with the prescription.
            heard = hearing.hear(
                self.vault.path(doc.rel_path),
                settings=self.settings,
                stop=lambda: (
                    self.stopping() or self.card_waiting() or self.visits.get(visit_id) is None
                ),
            )
        except hearing.HearingFailed as failure:
            return self._not_heard(visit_id, doc, failure.why, attempts)
        self._store(visit_id, heard)
        return None

    def _not_heard(
        self, visit_id: int, doc: DocumentRow, why: hearing.Why, attempts: int
    ) -> Later | None:
        visit = self.visits.get(visit_id)
        if visit is None:
            return None
        if why == "not_set_up":  # the one thing that waits for the next start
            self._save(visit_id, state="waiting", trouble=why)
            return None
        # It may have been moved or half written over while it was converted.
        if why == "cannot_open" and (wrong := _not_as_filed(self.vault, doc)):
            return self._again(visit_id, why, wrong, attempts)
        if why == "not_made":  # a full disk, or a conversion that ran out of time
            return self._again(visit_id, why, _WHY[why], attempts)
        # One more go: the listener can be ended for memory, or killed from outside. No long
        # wait first, since every go unloads the page model again.
        if why == "crashed" and not visit.listener_ended:
            self._save(visit_id, state="waiting", trouble=why, listener_ended=True)
            return Later(wait_after(attempts))
        self._failed(visit_id, why, _WHY[why])
        return None

    def _again(self, visit_id: int, why: hearing.Why, words: str, attempts: int) -> Later | None:
        """A trouble that may pass: try again, until the tries are used up."""
        if attempts + 1 < TRIES:
            self._save(visit_id, state="waiting", trouble=why)
            return Later(wait_after(attempts))
        self._failed(visit_id, why, words)
        return None

    def _store(self, visit_id: int, heard: hearing.Heard) -> None:
        words = sum(len(s.text.split()) for s in heard.sentences if s.heard)
        with self.store.transaction():
            visit, doc = self._visit_and_recording(visit_id)
            if visit is None or doc is None:  # it went while it was heard
                return
            self.visits.set_sentences(visit_id, heard.sentences)
            # one draft job for a visit: one that waits from before reads the new sentences
            if words >= FEWEST_WORDS and not self.store.has_open_job(doc.item_id, "draft"):
                self.store.enqueue(doc.item_id, "draft")
            self.visits.save(
                replace(
                    visit,
                    state="no_visit" if words < FEWEST_WORDS else "drafting",
                    draft={},  # of other sentences, or of counts that start again
                    trouble=None,
                    listener_ended=False,
                    noisy=heard.noisy,
                    left_out=list(heard.left_out),
                )
            )
            if words < FEWEST_WORDS:
                self._say(doc, "no_visit", f"No visit was heard in {doc.description}")
            else:
                self._say(doc, "heard", f"Heard {doc.description}")
        self.activity.backfill_csv()

    def _failed(self, visit_id: int, why: hearing.Why, words: str) -> None:
        """Say once that a recording could not be heard."""
        with self.store.transaction():
            visit, doc = self._visit_and_recording(visit_id)
            if visit is None or doc is None:
                return
            # A later "Try again" starts with its one more go.
            self.visits.save(
                replace(visit, state="failed", trouble=why, listener_ended=False, draft={})
            )
            self._say(doc, "not_heard", f"Could not hear {doc.description}: {words}")
        self.activity.backfill_csv()

    def _say(self, doc: DocumentRow, outcome: str, detail: str) -> None:
        self.activity.record(doc.item_id, Step.heard, outcome, detail, file=doc.rel_path)

    def _visit_and_recording(self, visit_id: int) -> tuple[Visit | None, DocumentRow | None]:
        visit = self.visits.get(visit_id)
        if visit is None or visit.recording is None:
            return visit, None
        return visit, self.store.document(visit.recording)

    def _save(self, visit_id: int, **changes: Any) -> Visit | None:
        """Change a visit that is still there; None when it has gone."""
        with self.store.transaction():
            visit = self.visits.get(visit_id)
            return None if visit is None else self.visits.save(replace(visit, **changes))


class _Interrupted(Exception):
    """Between two questions: the draft is no longer wanted now."""


def _fuller(before: dict[str, Any] | None, latest: dict[str, Any]) -> dict[str, Any]:
    """The later of two partial drafts, unless only the earlier one has medicines."""
    return before if before and before["medicines"] and not latest["medicines"] else latest


@dataclass(frozen=True)
class Drafting:
    """The `draft` job: the model is asked about a heard visit's sentences, and the answers that
    the sentences bear out are stored for a person to check. It runs after the listener has ended,
    in the same queue, and may then run it once more. No error or log here holds a sentence."""

    store: Store
    ask: Ask | None  # None without a local model: the visit waits
    stopping: Callable[[], bool]
    card_waiting: Callable[[], bool]
    vault: VaultRoot
    settings: Settings
    vault_present: Callable[[], bool]
    make_room: Callable[[], bool]  # unload the drafting model too: never beside the listener

    @property
    def visits(self) -> Visits:
        return Visits(self.store)

    def run(self, item_id: int, attempts: int) -> Later | None:
        item = self.store.item(item_id)
        visit = self.visits.of_recording(item.document_id) if item.document_id else None
        if visit is None or visit.state != "drafting" or (ask := self.ask) is None:
            return None
        if self.card_waiting():
            return Later(_SOON, tried=False)
        sentences = self.visits.sentences(visit.id)

        def still_wanted() -> bool:
            now = self.visits.get(visit.id)
            return (
                now is not None
                and now.state == "drafting"
                and self.visits.sentences(visit.id) == sentences
            )

        def asked(system: str, user: str, schema: dict[str, Any]) -> dict[str, Any]:
            if self.stopping() or self.card_waiting() or not still_wanted():
                raise _Interrupted
            return ask(system, user, schema)

        trouble = None
        try:
            result = draft(sentences, asked)
        except _Interrupted:
            if not still_wanted():
                return None  # removed, or to be heard again, which queues its own draft
            return Later(timedelta(0) if self.stopping() else _SOON, tried=False)
        except ModelUnavailable as exc:  # waited for as long as it takes: not a try
            log.warning("drafting item %s has to wait: %s", item_id, type(exc).__name__)
            return Later(_AWAY, tried=False)
        except Unfinished as exc:
            runs = visit.draft.get("no_answer", 0) + 1
            if runs < TRIES:
                return self._later(visit.id, "no_answer", runs, to_data(exc.draft))
            log.warning("drafting item %s got no answer %s times", item_id, TRIES)
            data, trouble = _fuller(visit.draft.get("partial"), to_data(exc.draft)), "no_answer"
        except Exception as exc:  # the type is all that is logged
            log.warning("drafting item %s failed: %s", item_id, type(exc).__name__)
            runs = visit.draft.get("errors", 0) + 1
            if runs < TRIES:
                return self._later(visit.id, "errors", runs, None)
            data = visit.draft.get("partial") or to_data(Draft([], [], [], FIELDS))
            trouble = "draft_failed"
        else:
            data = to_data(result)
            if not result.failed:  # nor after a draft that is not whole
                try:
                    listener_for, again = self._listen_again(
                        item_id, visit.id, sentences, result.medicines, still_wanted
                    )
                except hearing.Stopped:
                    return Later(timedelta(0), tried=False) if still_wanted() else None
                if again:
                    data |= {"again": again, "again_for": listener_for}
        with self.store.transaction():
            now = self.visits.get(visit.id)
            if now is not None and still_wanted():
                # heard with the names of one person: not for a visit that is another's by now
                if data.get("again_for", now.owner) != now.owner:
                    del data["again"], data["again_for"]
                self.visits.save(replace(now, state="to_check", draft=data, trouble=trouble))
        return None

    def _listen_again(
        self,
        item_id: int,
        visit_id: int,
        sentences: Sequence[hearing.Sentence],
        medicines: Sequence[SpokenMedicine],
        still_wanted: Callable[[], bool],
    ) -> tuple[str, list[dict[str, Any]]]:
        """Hear once more, with the names of the owner's medicines, the seconds in which another
        name was heard, for the name that may be offered there (see `note.offers`). Nothing that
        goes wrong holds up the visit. `Stopped` only when this job should not go on. Gives back
        whose names the listener was given, and what it wrote."""
        nothing: tuple[str, list[dict[str, Any]]] = "", []
        try:
            if (visit := self.visits.get(visit_id)) is None:
                return nothing
            owner = visit.owner  # of now: it may have been given away while it was drafted
            own = spellings(self.store, owner)
            known = set(map(name_key, own))
            odd = [m for m in medicines if name_key(plain_name(m.name)) not in known]
            spans = stretches_to_hear(odd, sentences)
            item = self.store.item(item_id)
            doc = self.store.document(item.document_id) if item.document_id else None
            if not (own and spans and doc and hearing.set_up(self.settings)):
                return nothing
            if self.card_waiting() or item.state != "filed" or not self.vault_present():
                return nothing
            if _not_as_filed(self.vault, doc):
                return nothing
            if not self.make_room():
                return nothing  # a model may still be in the memory, and this is only an extra
            heard = hearing.hear(
                self.vault.path(doc.rel_path),
                own[:_MOST_NAMES],
                spans,
                settings=self.settings,
                stop=lambda: self.stopping() or self.card_waiting() or not still_wanted(),
            )
        except hearing.Stopped:
            if self.stopping() or not still_wanted():
                raise
            return nothing  # a card: the visit does not wait for this
        except Exception as exc:  # the type is all that is logged
            log.warning("second listen of item %s failed: %s", item_id, type(exc).__name__)
            return nothing
        return owner, [
            {
                "from": a,
                "to": b,
                "words": mask_card_numbers(
                    " ".join(s.text for s in heard.sentences if a <= s.start <= b)
                ),
            }
            for a, b in spans
        ]

    def _later(self, visit_id: int, count: str, runs: int, partial: Any) -> Later:
        """While a visit is still being drafted, its draft holds how often each thing went wrong
        and what there is so far."""
        with self.store.transaction():
            now = self.visits.get(visit_id)
            if now is not None and now.state == "drafting":
                kept = {**now.draft, count: runs}
                if partial:
                    kept["partial"] = _fuller(now.draft.get("partial"), partial)
                self.visits.save(replace(now, draft=kept))
        return Later(wait_after(runs - 1))
