"""When the list of events goes to the Google calendar, and what the last send came to.

The whole list goes each time and the script makes the calendar equal to it, so a send that was
cut off, or one that went out twice, needs no repair. It goes when it differs from the last list
the script accepted, when the last send failed, and once a night after 02:00 to put back what was
changed on a phone.
"""

import hashlib
import json
import logging
import threading
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import datetime, time, timedelta
from pathlib import Path
from typing import Literal, Protocol

from household_vault.db import Store
from household_vault.gcal.client import GcalClient, SendResult
from household_vault.gcal.config import GcalConfig, load
from household_vault.gcal.events import GcalEvent, build_events
from household_vault.people import Household
from household_vault.reminders.compute import load_settings

log = logging.getLogger(__name__)

NIGHTLY = time(2, 0)
LOOK_EVERY = timedelta(minutes=1)
WAITS = (timedelta(minutes=5), timedelta(minutes=30), timedelta(hours=2), timedelta(hours=6))

SENT, HOST = "gcal_sent", "gcal_host"
OK_AT, FAILED_AT, FAILS, PROBLEM = "gcal_ok_at", "gcal_failed_at", "gcal_fails", "gcal_problem"

_UNREAD = SendResult("failed", problem="reading")


class Client(Protocol):
    def send(self, events: Sequence[GcalEvent]) -> SendResult: ...


@dataclass(frozen=True)
class GcalStatus:
    state: Literal["off", "waiting", "ok", "failed"]
    last_ok: datetime | None = None
    problem: str | None = None


def _always() -> bool:
    return True


def tick(
    store: Store,
    household: Household,
    client: Client,
    now: datetime,
    *,
    link_host: str | None,
    connected: Callable[[], bool] = _always,
) -> bool:
    """Send the list when it is due. True when it was sent, whatever came of it. `connected`
    says, after the send, whether its connection is still the one in use."""
    if _waiting(store, now):
        return False
    events = _events(store, household, now, link_host)
    if events is None:
        return False
    accepted = _fails(store) == 0 and store.setting(SENT) == _fingerprint(events)
    if accepted and not _night_passed(store, now):
        return False
    result = client.send(events)
    if connected():
        _record(store, result, events, now)
    return True


def send_now(
    store: Store, household: Household, client: Client, now: datetime, *, link_host: str | None
) -> SendResult:
    """Send the list at once, due or not (`vault calendar send`)."""
    events = _events(store, household, now, link_host)
    if events is None:
        return _UNREAD
    result = client.send(events)
    _record(store, result, events, now)
    return result


def status(store: Store, config: GcalConfig | None) -> GcalStatus:
    if config is None:
        return GcalStatus("off")
    last_ok = _time(store, OK_AT)
    if _fails(store) > 0:
        return GcalStatus("failed", last_ok, store.setting(PROBLEM) or "unknown")
    return GcalStatus("waiting" if last_ok is None else "ok", last_ok)


def forget(store: Store) -> None:
    """Start afresh: the next connection may be another calendar with nothing in it."""
    with store.transaction():
        for key in (SENT, HOST, OK_AT, FAILED_AT, FAILS, PROBLEM):
            store.set_setting(key, "")


def _events(
    store: Store, household: Household, now: datetime, link_host: str | None
) -> list[GcalEvent] | None:
    """The list, or None when it could not be built. That counts as a failure, so the screen
    does not go on saying "up to date" while new reminders never leave."""
    try:
        return _build(store, household, now, link_host)
    except Exception as exc:  # the type is all that is logged
        log.warning("the reminders could not be read: %s", type(exc).__name__)
        _record(store, _UNREAD, [], now)
        return None


def _build(
    store: Store, household: Household, now: datetime, link_host: str | None
) -> list[GcalEvent]:
    # The name is looked up when the app starts and may not be known yet. Without the last one,
    # every event would lose its link and get it back at the next start.
    host = link_host or store.setting(HOST) or None
    if link_host and store.setting(HOST) != link_host:
        store.set_setting(HOST, link_host)
    today = now.astimezone().date()
    return build_events(store, household, today, load_settings(store), link_host=host)


def _record(store: Store, result: SendResult, events: list[GcalEvent], now: datetime) -> None:
    with store.transaction():
        if result.outcome == "ok":
            store.set_setting(SENT, _fingerprint(events))
            store.set_setting(OK_AT, now.isoformat())
            store.set_setting(FAILS, "0")
            store.set_setting(PROBLEM, "")
        else:
            # What only the owner can put right is not tried again every few minutes.
            theirs = result.outcome in ("not_set_up", "refused")
            store.set_setting(FAILS, str(len(WAITS) if theirs else _fails(store) + 1))
            store.set_setting(FAILED_AT, now.isoformat())
            store.set_setting(PROBLEM, result.problem or "unknown")


def _fingerprint(events: Sequence[GcalEvent]) -> str:
    rows = [[e.id, e.day.isoformat(), e.title, e.details] for e in events]
    return hashlib.sha256(json.dumps(rows).encode()).hexdigest()


def _waiting(store: Store, now: datetime) -> bool:
    fails, failed_at = _fails(store), _time(store, FAILED_AT)
    if fails == 0 or failed_at is None:
        return False
    wait = WAITS[min(fails, len(WAITS)) - 1]
    return timedelta(0) <= now - failed_at < wait  # a clock set back does not add to the wait


def _night_passed(store: Store, now: datetime) -> bool:
    last_ok = _time(store, OK_AT)
    local = now.astimezone()
    day = local.date() if local.time() >= NIGHTLY else local.date() - timedelta(days=1)
    due = datetime.combine(day, NIGHTLY).astimezone()
    return last_ok is None or not due <= last_ok <= now  # one after now: the clock ran ahead


def _fails(store: Store) -> int:
    raw = store.setting(FAILS) or ""
    return int(raw) if raw.isascii() and raw.isdigit() else 0


def _time(store: Store, key: str) -> datetime | None:
    try:
        found = datetime.fromisoformat(store.setting(key) or "")
    except ValueError:
        return None
    return found if found.tzinfo is not None else None


class GcalSync:
    """The worker's side. A send can take minutes, so it runs on a thread of its own, one at a
    time. The settings file is read on every look, so connecting needs no restart."""

    def __init__(
        self,
        store: Store,
        household: Household,
        path: Path,
        *,
        clock: Callable[[], datetime],
        link_host: str | None,
        make_client: Callable[[GcalConfig], Client] = GcalClient,
    ) -> None:
        self._store = store
        self._household = household
        self._path = path
        self._clock = clock
        self._link_host = link_host
        self._make_client = make_client
        self._looked_at: datetime | None = None
        self.thread: threading.Thread | None = None

    def status(self) -> GcalStatus:
        return status(self._store, load(self._path))

    def connected(self) -> bool:
        """True from connecting to disconnecting, also while a send fails: it is tried again."""
        return load(self._path) is not None

    def tick(self) -> None:
        now = self._clock()
        if self._looked_at is not None and timedelta(0) <= now - self._looked_at < LOOK_EVERY:
            return
        if self.thread is not None and self.thread.is_alive():
            return
        self._looked_at = now
        config = load(self._path)
        if config is None:
            return
        self.thread = threading.Thread(
            target=self._run, args=(config, now), name="google-calendar", daemon=True
        )
        self.thread.start()

    def _run(self, config: GcalConfig, now: datetime) -> None:
        try:
            client = self._make_client(config)
            tick(
                self._store,
                self._household,
                client,
                now,
                link_host=self._link_host,
                connected=lambda: load(self._path) == config,
            )
        except Exception as exc:  # the type is all that is logged
            log.warning("the Google Calendar update failed: %s", type(exc).__name__)
