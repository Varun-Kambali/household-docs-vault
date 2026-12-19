"""Subscription validation, storage, VAPID-signed Web Push sending, and daily schedule."""

from __future__ import annotations

import base64
import binascii
import json
import logging
import re
import threading
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any, Literal, cast
from urllib.parse import urlsplit, urlunsplit

import requests
from cryptography.hazmat.primitives.asymmetric import ec
from py_vapid import Vapid
from pywebpush import WebPusher

from household_vault.db import Store
from household_vault.push.digest import build_payload, due_soon_count
from household_vault.push.keys import load_vapid

log = logging.getLogger(__name__)

INVALID_SUBSCRIPTION = "That reminder subscription is not valid."
MAX_ENDPOINT_LENGTH = 2048
PUSH_TTL_SECONDS = 43200
VAPID_EXP_SECONDS = 12 * 3600
VAPID_CACHE_SECONDS = 3600
_EXACT_HOSTS = frozenset({"fcm.googleapis.com", "updates.push.services.mozilla.com"})
_SUFFIX_HOSTS = (".push.apple.com", ".notify.windows.com")
_HOST_CHARS = re.compile(r"^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$")

Outcome = Literal["sent", "gone", "failed"]


@dataclass(frozen=True)
class PushSubscription:
    device_id: str
    endpoint: str
    keys: dict[str, str]


def _decode_b64url(value: str) -> bytes | None:
    if not isinstance(value, str) or not value or any(ch.isspace() for ch in value):
        return None
    if "=" not in value:
        value = value + "=" * (-len(value) % 4)
    try:
        return base64.b64decode(value, altchars=b"-_", validate=True)
    except (binascii.Error, ValueError):
        return None


def _allowed_host(host: str) -> bool:
    if not _HOST_CHARS.fullmatch(host):
        return False
    if host in _EXACT_HOSTS:
        return True
    return any(host.endswith(suffix) and len(host) > len(suffix) for suffix in _SUFFIX_HOSTS)


def validate_subscription(endpoint: str, p256dh: str, auth: str) -> tuple[str, dict[str, str]]:
    """Validate endpoint host/scheme/length and Web Push key sizes; raise ValueError if invalid."""
    if (
        not isinstance(endpoint, str)
        or not endpoint
        or len(endpoint) > MAX_ENDPOINT_LENGTH
        or any(ch.isspace() or ord(ch) < 32 for ch in endpoint)
        or "\\" in endpoint
    ):
        raise ValueError(INVALID_SUBSCRIPTION)
    try:
        parsed = urlsplit(endpoint)
        port = parsed.port
    except ValueError:
        raise ValueError(INVALID_SUBSCRIPTION) from None
    if (
        parsed.scheme != "https"
        or parsed.username is not None
        or parsed.password is not None
        or "@" in parsed.netloc
        or ":" in parsed.netloc
        or port is not None
    ):
        raise ValueError(INVALID_SUBSCRIPTION)
    host = (parsed.hostname or "").lower()
    if not _allowed_host(host):
        raise ValueError(INVALID_SUBSCRIPTION)

    raw_p256dh = _decode_b64url(p256dh)
    raw_auth = _decode_b64url(auth)
    if raw_p256dh is None or len(raw_p256dh) != 65 or raw_p256dh[0] != 0x04:
        raise ValueError(INVALID_SUBSCRIPTION)
    try:
        ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), raw_p256dh)
    except ValueError:
        raise ValueError(INVALID_SUBSCRIPTION) from None
    if raw_auth is None or len(raw_auth) != 16:
        raise ValueError(INVALID_SUBSCRIPTION)
    normalized = urlunsplit(("https", host, parsed.path, parsed.query, parsed.fragment))
    return normalized, {"p256dh": p256dh, "auth": auth}


def save_subscription(
    store: Store, device_id: str, endpoint: str, keys: dict[str, str], now: datetime
) -> None:
    """Save or replace `device_id`'s push subscription while it still has a live session."""
    now_text = now.astimezone(UTC).isoformat()
    keys_json = json.dumps({"p256dh": keys["p256dh"], "auth": keys["auth"]}, separators=(",", ":"))
    with store.transaction():
        live = store.conn.execute(
            "select 1 from sessions where device_id = ? and expires_at > ? limit 1",
            (device_id, now_text),
        ).fetchone()
        if live is None:
            raise LookupError(device_id)
        store.conn.execute(
            "delete from push_subscriptions where endpoint = ? and device_id != ?",
            (endpoint, device_id),
        )
        store.conn.execute(
            "insert into push_subscriptions (device_id, endpoint, keys, created_at)"
            " values (?, ?, ?, ?)"
            " on conflict (device_id) do update set endpoint = excluded.endpoint,"
            " keys = excluded.keys, created_at = excluded.created_at",
            (device_id, endpoint, keys_json, now_text),
        )


def delete_subscription(store: Store, device_id: str, endpoint: str | None = None) -> None:
    """Remove `device_id`'s push subscription (optionally only when `endpoint` matches)."""
    with store.transaction():
        if endpoint is None:
            store.conn.execute("delete from push_subscriptions where device_id = ?", (device_id,))
        else:
            store.conn.execute(
                "delete from push_subscriptions where device_id = ? and endpoint = ?",
                (device_id, endpoint),
            )


def _subscription(row: Any) -> PushSubscription:
    raw_keys = json.loads(row["keys"])
    return PushSubscription(
        device_id=row["device_id"],
        endpoint=row["endpoint"],
        keys={"p256dh": str(raw_keys["p256dh"]), "auth": str(raw_keys["auth"])},
    )


def list_subscriptions(
    store: Store, *, live_only: bool = False, now: datetime | None = None
) -> list[PushSubscription]:
    """Stored push subscriptions in creation order; optionally only with a live session."""
    with store.lock:
        if live_only:
            cutoff = (now or datetime.now().astimezone()).astimezone(UTC).isoformat()
            rows = store.conn.execute(
                "select p.device_id, p.endpoint, p.keys from push_subscriptions p"
                " where exists ("
                "     select 1 from sessions s"
                "     where s.device_id = p.device_id and s.expires_at > ?"
                " )"
                " order by p.created_at, p.device_id",
                (cutoff,),
            ).fetchall()
        else:
            rows = store.conn.execute(
                "select device_id, endpoint, keys from push_subscriptions"
                " order by created_at, device_id"
            ).fetchall()
    return [_subscription(row) for row in rows]


def list_subscriptions_with_names(
    store: Store, *, live_only: bool = False, now: datetime | None = None
) -> list[tuple[str, PushSubscription]]:
    """Every stored push subscription paired with its device name."""
    with store.lock:
        if live_only:
            cutoff = (now or datetime.now().astimezone()).astimezone(UTC).isoformat()
            rows = store.conn.execute(
                "select p.device_id, p.endpoint, p.keys,"
                " coalesce(d.name, 'Unknown device') as device_name"
                " from push_subscriptions p left join devices d on d.id = p.device_id"
                " where exists ("
                "     select 1 from sessions s"
                "     where s.device_id = p.device_id and s.expires_at > ?"
                " )"
                " order by p.created_at, p.device_id",
                (cutoff,),
            ).fetchall()
        else:
            rows = store.conn.execute(
                "select p.device_id, p.endpoint, p.keys,"
                " coalesce(d.name, 'Unknown device') as device_name"
                " from push_subscriptions p left join devices d on d.id = p.device_id"
                " order by p.created_at, p.device_id"
            ).fetchall()
    return [(str(row["device_name"]), _subscription(row)) for row in rows]


def _default_session() -> requests.Session:
    session = requests.Session()
    session.max_redirects = 0
    session.trust_env = False
    return session


class PushSender:
    """Sends encrypted Web Push payloads with per-origin VAPID headers cached for 1 hour."""

    def __init__(
        self,
        store: Store,
        key_path: Path,
        subject: str,
        *,
        clock: Callable[[], datetime],
        session: Any | None = None,
    ) -> None:
        self._store = store
        self._key_path = key_path
        self._subject = subject
        self._clock = clock
        self._session = session if session is not None else _default_session()
        self._lock = threading.Lock()
        self._vapid: Vapid | None = None
        self._cache: dict[str, tuple[float, dict[str, str]]] = {}

    def _get_vapid(self) -> Vapid:
        if self._vapid is None:
            self._vapid = load_vapid(self._key_path)
        return self._vapid

    def _vapid_headers(self, origin: str) -> dict[str, str]:
        now_ts = self._clock().timestamp()
        with self._lock:
            cached = self._cache.get(origin)
            if cached is not None and (now_ts - cached[0]) < VAPID_CACHE_SECONDS:
                return dict(cached[1])
            claims = {
                "sub": self._subject,
                "aud": origin,
                "exp": int(now_ts) + VAPID_EXP_SECONDS,
            }
            signed = dict(self._get_vapid().sign(claims))
            self._cache[origin] = (now_ts, dict(signed))
            return signed

    def send(self, sub: PushSubscription, data: bytes) -> Outcome:
        """Encrypt and send `data` to `sub`. Logs only the outcome and status code."""
        try:
            parsed = urlsplit(sub.endpoint)
            origin = f"{parsed.scheme}://{parsed.netloc}"
            headers = {
                **self._vapid_headers(origin),
                "Urgency": "normal",
                "Topic": "arca-digest",
            }
            pusher = WebPusher(
                {"endpoint": sub.endpoint, "keys": dict(sub.keys)},
                requests_session=self._session,
            )
            resp = cast(
                requests.Response,
                pusher.send(
                    data,
                    headers=headers,
                    ttl=PUSH_TTL_SECONDS,
                    content_encoding="aes128gcm",
                    timeout=10,
                ),
            )
        except Exception as exc:
            log.warning("push failed: %s", type(exc).__name__)
            return "failed"

        status = int(resp.status_code)
        if status in (200, 201, 202):
            log.info("push sent: status %d", status)
            return "sent"
        if status in (404, 410):
            delete_subscription(self._store, sub.device_id, sub.endpoint)
            log.info("push gone: status %d", status)
            return "gone"
        log.warning("push failed: status %d", status)
        return "failed"


def _day(value: str | None) -> date | None:
    try:
        return date.fromisoformat(value) if value else None
    except ValueError:
        return None


def due(store: Store, now: datetime, hour: int = 8, minute: int = 30) -> bool:
    """True when local time is at or after `hour:minute` and today's digest has not run."""
    local = now.astimezone()
    if (local.hour, local.minute) < (hour, minute):
        return False
    last = _day(store.setting("push_last"))
    return last is None or last < local.date()


def tick(
    store: Store,
    sender: PushSender,
    now: datetime,
    *,
    ts_host: str | None = None,
    hour: int = 8,
    minute: int = 30,
) -> bool:
    """Send today's digest once when due, skipping 0 due items, storing `push_last` first."""
    if not due(store, now, hour=hour, minute=minute):
        return False
    host = (ts_host or "").strip().rstrip(".").lower()
    if not host:
        log.info("Push skipped: the tailnet name is not known.")
        return False
    today = now.astimezone().date()
    store.set_setting("push_last", today.isoformat())
    payload = build_payload(due_soon_count(store, today), host, include_zero=False)
    if payload is not None:
        for sub in list_subscriptions(store, live_only=True, now=now):
            try:
                sender.send(sub, payload)
            except Exception as exc:
                log.warning("push failed: %s", type(exc).__name__)
    return True


def send_test(
    store: Store,
    sender: PushSender,
    today: date,
    *,
    ts_host: str | None = None,
    now: datetime | None = None,
) -> list[tuple[str, Outcome]]:
    """Send the current digest immediately to every live subscription for `vault push test`."""
    payload = build_payload(due_soon_count(store, today), ts_host, include_zero=True)
    if payload is None:
        raise RuntimeError("expected a non-empty test push payload")
    results: list[tuple[str, Outcome]] = []
    for name, sub in list_subscriptions_with_names(store, live_only=True, now=now):
        results.append((name, sender.send(sub, payload)))
    return results
