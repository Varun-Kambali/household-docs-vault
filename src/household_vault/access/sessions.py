"""Devices and their sessions (ADR 0029).

A sign-in makes a new device and a new session. The session id is random, goes to the phone once
as a cookie and is kept here only as a hash, so a copy of the database holds nothing that works
as a cookie. A session is bound to the tailnet login it was made for and lasts 30 days from
sign-in: there is no idle timeout and it is not extended.
"""

from __future__ import annotations

import hashlib
import secrets
import sqlite3
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from typing import Literal

from household_vault.db import Store

SESSION_DAYS = 30
_LAST_USED_EVERY = timedelta(hours=1)

Platform = Literal["android", "iphone", "mac", "other"]


@dataclass(frozen=True)
class Device:
    id: str
    name: str
    platform: Platform
    created_at: datetime
    last_used_at: datetime
    person: str | None = None  # whose it is, as they said; asked again after each sign-in


@dataclass(frozen=True)
class Session:
    id_hash: str
    device_id: str
    login: str | None
    created_at: datetime
    expires_at: datetime


def _hash(raw_id: str) -> str:
    return hashlib.sha256(raw_id.encode()).hexdigest()


def _text(t: datetime) -> str:
    """Times are stored in UTC, so they compare correctly as text."""
    return t.astimezone(UTC).isoformat()


def _kind_of(user_agent: str) -> tuple[str, Platform]:
    ua = user_agent.lower()
    if "android" in ua:
        return "Android phone", "android"
    if "iphone" in ua:
        return "iPhone", "iphone"
    if "macintosh" in ua:
        return "Mac browser", "mac"
    return "Browser", "other"


def _device(r: sqlite3.Row) -> Device:
    return Device(
        id=r["id"],
        name=r["name"],
        platform=r["platform"],
        created_at=datetime.fromisoformat(r["created_at"]),
        last_used_at=datetime.fromisoformat(r["last_used_at"]),
        person=r["person"],
    )


class SessionStore:
    def __init__(self, store: Store, clock: Callable[[], datetime]) -> None:
        self._store = store
        self._clock = clock

    def create(self, login: str | None, user_agent: str) -> tuple[str, Session]:
        """Start a session on a new device. The raw id is returned here and nowhere else."""
        raw = secrets.token_urlsafe(32)
        now = self._clock()
        name, platform = _kind_of(user_agent)
        session = Session(
            _hash(raw), secrets.token_hex(8), login, now, now + timedelta(days=SESSION_DAYS)
        )
        s = self._store
        with s.transaction():
            self._purge(now)
            s.conn.execute(
                "insert into devices (id, name, platform, created_at, last_used_at)"
                " values (?, ?, ?, ?, ?)",
                (session.device_id, name, platform, _text(now), _text(now)),
            )
            s.conn.execute(
                "insert into sessions (id_hash, device_id, login, created_at, expires_at)"
                " values (?, ?, ?, ?, ?)",
                (
                    session.id_hash,
                    session.device_id,
                    login,
                    _text(now),
                    _text(session.expires_at),
                ),
            )
        return raw, session

    def find(self, raw_id: str, login: str | None) -> Session | None:
        """The live session for this id and this login, else None. Writes the device's
        last-used time at most once an hour."""
        s = self._store
        now = self._clock()
        with s.lock:
            r = s.conn.execute(
                "select * from sessions where id_hash = ?", (_hash(raw_id),)
            ).fetchone()
            if r is None:
                return None
            session = Session(
                r["id_hash"],
                r["device_id"],
                r["login"],
                datetime.fromisoformat(r["created_at"]),
                datetime.fromisoformat(r["expires_at"]),
            )
            if session.expires_at <= now or session.login != login:
                return None
            s.conn.execute(
                "update devices set last_used_at = ? where id = ? and last_used_at <= ?",
                (_text(now), session.device_id, _text(now - _LAST_USED_EVERY)),
            )
            return session

    def end(self, raw_id: str) -> None:
        s = self._store
        now = self._clock()
        with s.transaction():
            r = s.conn.execute(
                "select device_id from sessions where id_hash = ?", (_hash(raw_id),)
            ).fetchone()
            s.conn.execute("delete from sessions where id_hash = ?", (_hash(raw_id),))
            if r is not None:
                s.conn.execute(
                    "delete from devices where id = ? and not exists"
                    " (select 1 from sessions where device_id = devices.id)",
                    (r["device_id"],),
                )
                remaining = s.conn.execute(
                    "select 1 from sessions where device_id = ? limit 1", (r["device_id"],)
                ).fetchone()
                if remaining is None:
                    s.conn.execute(
                        "update calendar_links set revoked_at = ?"
                        " where device_id = ? and revoked_at is null",
                        (_text(now), r["device_id"]),
                    )
                    s.conn.execute(
                        "delete from push_subscriptions where device_id = ?",
                        (r["device_id"],),
                    )

    def end_device(self, device_id: str) -> None:
        s = self._store
        now = self._clock()
        with s.transaction():
            s.conn.execute("delete from sessions where device_id = ?", (device_id,))
            s.conn.execute("delete from devices where id = ?", (device_id,))
            s.conn.execute(
                "update calendar_links set revoked_at = ?"
                " where device_id = ? and revoked_at is null",
                (_text(now), device_id),
            )
            s.conn.execute("delete from push_subscriptions where device_id = ?", (device_id,))

    def end_all(self) -> None:
        s = self._store
        now = self._clock()
        with s.transaction():
            s.conn.execute("delete from sessions")
            s.conn.execute("delete from devices")
            s.conn.execute(
                "update calendar_links set revoked_at = ? where revoked_at is null",
                (_text(now),),
            )
            s.conn.execute("delete from push_subscriptions")

    def devices(self) -> list[Device]:
        """The devices with a live session, most recently used first."""
        s = self._store
        with s.lock:
            rows = s.conn.execute(
                "select * from devices d where exists"
                " (select 1 from sessions where device_id = d.id and expires_at > ?)"
                " order by last_used_at desc, created_at desc",
                (_text(self._clock()),),
            ).fetchall()
        return [_device(r) for r in rows]

    def device(self, device_id: str) -> Device | None:
        with self._store.lock:
            r = self._store.conn.execute(
                "select * from devices where id = ?", (device_id,)
            ).fetchone()
        return None if r is None else _device(r)

    def belongs_to(self, device_id: str, person: str) -> Device:
        """Say whose device this is. Returns it as it was before."""
        with self._store.transaction():
            before = self.device(device_id)
            if before is None:
                raise KeyError(device_id)
            self._store.conn.execute(
                "update devices set person = ? where id = ?", (person, device_id)
            )
        return before

    def rename(self, device_id: str, name: str) -> Device:
        s = self._store
        with s.transaction():
            r = s.conn.execute("select * from devices where id = ?", (device_id,)).fetchone()
            if r is None:
                raise KeyError(device_id)
            s.conn.execute("update devices set name = ? where id = ?", (name, device_id))
            s.conn.execute(
                "update calendar_links set device_name = ?"
                " where device_id = ? and revoked_at is null",
                (name, device_id),
            )
        return replace(_device(r), name=name)

    def _purge(self, now: datetime) -> None:
        c = self._store.conn
        c.execute("delete from sessions where expires_at <= ?", (_text(now),))
        c.execute(
            "delete from push_subscriptions where device_id in ("
            " select id from devices where not exists"
            " (select 1 from sessions where device_id = devices.id))"
        )
        c.execute(
            "delete from devices where not exists"
            " (select 1 from sessions where device_id = devices.id)"
        )
