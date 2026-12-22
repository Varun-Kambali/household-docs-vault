"""The events the Mac keeps in the "Arca" Google calendar: one at 09:00 on each alarm day.

These words leave the Mac, so they are built only from what is listed here: the title rule the
other calendars use, the person, the paper's label, its company or place, the due date, what to
do and the typed "where is it kept" note with its numbers masked. No other field is read. A
reminder about health names neither the person nor the paper.
"""

import hashlib
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date, timedelta
from urllib.parse import quote

from household_vault.db import DocumentRow, Store
from household_vault.doctypes import AREA, Area
from household_vault.people import Household
from household_vault.reminders.calendar import calendar_title, place_of
from household_vault.reminders.compute import (
    MAX_HORIZON,
    Reminder,
    ReminderSettings,
    alarm_days,
    reminders,
)
from household_vault.search.answer import format_date
from household_vault.search.vocab import TYPE_LABELS
from household_vault.summary.model import HOME, HOME_NAME, mask_text

# What the script accepts: a list over these is refused whole. It counts UTF-16 units.
MAX_EVENTS = 500
_MAX_TITLE = 75
_MAX_NAMES = 200
_MAX_NOTE = 400

HEALTH_CHECKUP = "Health check-up due"
HEALTH_OTHER = "Health reminder"
TO_DO: Mapping[str, str] = {
    "policy_renewal": "Renew the policy by this date.",
    "premium_due": "Pay the premium by this date.",
    "warranty_end": "Report any fault before the warranty ends.",
    "period_end": "Report any fault, or renew the cover, before it ends.",
    "passport_expiry": "Apply to renew the passport.",
    "licence_rc_puc": "Renew it by this date.",
    "rent_end": "Renew the agreement or plan the move by this date.",
    "card_expiry": "Check that the new card has come.",
    "card_payment_due": "Pay the card bill by this date.",
    "custom": "Check this paper.",
}


@dataclass(frozen=True)
class GcalEvent:
    id: str
    day: date
    title: str
    details: str


def build_events(
    store: Store,
    household: Household,
    today: date,
    settings: ReminderSettings,
    *,
    link_host: str | None,
) -> list[GcalEvent]:
    """Every alarm day from today to a year ahead, soonest first. Done and snoozed reminders are
    not among them, so their events go at the next send."""
    last = today + timedelta(days=MAX_HORIZON)
    names = {person.id: person.name for person in household.people} | {HOME: HOME_NAME}
    found: dict[str, GcalEvent] = {}
    for reminder in reminders(store, today, ReminderSettings(settings.leads, MAX_HORIZON)):
        if reminder.due < today:
            continue
        doc = store.document(reminder.document_id)
        if doc is None:
            continue
        for day in alarm_days(reminder, today, settings):
            if day <= last:
                event = _event(store, reminder, doc, day, names, link_host)
                found[event.id] = event
    return sorted(found.values(), key=lambda e: (e.day, e.id))[:MAX_EVENTS]


def _event(
    store: Store,
    reminder: Reminder,
    doc: DocumentRow,
    day: date,
    names: Mapping[str, str],
    link_host: str | None,
) -> GcalEvent:
    digest = hashlib.sha256(f"gcal:{reminder.key}:{day.isoformat()}".encode()).hexdigest()
    due = format_date(reminder.due)
    if AREA.get(doc.doc_type) is Area.medical:
        title = HEALTH_CHECKUP if reminder.rule == "next_checkup" else HEALTH_OTHER
        lines = [f"Due: {due}"]
    else:
        left = _days_left((reminder.due - day).days)
        title = _with_days_left(calendar_title(reminder.title) or "Reminder", left)
        whose = _clip(", ".join(names[p] for p in reminder.person_ids if p in names), _MAX_NAMES)
        place = calendar_title(place_of(doc) or "")
        kept = _clip(" ".join(mask_text(store.notes_of(doc.id).paper, doc).split()), _MAX_NOTE)
        lines = [
            *([f"Whose: {whose}"] if whose else []),
            f"Paper: {TYPE_LABELS[doc.doc_type]}",
            *([f"From: {place}"] if place else []),
            f"Due: {due}, {left}",
            f"To do: {TO_DO[reminder.rule]}",
            *([f"Kept: {kept}"] if kept else []),
        ]
    if link_host:
        lines.append(f"Open in Arca: https://{link_host}/doc/{quote(doc.id, safe='')}")
    return GcalEvent("arca" + digest[:32], day, title, "\n".join(lines))


def _days_left(days: int) -> str:
    if days == 0:
        return "due today"
    return "1 day left" if days == 1 else f"{days} days left"


def _with_days_left(title: str, left: str) -> str:
    whole = f"{title}, {left}"
    return whole if _units(whole) <= _MAX_TITLE else _clip(title, _MAX_TITLE)


def _units(text: str) -> int:
    return len(text.encode("utf-16-le")) // 2


def _clip(text: str, limit: int) -> str:
    if _units(text) <= limit:
        return text
    return text.encode("utf-16-le")[: limit * 2].decode("utf-16-le", "ignore").rstrip()
