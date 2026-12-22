"""Reminders for the documents filed now. Nothing is stored but each reminder's state."""

import json
import logging
import re
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from typing import Any

from household_vault.db import DocumentRow, Store
from household_vault.doctypes import DocType
from household_vault.periods import card_expiry_end, part_end
from household_vault.reminders.calendar import title_of
from household_vault.reminders.renewal import replaced_by
from household_vault.reminders.rules import (
    RULES,
    RULES_BY_NAME,
    Days,
    Lead,
    Months,
    Rule,
    fire_date,
)
from household_vault.schemas._coerce import parse_amount, parse_date
from household_vault.search.vocab import DATE_ROLES

log = logging.getLogger(__name__)

PAST_DAYS = 30
HORIZON_KEY = "reminder_horizon_days"
LEADS_KEY = "reminder_leads"
MIN_HORIZON, MAX_HORIZON, DEFAULT_HORIZON = 7, 365, 60
_LEAD = re.compile(r"([0-9]{1,3})([dm])")


@dataclass(frozen=True)
class Reminder:
    key: str
    rule: str
    document_id: str
    person_ids: tuple[str, ...]
    title: str
    due: date
    fire: date
    part: str | None
    calendar: bool
    custom: bool


@dataclass(frozen=True)
class ReminderSettings:
    leads: dict[str, tuple[Lead, ...]] = field(default_factory=dict)
    horizon_days: int = DEFAULT_HORIZON

    def leads_for(self, rule: str) -> tuple[Lead, ...]:
        return self.leads.get(rule, RULES_BY_NAME[rule].leads)


def alarm_days(reminder: Reminder, today: date, settings: ReminderSettings | None) -> list[date]:
    """Sorted distinct alarm days in `today..due`, else `[due]`."""
    days: set[date] = set()
    if settings is not None and not reminder.custom and reminder.rule in RULES_BY_NAME:
        for lead in settings.leads_for(reminder.rule):
            try:
                day = fire_date(reminder.due, lead)
            except (ValueError, OverflowError):
                continue
            if today <= day <= reminder.due:
                days.add(day)
    return sorted(days) if days else [reminder.due]


def _parse_leads(raw: object) -> tuple[Lead, ...] | None:
    if not isinstance(raw, list) or not raw:
        return None
    leads: list[Lead] = []
    for item in raw:
        m = _LEAD.fullmatch(item) if isinstance(item, str) else None
        if m is None:
            return None
        leads.append((Days if m[2] == "d" else Months)(int(m[1])))
    return tuple(leads)


def _horizon(store: Store) -> int:
    raw = store.setting(HORIZON_KEY)
    if raw is not None and raw.isascii() and raw.isdigit():
        days = int(raw)
        if MIN_HORIZON <= days <= MAX_HORIZON:
            return days
    return DEFAULT_HORIZON


def load_settings(store: Store) -> ReminderSettings:
    """The `reminder_leads` setting, a JSON object of rule name to lead strings like
    "60d" or "9m". A rule that is missing or unreadable keeps its default."""
    try:
        data: Any = json.loads(store.setting(LEADS_KEY) or "{}")
    except ValueError:
        log.warning("reminder_leads is not JSON; using the defaults")
        return ReminderSettings(horizon_days=_horizon(store))
    leads: dict[str, tuple[Lead, ...]] = {}
    if isinstance(data, dict):
        for name, raw in data.items():
            parsed = _parse_leads(raw)
            if name in RULES_BY_NAME and parsed is not None:
                leads[name] = parsed
    return ReminderSettings(leads, _horizon(store))


def as_date(value: object) -> date | None:
    """A readable date, or None."""
    try:
        return parse_date(value)
    except ValueError:
        return None


def rule_dues(rule: Rule, doc: DocumentRow) -> list[tuple[date, str | None]]:
    """The (due date, part) pairs a document has for a rule; none when a date is unreadable."""
    if rule.date == "warranty_parts":
        start = as_date(doc.fields.get("purchase_date"))
        parts = doc.fields.get("warranty_parts")
        if start is None or not isinstance(parts, list):
            return []
        out: list[tuple[date, str | None]] = []
        for item in parts:
            if not isinstance(item, dict) or not isinstance(item.get("part"), str):
                continue
            try:
                years = parse_amount(item.get("years"))
            except (ValueError, InvalidOperation):
                continue
            try:
                out.append((part_end(start, Decimal(years)), item["part"]))
            except (ValueError, OverflowError):
                continue
        return out
    if rule.date == "card_expiry":
        end = card_expiry_end(doc.fields.get("expiry"))  # type: ignore[arg-type]
        return [] if end is None else [(end, None)]
    name = DATE_ROLES[doc.doc_type].get(rule.date)  # type: ignore[call-overload]
    day = as_date(doc.fields.get(name)) if name else None
    return [] if day is None else [(day, None)]


def due_of(doc: DocumentRow) -> date | None:
    """The date the document runs out or is renewed; the latest part end for a warranty card.
    The warranty and card special cases live here, next to `rule_dues`."""
    if doc.doc_type is DocType.warranty_card:
        ends = [d for d, _p in rule_dues(RULES_BY_NAME["warranty_end"], doc)]
        return max(ends) if ends else None
    if doc.doc_type is DocType.card_front:
        ends = [d for d, _p in rule_dues(RULES_BY_NAME["card_expiry"], doc)]
        return ends[0] if ends else None
    name = DATE_ROLES[doc.doc_type].get("expiry") or DATE_ROLES[doc.doc_type].get("renewal")
    return as_date(doc.fields.get(name)) if name else None


def _people(store: Store, doc_id: str) -> tuple[str, ...]:
    return tuple(person for person, _role in store.people_of(doc_id))


def custom_key(document_id: str, due: date, custom_id: int) -> str:
    return f"{document_id}:custom::{due.isoformat()}:c{custom_id}"


def reminders(store: Store, today: date, settings: ReminderSettings) -> list[Reminder]:
    """Every reminder due to show: its fire day is on or before today plus the horizon, and its
    due date is at most 30 days past. Done ones are dropped, snoozed ones until their day."""
    return scan(store, today, settings)[0]


def handled_documents(store: Store, today: date, settings: ReminderSettings) -> set[str]:
    """The documents with a reminder that would be listed but was marked done or snoozed to a
    later day. The home board uses it so a paper that was dealt with does not come back as an
    expired one."""
    return scan(store, today, settings)[1]


def scan(store: Store, today: date, settings: ReminderSettings) -> tuple[list[Reminder], set[str]]:
    """One pass over the documents: the reminders to list, and the documents whose reminder was
    marked done or snoozed to a later day. A handled paper stays handled at any age, so one dealt
    with more than 30 days past its due date does not come back on Home as an expired paper."""
    states = store.reminder_states()
    horizon = today + timedelta(days=settings.horizon_days)
    oldest = today - timedelta(days=PAST_DAYS)
    found: list[Reminder] = []
    handled: set[str] = set()
    renewed = replaced_by(store)  # a replaced document has no reminders of its own

    def hidden(key: str) -> bool:
        state = states.get(key)
        if state is None:
            return False
        if state.state == "snoozed":
            return state.until is not None and today < state.until
        return True

    def back_from_snooze(key: str) -> bool:
        """A snooze is a promise to bring the reminder back: once its day has come it is listed
        for 30 days from then, however old its due date is (until it is marked done)."""
        state = states.get(key)
        return (
            state is not None
            and state.state == "snoozed"
            and state.until is not None
            and state.until <= today <= state.until + timedelta(days=PAST_DAYS)
        )

    def fire_for(due: date, leads: tuple[Lead, ...]) -> date | None:
        """The latest lead already reached, else the next one inside the horizon."""
        fires: list[date] = []
        for lead in leads:
            try:
                fires.append(fire_date(due, lead))
            except (ValueError, OverflowError):
                continue
        reached = [f for f in fires if f <= today]
        if reached:
            return max(reached)
        ahead = [f for f in fires if f <= horizon]
        return min(ahead) if ahead else None

    for rule in RULES:
        leads = settings.leads_for(rule.name)
        for doc_type in sorted(rule.types, key=lambda t: t.value):
            for doc in store.documents_of_type(doc_type):
                if doc.id in renewed:
                    continue
                for due, part in rule_dues(rule, doc):
                    key = f"{doc.id}:{rule.name}:{part or ''}:{due.isoformat()}"
                    fire = fire_for(due, leads)
                    if due < oldest and not back_from_snooze(key):
                        if fire is not None and hidden(key):
                            handled.add(doc.id)
                        continue
                    if fire is not None and hidden(key):
                        handled.add(doc.id)
                    elif fire is not None:
                        found.append(
                            Reminder(
                                key, rule.name, doc.id, _people(store, doc.id),
                                title_of(rule, doc, part), due, fire, part, rule.calendar,
                                False,
                            )
                        )  # fmt: skip
    for c in store.custom_reminders():
        key = custom_key(c.document_id, c.due, c.id)
        if c.due <= horizon:
            if hidden(key):
                handled.add(c.document_id)
                continue
            if c.due < oldest and not back_from_snooze(key):
                continue
            found.append(
                Reminder(key, "custom", c.document_id, _people(store, c.document_id), c.title,
                         c.due, c.due, None, True, True)
            )  # fmt: skip
    found.sort(key=lambda r: (r.fire, r.due, r.key))
    return found, handled
