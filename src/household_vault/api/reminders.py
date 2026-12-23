"""Reminder routes. Reminders are worked out from the stored fields on every read; only a
reminder's state (done or snoozed), the ones made by Remind me and the lead settings are stored.
Nothing is sent anywhere: a calendar link is a URL the person opens themselves.
"""

import json
import sqlite3
from datetime import date, timedelta
from typing import Annotated

from fastapi import FastAPI, HTTPException, Query, Response

from household_vault.api.models import (
    ComingUpOut,
    LeadIn,
    ReminderOut,
    ReminderSettingsIn,
    ReminderSettingsOut,
    RemindMeIn,
    RemindMeOut,
    SnoozeIn,
)
from household_vault.api.who_may import NotYours, Owners
from household_vault.app_state import AppState
from household_vault.periods import local_today
from household_vault.reminders.calendar import calendar_link, custom_title
from household_vault.reminders.compute import (
    HORIZON_KEY,
    LEADS_KEY,
    Reminder,
    ReminderSettings,
    custom_key,
    load_settings,
    reminders,
    scan,
)
from household_vault.reminders.rules import RULES, RULES_BY_NAME, Days, Lead

NO_REMINDER = "That reminder is not there."
NO_DOCUMENT = "That document is not in the vault."
BAD_SNOOZE = "A reminder can be snoozed from tomorrow to one year from today."
BAD_DUE = "A reminder can be set from today to one year from today."
MAX_AHEAD_DAYS = 365


def lead_out(lead: Lead) -> LeadIn:
    return LeadIn(days=lead.n) if isinstance(lead, Days) else LeadIn(months=lead.n)


def lead_text(lead: LeadIn) -> str:
    return f"{lead.days}d" if lead.days is not None else f"{lead.months}m"


def settings_out(settings: ReminderSettings, locked: str | None) -> ReminderSettingsOut:
    return ReminderSettingsOut(
        leads={r.name: [lead_out(x) for x in settings.leads_for(r.name)] for r in RULES},
        horizon_days=settings.horizon_days,
        locked=locked,
    )


def reminder_out(r: Reminder, *, by_hand: bool, locked: str | None = None) -> ReminderOut:
    """`by_hand` offers the link that adds one reminder to a calendar."""
    return ReminderOut(
        key=r.key,
        rule=r.rule,
        document_id=r.document_id,
        person_ids=list(r.person_ids),
        title=r.title,
        due=r.due,
        fire=r.fire,
        part=r.part,
        calendar_link=calendar_link(r) if by_hand else None,
        custom=r.custom,
        locked=locked,
    )


def add_reminder_routes(app: FastAPI, state: AppState) -> None:
    store = state.store
    owners = Owners(state)

    def today() -> date:
        return local_today(state.worker.clock)

    def by_hand() -> bool:
        """Not with the Google calendar connected: it holds every reminder already."""
        return not state.gcal.connected()

    def known(key: str) -> None:
        """A key is known when the list shows it now, it has a state, or it is a custom one."""
        if key in store.reminder_states():
            return
        if key in {custom_key(c.document_id, c.due, c.id) for c in store.custom_reminders()}:
            return
        if key in {r.key for r in reminders(store, today(), load_settings(store))}:
            return
        raise HTTPException(404, NO_REMINDER)

    @app.get("/v1/coming-up")
    def coming_up(
        days: Annotated[int | None, Query(ge=1, le=MAX_AHEAD_DAYS)] = None,
    ) -> ComingUpOut:
        settings = load_settings(store)
        if days is not None:
            settings = ReminderSettings(settings.leads, days)
        now = today()
        found, handled = scan(store, now, settings)
        link = by_hand()
        return ComingUpOut(
            reminders=[
                reminder_out(r, by_hand=link, locked=owners.paper(r.document_id)) for r in found
            ],
            count_due_now=sum(r.fire <= now for r in found),
            handled_documents=sorted(handled),
        )

    @app.post("/v1/reminders/{key}/done", status_code=204)
    def done(key: str) -> Response:
        known(key)
        store.set_reminder_state(key, "done", None)
        return Response(status_code=204)

    @app.post("/v1/reminders/{key}/snooze", status_code=204)
    def snooze(key: str, body: SnoozeIn) -> Response:
        known(key)
        now = today()
        if not now + timedelta(days=1) <= body.until <= now + timedelta(days=MAX_AHEAD_DAYS):
            raise HTTPException(422, BAD_SNOOZE)
        store.set_reminder_state(key, "snoozed", body.until)
        return Response(status_code=204)

    @app.delete("/v1/reminders/{key}/state", status_code=204)
    def clear_state(key: str) -> Response:
        known(key)
        store.clear_reminder_state(key)
        return Response(status_code=204)

    @app.post("/v1/reminders")
    def remind_me(body: RemindMeIn) -> RemindMeOut:
        why = owners.paper(body.document_id)
        if why is not None:
            raise NotYours(why)
        doc = store.document(body.document_id)
        if doc is None:
            raise HTTPException(404, NO_DOCUMENT)
        now = today()
        if not now <= body.due <= now + timedelta(days=MAX_AHEAD_DAYS):
            raise HTTPException(422, BAD_DUE)
        title = custom_title(doc)
        try:
            new_id, created = store.ensure_custom_reminder(doc.id, body.due, title)
        except sqlite3.IntegrityError:  # the document was removed since the check above
            raise HTTPException(404, NO_DOCUMENT) from None
        key = custom_key(doc.id, body.due, new_id)
        if not created:
            mark = store.reminder_states().get(key)
            if mark is not None and mark.state == "done":
                # Remove left the row with a done mark; asking again brings it back.
                store.clear_reminder_state(key)
                created = True
        people = tuple(person for person, _role in store.people_of(doc.id))
        made = reminder_out(
            Reminder(
                key,
                "custom",
                doc.id,
                people,
                title,
                body.due,
                body.due,
                None,
                True,
                True,
            ),
            by_hand=by_hand(),
        )
        return RemindMeOut(**made.model_dump(), id=new_id, created=created)

    @app.delete("/v1/reminders/custom/{reminder_id}", status_code=204)
    def remove_custom(reminder_id: int) -> Response:
        found = [c for c in store.custom_reminders() if c.id == reminder_id]
        if not found:
            raise HTTPException(404, NO_REMINDER)
        c = found[0]
        store.remove_custom_reminder(reminder_id)
        store.clear_reminder_state(custom_key(c.document_id, c.due, c.id))
        return Response(status_code=204)

    @app.get("/v1/settings/reminders", response_model_exclude_none=True)
    def get_settings() -> ReminderSettingsOut:
        return settings_out(load_settings(store), owners.said())

    @app.put("/v1/settings/reminders", response_model_exclude_none=True)
    def put_settings(body: ReminderSettingsIn) -> ReminderSettingsOut:
        """Replace the whole leads map: a rule left out goes back to its default, so the
        settings dialog sends every rule."""
        unknown = sorted(name for name in body.leads if name not in RULES_BY_NAME)
        if unknown:
            raise HTTPException(422, f"There is no reminder rule called {unknown[0]}.")
        stored = {name: [lead_text(x) for x in leads] for name, leads in body.leads.items()}
        store.set_setting(LEADS_KEY, json.dumps(stored))
        store.set_setting(HORIZON_KEY, str(body.horizon_days))
        return settings_out(load_settings(store), owners.said())
