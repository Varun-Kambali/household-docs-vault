"""The nightly run: a copy of the app database, the newest 14 kept, and every What we have page
written again (its "Made on" date and the reminder windows move with the day).

It is due once a local day, at or after 02:00, or at the first tick after that when the Mac was
asleep. The day is marked only after the backup is written; a page that cannot be drawn is one
activity line and does not stop the mark. When the vault folder is away nothing is marked and it
is tried again ten minutes later, with one activity line for the first failure of the day.

The backup is SQLite's own backup API into a database held in memory; its bytes go to the vault
through `VaultRoot.write_atomic`, so no temporary file exists outside the vault. `Secrets.kdbx`
is never read or copied.
"""

from __future__ import annotations

import logging
import re
import sqlite3
from datetime import date, datetime, timedelta

from household_vault.activity import Activity, Step
from household_vault.db import Store
from household_vault.summary.model import load_summary_settings
from household_vault.summary.pdf import write_all
from household_vault.vaultroot import BACKUP, VaultPathError, VaultRoot

log = logging.getLogger(__name__)

DUE_HOUR = 2
KEEP = 14
RETRY_SECONDS = 600
_NAME = re.compile(r"vault-\d{4}-\d{2}-\d{2}\.db")
AWAY = "Waiting to back up the vault (the vault folder is not reachable)"


def _day(value: str | None) -> date | None:
    try:
        return date.fromisoformat(value) if value else None
    except ValueError:
        return None


def due(store: Store, now: datetime) -> bool:
    local = now.astimezone()
    if local.hour < DUE_HOUR:
        return False
    last = _day(store.setting("nightly_last"))
    if last is not None and last >= local.date():
        return False
    after = store.setting("nightly_retry_after")
    if after:
        try:
            if now < datetime.fromisoformat(after):
                return False
        except ValueError:
            pass
    return True


def backup(root: VaultRoot, store: Store, today: date) -> str:
    """Write today's copy and drop all but the 14 newest. Returns the file's path."""
    store.empty_log()  # in case a removal could not
    with store.lock:
        memory = sqlite3.connect(":memory:", isolation_level=None)
        try:
            store.conn.backup(memory)
            # What was removed before the database overwrote it is still in the index and in
            # free pages: the copy, which goes to Drive, is written without either.
            # The rebuild below would otherwise write the whole database to a temporary file.
            memory.execute("pragma temp_store = memory")
            memory.execute("insert into search_text (search_text) values ('optimize')")
            memory.execute("vacuum")
            data = memory.serialize()
        finally:
            memory.close()
    root.mkdirs(BACKUP)
    rel = f"{BACKUP}/vault-{today.isoformat()}.db"
    root.write_atomic(rel, data)
    names = sorted(
        e.name for e in root.list_dir(BACKUP) if e.kind == "file" and _NAME.fullmatch(e.name)
    )
    for name in names[:-KEEP]:
        root.unlink(f"{BACKUP}/{name}")
    return rel


def record_page_error(
    store: Store, activity: Activity | None, person_id: str, error: str, today: date
) -> None:
    """One activity line a day for each owner and error, with no item (so it never takes an
    item's Open or Undo). The same failure on the same day is only logged."""
    log.warning("the What we have page of %s failed: %s", person_id, error)
    key, stamp = f"summary_error:{person_id}", f"{error}@{today.isoformat()}"
    if activity is None or store.setting(key) == stamp:
        return
    store.set_setting(key, stamp)
    activity.record(
        None,
        Step.error,
        "failed",
        f"Could not write the What we have page of {person_id} ({error})",
    )


def run(root: VaultRoot, store: Store, today: date, activity: Activity | None = None) -> None:
    """Back up, then write every page again. `VaultGone` and OS errors from the backup reach
    the caller and nothing is marked."""
    backup(root, store, today)

    def record_error(person_id: str, error: str) -> None:
        record_page_error(store, activity, person_id, error, today)

    try:
        write_all(root, store, today, load_summary_settings(store), record_error)
    except (VaultPathError, OSError) as exc:
        log.warning("the What we have pages were not all written: %s", type(exc).__name__)
        if activity is not None:
            activity.record(
                None,
                Step.error,
                "failed",
                f"Could not write the What we have pages ({type(exc).__name__})",
            )
    store.set_setting("nightly_last", today.isoformat())
    store.set_setting("nightly_retry_after", "")


def tick(root: VaultRoot, store: Store, now: datetime, activity: Activity | None = None) -> bool:
    """Run the nightly job if it is due. True when it ran and was marked."""
    if not due(store, now):
        return False
    local = now.astimezone()
    try:
        run(root, store, local.date(), activity)
    except (VaultPathError, OSError) as exc:
        store.set_setting(
            "nightly_retry_after", (now + timedelta(seconds=RETRY_SECONDS)).isoformat()
        )
        log.warning("the nightly backup waits: %s", type(exc).__name__)
        today = local.date().isoformat()
        if activity is not None and store.setting("nightly_failed_day") != today:
            store.set_setting("nightly_failed_day", today)
            activity.record(None, Step.waiting, "waiting", AWAY)
        return False
    except Exception as exc:  # anything else must not make the full backup run every poll
        store.set_setting(
            "nightly_retry_after", (now + timedelta(seconds=RETRY_SECONDS)).isoformat()
        )
        log.warning("the nightly run failed: %s", type(exc).__name__)
        today = local.date().isoformat()
        if activity is not None and store.setting("nightly_error_day") != today:
            store.set_setting("nightly_error_day", today)
            activity.record(
                None,
                Step.error,
                "failed",
                f"The nightly backup failed ({type(exc).__name__}); trying again in ten minutes",
            )
        return False
    return True
