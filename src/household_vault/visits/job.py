"""The `hear` job: a filed recording is heard, and its sentences are stored with its visit.

The paper stays filed whatever happens here. Nothing that was said goes anywhere but the database:
the log and the activity rows name the paper only. A recording that goes while it waits or is heard
takes its visit with it, so every write looks for the visit again, in the same transaction.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from typing import Any

from household_vault.activity import Activity, Step
from household_vault.config import Settings
from household_vault.db import DocumentRow, Store
from household_vault.intake.mp4 import recorded_day
from household_vault.periods import local_today
from household_vault.vaultroot import VaultRoot
from household_vault.visits import hear as hearing
from household_vault.visits.store import Visit, Visits

log = logging.getLogger(__name__)

FEWEST_WORDS = 20  # under this many words that were heard, there was no visit
_TRIES = 8  # about half an hour of growing waits
_FIRST_WAIT, _LONGEST_WAIT = 30, 600
_WHY: dict[hearing.Why, str] = {
    "cannot_open": "Arca cannot open it",
    "too_long": "it is longer than two hours",
    "crashed": "the listener stopped before it finished",
}
_MISSING = "its file is not where it was filed"


def wait_after(attempts: int) -> timedelta:
    return timedelta(seconds=min(_FIRST_WAIT * 2 ** min(attempts, 10), _LONGEST_WAIT))


@dataclass(frozen=True)
class Hearing:
    store: Store
    vault: VaultRoot
    activity: Activity
    settings: Settings
    clock: Callable[[], datetime]
    stopping: Callable[[], bool]  # the app is being stopped
    vault_present: Callable[[], bool]

    @property
    def visits(self) -> Visits:
        return Visits(self.store)

    def run(self, item_id: int, attempts: int) -> timedelta | None:
        """Hear the recording of an item. Returns how long to put the job off, or None when
        there is nothing left for this job to do."""
        item = self.store.item(item_id)
        doc = self.store.document(item.document_id) if item.document_id else None
        visit = None if doc is None else self.visits.of_recording(doc.id)
        if doc is None or visit is None or visit.state not in ("waiting", "hearing"):
            return None
        if item.state != "filed" or not self.vault_present():  # being moved, or Drive is away
            return wait_after(attempts)
        try:
            return self._hear(visit.id, doc, attempts)
        except hearing.Stopped:
            self._save(visit.id, state="waiting")
            return timedelta(0) if self.stopping() else None  # else the recording has gone
        except Exception as exc:  # the disk or Drive, most likely: the type is all that is logged
            log.warning("hearing item %s failed: %s", item_id, type(exc).__name__)
            if attempts + 1 < _TRIES:
                self._save(visit.id, state="waiting")
                return wait_after(attempts)
            self._save(visit.id, state="waiting", trouble="crashed")  # again at the next start
            return None

    def _hear(self, visit_id: int, doc: DocumentRow, attempts: int) -> timedelta | None:
        if not self.vault.exists(doc.rel_path):
            self._failed(visit_id, "waiting", "cannot_open", _MISSING)
            return None
        with self.vault.open_file(doc.rel_path) as file:
            day_known = recorded_day(file, local_today(self.clock)) == doc.doc_date
        if self._save(visit_id, state="hearing", day_known=day_known) is None:
            return None
        try:
            # No word list: what is heard is later compared with the prescription.
            heard = hearing.hear(
                self.vault.path(doc.rel_path),
                settings=self.settings,
                stop=lambda: self.stopping() or self.visits.get(visit_id) is None,
            )
        except hearing.HearingFailed as failure:
            return self._not_heard(visit_id, doc, failure.why, attempts)
        self._store(visit_id, heard)
        return None

    def _not_heard(
        self, visit_id: int, doc: DocumentRow, why: hearing.Why, attempts: int
    ) -> timedelta | None:
        visit = self.visits.get(visit_id)
        if visit is None:
            return None
        if why == "not_set_up":  # tried again at the next start
            self._save(visit_id, state="waiting", trouble=why)
            return None
        # A file that does not open may only be half here: moved just now, or still syncing.
        if why == "cannot_open" and self.vault.sha256(doc.rel_path) != doc.sha256:
            self._save(visit_id, state="waiting", trouble=why)
            return wait_after(attempts) if attempts + 1 < _TRIES else None
        # One more go: a Mac that slept in the middle runs past the listener's time limit.
        if why == "crashed" and visit.trouble != why:
            self._save(visit_id, state="waiting", trouble=why)
            return wait_after(attempts)
        self._failed(visit_id, "failed", why, _WHY[why])
        return None

    def _store(self, visit_id: int, heard: hearing.Heard) -> None:
        words = sum(len(s.text.split()) for s in heard.sentences if s.heard)
        with self.store.transaction():
            visit, doc = self._visit_and_recording(visit_id)
            if visit is None or doc is None:  # it went while it was heard
                return
            self.visits.set_sentences(visit_id, heard.sentences)
            self.visits.save(
                replace(
                    visit,
                    state="no_visit" if words < FEWEST_WORDS else "drafting",
                    trouble=None,
                    noisy=heard.noisy,
                    left_out=list(heard.left_out),
                )
            )
            if words < FEWEST_WORDS:
                self._say(doc, "no_visit", f"No visit was heard in {doc.description}")
            else:
                self._say(doc, "heard", f"Heard {doc.description}")
        self.activity.backfill_csv()

    def _failed(self, visit_id: int, state: str, why: hearing.Why, words: str) -> None:
        """Say once that a recording could not be heard."""
        with self.store.transaction():
            visit, doc = self._visit_and_recording(visit_id)
            if visit is None or doc is None:
                return
            self.visits.save(replace(visit, state=state, trouble=why))  # type: ignore[arg-type]
            if state == "failed" or visit.trouble != why:
                self._say(doc, "not_heard", f"Could not hear {doc.description}: {words}")
        self.activity.backfill_csv()

    def _say(self, doc: DocumentRow, outcome: str, detail: str) -> None:
        # The paper is still filed, so the step stays `filed`: the day's count reads the last one.
        self.activity.record(doc.item_id, Step.filed, outcome, detail, file=doc.rel_path)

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
