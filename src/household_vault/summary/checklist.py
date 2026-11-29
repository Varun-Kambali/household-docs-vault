"""The checklist: which document types each person should have on file, kept in settings."""

import json
import logging

from household_vault.db import Store
from household_vault.doctypes import AREA, DocType

log = logging.getLogger(__name__)

CHECKLIST_KEY = "checklist"
WINDOW_KEY = "summary_window"
MIN_WINDOW, MAX_WINDOW, DEFAULT_WINDOW = 7, 365, 60


def load_checklist(store: Store) -> dict[str, list[DocType]]:
    """The stored `{person_id: [doc_type]}`; anything unreadable is left out."""
    try:
        data = json.loads(store.setting(CHECKLIST_KEY) or "{}")
    except ValueError:
        log.warning("checklist is not JSON; using none")
        return {}
    out: dict[str, list[DocType]] = {}
    if isinstance(data, dict):
        for person, names in data.items():
            if not isinstance(names, list):
                continue
            kinds: list[DocType] = []
            for name in names:
                try:
                    kind = DocType(name)
                except ValueError:
                    continue
                if kind in AREA and kind not in kinds:  # a type with no area has no row
                    kinds.append(kind)
            out[str(person)] = kinds
    return out


def save_checklist(store: Store, checklist: dict[str, list[DocType]]) -> None:
    store.set_setting(
        CHECKLIST_KEY, json.dumps({p: [t.value for t in ts] for p, ts in checklist.items()})
    )


def load_window(store: Store) -> int:
    raw = store.setting(WINDOW_KEY)
    if raw is not None and raw.isascii() and raw.isdigit():
        days = int(raw)
        if MIN_WINDOW <= days <= MAX_WINDOW:
            return days
    return DEFAULT_WINDOW
