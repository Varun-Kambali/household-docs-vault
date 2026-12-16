"""Private calendar subscription links per device (Task 78).

A link's secret token is returned once when made and kept here only as a SHA-256 hash. Each link
is bound to the Tailscale login it was made under (or `None` when made on the Mac itself), can be
cancelled at any time, and alarm-test links expire two hours after creation.
"""

from __future__ import annotations

import hashlib
import secrets
import sqlite3
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Literal, cast

from household_vault.db import Store

LinkKind = Literal["feed", "alarm-test"]
ALARM_TEST_TTL = timedelta(hours=2)
_VALID_KINDS = ("feed", "alarm-test")


@dataclass(frozen=True)
class CalendarLink:
    token_hash: str
    device_id: str
    login: str | None
    kind: LinkKind
    created_at: datetime
    revoked_at: datetime | None

    @property
    def expires_at(self) -> datetime | None:
        return self.created_at + ALARM_TEST_TTL if self.kind == "alarm-test" else None


def _hash(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode()).hexdigest()


def _text(t: datetime) -> str:
    """Times are stored in UTC so they sort and compare consistently."""
    return t.astimezone(UTC).isoformat()


def _link(row: sqlite3.Row) -> CalendarLink:
    return CalendarLink(
        token_hash=row["token_hash"],
        device_id=row["device_id"],
        login=row["login"],
        kind=cast(LinkKind, row["kind"]),
        created_at=datetime.fromisoformat(row["created_at"]),
        revoked_at=(
            datetime.fromisoformat(row["revoked_at"]) if row["revoked_at"] is not None else None
        ),
    )


class CalendarLinks:
    """Manages hashed calendar subscription links backed by the SQLite store."""

    def __init__(self, store: Store, clock: Callable[[], datetime]) -> None:
        self._store = store
        self._clock = clock

    def make(self, device_id: str, login: str | None, kind: LinkKind) -> str:
        """Create a new link for `device_id` and return its raw token once."""
        if kind not in _VALID_KINDS:
            raise ValueError(f"unknown calendar link kind: {kind}")
        raw = secrets.token_urlsafe(32)
        now = self._clock()
        token_hash = _hash(raw)
        with self._store.transaction():
            self._store.conn.execute(
                "insert into calendar_links"
                " (token_hash, device_id, login, kind, created_at, revoked_at)"
                " values (?, ?, ?, ?, ?, null)",
                (token_hash, device_id, login, kind, _text(now)),
            )
        return raw

    def find(self, raw: str, login: str | None) -> CalendarLink | None:
        """Return the live link for `raw` and `login`, or None if missing, cancelled, wrong
        login, or expired."""
        now = self._clock()
        with self._store.lock:
            row = self._store.conn.execute(
                "select * from calendar_links where token_hash = ?", (_hash(raw),)
            ).fetchone()
        if row is None:
            return None
        link = _link(row)
        if link.revoked_at is not None or link.login != login:
            return None
        if link.expires_at is not None and link.expires_at <= now:
            return None
        return link

    def cancel(self, token_hash: str) -> bool:
        """Cancel the link with `token_hash`. Returns True when an active link was cancelled."""
        now = self._clock()
        with self._store.transaction():
            cur = self._store.conn.execute(
                "update calendar_links set revoked_at = ?"
                " where token_hash = ? and revoked_at is null",
                (_text(now), token_hash),
            )
            return cur.rowcount > 0

    def of_device(self, device_id: str) -> list[CalendarLink]:
        """Active links for `device_id`, newest first (excluding revoked and expired links)."""
        now = self._clock()
        with self._store.lock:
            rows = self._store.conn.execute(
                "select * from calendar_links"
                " where device_id = ? and revoked_at is null"
                " order by created_at desc, rowid desc",
                (device_id,),
            ).fetchall()
        links = [_link(r) for r in rows]
        return [lnk for lnk in links if lnk.expires_at is None or lnk.expires_at > now]
