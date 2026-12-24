"""The activity log: one database row and one CSV line per step, for people to read.

The CSV sits in the vault (`_system/log/<YYYY-MM>.csv`) so it can be opened on a phone. Cells
are made formula-safe because document text can reach them. An entry never carries a field
value or a secret; `outcome` is a short code and `detail` the sentence a person reads.

What a person asked for carries their name and their device's, as they were then. A step Arca
took by itself carries neither.
"""

import csv
import io
import json
import logging
import threading
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum

from household_vault.access.who import ASKING
from household_vault.db import Store
from household_vault.reasons import Reason
from household_vault.schemas.parse import mask_card_numbers
from household_vault.vaultroot import LOGS, VaultPathError, VaultRoot

log = logging.getLogger(__name__)

CSV_HEADER = ("time", "step", "outcome", "file", "detail")
_FORMULA_STARTS = ("=", "+", "-", "@", "\t", "\r", "\uff1d", "\uff0b", "\uff0d", "\uff20")
_BLANKS = " \t\r\n\u3000\u00a0"


class Step(StrEnum):
    noticed = "noticed"
    added = "added"  # sent from a phone or from the Add screen
    checked = "checked"
    read = "read"
    filed = "filed"
    needs_a_look = "needs_a_look"
    waiting = "waiting"
    undone = "undone"
    answered = "answered"
    discarded = "discarded"
    kept_both = "kept_both"
    unlocked = "unlocked"
    secrets = "secrets"
    gone = "gone"
    retried = "retried"
    error = "error"
    phone = "phone"  # a phone said whose it is
    household = "household"  # who is in the household, and whose papers went to whom
    # What was heard of a recording. It never takes the place of the line that filed the paper:
    # not in the day's counts, and not for the paper's buttons.
    heard = "heard"


@dataclass(frozen=True)
class ActivityEntry:
    id: int
    time: datetime
    item_id: int | None
    step: Step
    outcome: str
    file: str | None
    detail: str
    by_name: str | None = None
    by_device: str | None = None


@dataclass(frozen=True)
class ActivityDay:
    day: str
    papers: int
    events: int
    filed: int
    needs_you: int
    problems: int


def csv_cell(text: str) -> str:
    """One line of plain text that a spreadsheet will not run as a formula.

    A formula can hide behind leading blanks, and the fullwidth signs count in some sheets.
    """
    flat = text.replace("\r", " ").replace("\n", " ")
    if text.lstrip(_BLANKS).startswith(_FORMULA_STARTS) or text.startswith(("\t", "\r")):
        return "'" + flat
    return flat


def _with_who(detail: str, name: str | None, device: str | None) -> str:
    """The CSV has no column for who: the months already written have their header."""
    who = ", ".join(part for part in (name, device) if part)
    return f"{detail} ({who})".lstrip() if who else detail


class Activity:
    """Records steps to the database and to the monthly CSV.

    CSV lines are at least once: a crash between an append and the clearing of its flag can
    repeat a line after a restart. The database never repeats. The CSV write happens outside the
    Store lock, so a slow Drive write cannot stall the worker or the API.
    """

    def __init__(self, store: Store, vault: VaultRoot, clock: Callable[[], datetime]) -> None:
        self.store = store
        self.vault = vault
        self.clock = clock
        self._csv_lock = threading.Lock()

    def record(
        self,
        item_id: int | None,
        step: Step,
        outcome: str,
        detail: str = "",
        file: str | None = None,
    ) -> ActivityEntry:
        when = self.clock().astimezone()
        stamp = when.isoformat(timespec="seconds")
        detail = mask_card_numbers(detail)
        file = None if file is None else mask_card_numbers(file)
        who = ASKING.get()
        by_name, by_device = (None, None) if who is None else (who.name, who.device)
        with self.store.lock:
            cur = self.store.conn.execute(
                "insert into activity"
                " (time, item_id, step, outcome, file, detail, csv_pending, by_name, by_device)"
                " values (?, ?, ?, ?, ?, ?, 1, ?, ?)",
                (stamp, item_id, step.value, outcome, file, detail, by_name, by_device),
            )
            assert cur.lastrowid is not None
            inside = self.store.in_transaction
        # Inside an open transaction the row may still roll back, so leave it for a later call.
        if not inside:
            self.backfill_csv()
        return ActivityEntry(
            id=cur.lastrowid,
            time=datetime.fromisoformat(stamp),
            item_id=item_id,
            step=step,
            outcome=outcome,
            file=file,
            detail=detail,
            by_name=by_name,
            by_device=by_device,
        )

    def backfill_csv(self) -> int:
        """Write every row not yet in the CSV, oldest first. Returns how many were written.

        A write that fails leaves the row pending for the next call; the warning names no text.
        """
        written = 0
        with self._csv_lock:
            with self.store.lock:
                pending = self.store.conn.execute(
                    "select * from activity where csv_pending = 1 order by id"
                ).fetchall()
            for r in pending:
                try:
                    self._append_csv(
                        datetime.fromisoformat(r["time"]),
                        Step(r["step"]),
                        r["outcome"],
                        r["file"],
                        _with_who(r["detail"], r["by_name"], r["by_device"]),
                    )
                except (OSError, VaultPathError) as exc:
                    log.warning(
                        "activity log row %s not written to the CSV: %s",
                        r["id"],
                        type(exc).__name__,
                    )
                    break
                with self.store.lock:
                    self.store.conn.execute(
                        "update activity set csv_pending = 0 where id = ?", (r["id"],)
                    )
                written += 1
        return written

    def _append_csv(
        self, when: datetime, step: Step, outcome: str, file: str | None, detail: str
    ) -> None:
        rel = f"{LOGS}/{when:%Y-%m}.csv"
        buf = io.StringIO()
        writer = csv.writer(buf, lineterminator="\n")
        if not self.vault.exists(rel):
            self.vault.mkdirs(LOGS)
            writer.writerow(CSV_HEADER)
        writer.writerow(
            [
                when.isoformat(timespec="seconds"),
                step.value,
                csv_cell(outcome),
                csv_cell(file or ""),
                csv_cell(detail),
            ]
        )
        self.vault.append_text(rel, buf.getvalue())

    def entries(
        self, limit: int = 100, before_id: int | None = None, day: str | None = None
    ) -> list[ActivityEntry]:
        """Newest first. Pass `before_id` for the next page, or `day` (YYYY-MM-DD) for one day."""
        order = "time desc, id desc" if day is not None else "id desc"
        with self.store.lock:
            rows = self.store.conn.execute(
                "select * from activity"
                " where (? is null or id < ?)"
                " and (? is null or substr(time, 1, 10) = ?)"
                f" order by {order} limit ?",
                (before_id, before_id, day, day, limit),
            ).fetchall()
        out = [
            ActivityEntry(
                id=r["id"],
                time=datetime.fromisoformat(r["time"]),
                item_id=r["item_id"],
                step=Step(r["step"]),
                outcome=r["outcome"],
                file=r["file"],
                detail=r["detail"],
                by_name=r["by_name"],
                by_device=r["by_device"],
            )
            for r in rows
        ]
        if day is not None:
            out.sort(key=lambda e: (e.time, e.id), reverse=True)
        return out

    def asked_at(self) -> dict[int, datetime]:
        """When each file was last put to the person. The row of an item also changes when its
        question is written again for a changed family, which is no new question."""
        with self.store.lock:
            rows = self.store.conn.execute(
                "select item_id, time, max(id) from activity"
                " where step = ? and item_id is not null group by item_id",
                (Step.needs_a_look.value,),
            ).fetchall()
        return {r["item_id"]: datetime.fromisoformat(r["time"]) for r in rows}

    def days(self, limit: int = 30, before: str | None = None) -> tuple[list[ActivityDay], bool]:
        """Newest local day first. Pass `before` (YYYY-MM-DD, exclusive) to page older days."""
        with self.store.lock:
            day_rows = self.store.conn.execute(
                "select distinct substr(time, 1, 10) as day from activity"
                " where (? is null or substr(time, 1, 10) < ?)"
                " order by day desc limit ?",
                (before, before, limit + 1),
            ).fetchall()
            more = len(day_rows) > limit
            days = [r["day"] for r in day_rows[:limit]]
            if not days:
                return [], False
            marks = ",".join("?" * len(days))
            totals = {
                r["day"]: (r["papers"], r["events"])
                for r in self.store.conn.execute(
                    f"select substr(time, 1, 10) as day,"
                    f" count(distinct item_id) as papers, count(*) as events"
                    f" from activity where substr(time, 1, 10) in ({marks}) group by day",
                    days,
                ).fetchall()
            }
            seen_by_day: dict[str, dict[int, tuple[datetime, int, str]]] = {d: {} for d in days}
            all_items: set[int] = set()
            for r in self.store.conn.execute(
                f"select substr(time, 1, 10) as day, id, time, item_id, step"
                f" from activity where item_id is not null and substr(time, 1, 10) in ({marks})"
                f" and step != '{Step.heard.value}'",
                days,
            ).fetchall():
                d, item_id = r["day"], r["item_id"]
                all_items.add(item_id)
                stamp = (datetime.fromisoformat(r["time"]), r["id"], r["step"])
                prev = seen_by_day[d].get(item_id)
                if prev is None or stamp[:2] > prev[:2]:
                    seen_by_day[d][item_id] = stamp
            filed_by_day = {
                d: sum(1 for _, _, step in items.values() if step == Step.filed.value)
                for d, items in seen_by_day.items()
            }
            item_info: dict[int, tuple[str, list[str]]] = {}
            latest_step: dict[int, str] = {}
            if all_items:
                item_ids = sorted(all_items)
                imarks = ",".join("?" * len(item_ids))
                for r in self.store.conn.execute(
                    f"select id, state, reasons from items where id in ({imarks})", item_ids
                ).fetchall():
                    item_info[r["id"]] = (r["state"], json.loads(r["reasons"]))
                latest_stamp: dict[int, tuple[datetime, int, str]] = {}
                for r in self.store.conn.execute(
                    f"select item_id, id, time, step from activity where item_id in ({imarks})"
                    f" and step != '{Step.heard.value}'",
                    item_ids,
                ).fetchall():
                    stamp = (datetime.fromisoformat(r["time"]), r["id"], r["step"])
                    prev_latest = latest_stamp.get(r["item_id"])
                    if prev_latest is None or stamp[:2] > prev_latest[:2]:
                        latest_stamp[r["item_id"]] = stamp
                latest_step = {k: v[2] for k, v in latest_stamp.items()}

        out: list[ActivityDay] = []
        for d in days:
            needs_you = 0
            problems = 0
            for item_id in seen_by_day[d]:
                info = item_info.get(item_id)
                if info is None:
                    continue
                state, reasons = info
                is_problem = (
                    state in ("asked", "held") and Reason.read_failed.value in reasons
                ) or (state == "held" and latest_step.get(item_id) != Step.undone.value)
                if is_problem:
                    problems += 1
                elif state in ("asked", "waiting_secrets"):
                    needs_you += 1
            papers, events = totals[d]
            out.append(
                ActivityDay(
                    day=d,
                    papers=papers,
                    events=events,
                    filed=filed_by_day[d],
                    needs_you=needs_you,
                    problems=problems,
                )
            )
        return out, more
