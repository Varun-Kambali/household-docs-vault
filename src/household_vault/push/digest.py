"""Daily reminder digest counting and fixed-size WebKit Declarative Web Push payload."""

from __future__ import annotations

import json
from datetime import date, timedelta

from household_vault.db import Store
from household_vault.reminders.compute import load_settings, reminders

PUSH_PAYLOAD_BYTES = 1024
DIGEST_DAYS = 7


def due_soon_count(store: Store, today: date) -> int:
    """Count of listed reminders (rule and custom) due on or before today + 7 days."""
    cutoff = today + timedelta(days=DIGEST_DAYS)
    listed = reminders(store, today, load_settings(store))
    return sum(1 for item in listed if item.due <= cutoff)


def digest_body(count: int, *, include_zero: bool = False) -> str | None:
    """The count sentence for `count` due reminders, or None when daily push skips 0."""
    if count <= 0:
        return "Nothing is due soon." if include_zero else None
    if count == 1:
        return "1 thing is due soon."
    return f"{count} things are due soon."


def build_payload(count: int, ts_host: str | None, *, include_zero: bool = False) -> bytes | None:
    """Build the UTF-8 JSON payload padded with trailing ASCII spaces to `PUSH_PAYLOAD_BYTES`."""
    body = digest_body(count, include_zero=include_zero)
    if body is None:
        return None
    host = (ts_host or "").strip().rstrip(".").lower() or "localhost"
    payload = {
        "web_push": 8030,
        "notification": {
            "title": "Arca",
            "body": body,
            "tag": "arca-digest",
            "navigate": f"https://{host}/coming-up",
            "lang": "en",
            "dir": "ltr",
        },
    }
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if len(raw) > PUSH_PAYLOAD_BYTES:
        raise ValueError("push payload exceeds fixed byte budget")
    return raw + b" " * (PUSH_PAYLOAD_BYTES - len(raw))
