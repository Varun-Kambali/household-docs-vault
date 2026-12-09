"""The activity log: one database row and one CSV line per step, for people to read.

The CSV sits in the vault (`_system/log/<YYYY-MM>.csv`) so it can be opened on a phone. Cells
are made formula-safe because document text can reach them. An entry never carries a field
value or a secret; `outcome` is a short code and `detail` the sentence a person reads.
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


@dataclass(frozen=True)
class ActivityEntry:
    id: int
    time: datetime
    item_id: int | None
    step: Step
    outcome: str
    file: str | None
    detail: str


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
        with self.store.lock:
            cur = self.store.conn.execute(
                "insert into activity (time, item_id, step, outcome, file, detail, csv_pending)"
                " values (?, ?, ?, ?, ?, ?, 1)",
                (stamp, item_id, step.value, outcome, file, detail),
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
                        r["detail"],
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
        with self.store.lock:
            rows = self.store.conn.execute(
                "select * from activity"
                " where (? is null or id < ?)"
                " and (? is null or substr(time, 1, 10) = ?)"
                " order by id desc limit ?",
                (before_id, before_id, day, day, limit),
            ).fetchall()
        return [
            ActivityEntry(
                id=r["id"],
                time=datetime.fromisoformat(r["time"]),
                item_id=r["item_id"],
                step=Step(r["step"]),
                outcome=r["outcome"],
                file=r["file"],
                detail=r["detail"],
            )
            for r in rows
        ]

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
            last_rows = self.store.conn.execute(
                "select substr(a.time, 1, 10) as day, a.item_id, a.step"
                " from activity a join ("
                f"  select substr(time, 1, 10) as day, item_id, max(id) as max_id"
                f"  from activity where item_id is not null and substr(time, 1, 10) in ({marks})"
                "  group by day, item_id"
                ") last on a.id = last.max_id",
                days,
            ).fetchall()
            seen_by_day: dict[str, list[int]] = {d: [] for d in days}
            filed_by_day: dict[str, int] = {d: 0 for d in days}
            all_items: set[int] = set()
            for r in last_rows:
                d, item_id, step = r["day"], r["item_id"], r["step"]
                seen_by_day[d].append(item_id)
                all_items.add(item_id)
                if step == Step.filed.value:
                    filed_by_day[d] += 1
            item_info: dict[int, tuple[str, list[str]]] = {}
            latest_step: dict[int, str] = {}
            if all_items:
                item_ids = sorted(all_items)
                imarks = ",".join("?" * len(item_ids))
                for r in self.store.conn.execute(
                    f"select id, state, reasons from items where id in ({imarks})", item_ids
                ).fetchall():
                    item_info[r["id"]] = (r["state"], json.loads(r["reasons"]))
                for r in self.store.conn.execute(
                    "select a.item_id, a.step from activity a join ("
                    f" select item_id, max(id) as max_id from activity where item_id in ({imarks})"
                    " group by item_id"
                    ") m on a.id = m.max_id",
                    item_ids,
                ).fetchall():
                    latest_step[r["item_id"]] = r["step"]

        out: list[ActivityDay] = []
        for d in days:
            needs_you = 0
            problems = 0
            for item_id in seen_by_day[d]:
                info = item_info.get(item_id)
                if info is None:
                    continue
                state, reasons = info
                if state in ("asked", "waiting_secrets"):
                    needs_you += 1
                if (state in ("asked", "held") and Reason.read_failed.value in reasons) or (
                    state == "held" and latest_step.get(item_id) != Step.undone.value
                ):
                    problems += 1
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
