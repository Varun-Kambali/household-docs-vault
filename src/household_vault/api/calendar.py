"""Private calendar subscription route outside `/v1` and the session gate, and the state of the
Google calendar under `/v1`.

Phone calendar apps cannot carry the browser session cookie, so `/cal/{token}.ics` sits outside
`/v1` and checks the token's hash against the Tailscale login (or Mac loopback classification)
set by `SignInGate`. Every failure answers 404 with one fixed body.
"""

from __future__ import annotations

import json
from datetime import datetime
from typing import Literal

from fastapi import FastAPI, Request, Response
from pydantic import BaseModel

from household_vault.app_state import AppState
from household_vault.periods import local_today
from household_vault.reminders.compute import (
    MAX_HORIZON,
    ReminderSettings,
    load_settings,
    reminders,
)
from household_vault.reminders.feed import alarm_test_ics, feed_ics

_NOT_FOUND_BODY = json.dumps({"detail": "Not found."}).encode()


class GoogleCalendarOut(BaseModel):
    """Never the script's address or its secret, and `problem` is one of a fixed set of words."""

    state: Literal["off", "waiting", "ok", "failed"]
    last_ok: datetime | None
    problem: str | None


def _not_found(head: bool) -> Response:
    return Response(
        status_code=404,
        content=b"" if head else _NOT_FOUND_BODY,
        media_type="application/json",
        headers={"Cache-Control": "no-store", "Content-Length": str(len(_NOT_FOUND_BODY))},
    )


def add_calendar_routes(app: FastAPI, state: AppState) -> None:
    def serve(token: str, request: Request) -> Response:
        head = request.method == "HEAD"
        kind = getattr(request.state, "kind", None)
        login = getattr(request.state, "login", None)
        if kind == "mac":
            caller_login: str | None = None
        elif kind == "tailnet" and isinstance(login, str) and login:
            caller_login = login
        else:
            return _not_found(head)
        link = state.links.find(token, caller_login)
        if link is None:
            return _not_found(head)
        if link.kind == "alarm-test":
            body = alarm_test_ics(link.created_at, token_hash=link.token_hash)
        else:
            now = state.worker.clock()
            today = local_today(now)
            settings = load_settings(state.store)
            found = reminders(state.store, today, ReminderSettings(settings.leads, MAX_HORIZON))
            body = feed_ics(
                found, today, now, window_days=MAX_HORIZON, alarm=True, settings=settings
            )
        encoded = body.encode("utf-8")
        return Response(
            content=b"" if head else encoded,
            media_type="text/calendar; charset=utf-8",
            headers={"Cache-Control": "no-store", "Content-Length": str(len(encoded))},
        )

    @app.get("/cal/{token}.ics")
    def calendar_feed(token: str, request: Request) -> Response:
        return serve(token, request)

    @app.head("/cal/{token}.ics")
    def calendar_feed_head(token: str, request: Request) -> Response:
        return serve(token, request)

    @app.get("/v1/google-calendar")
    def google_calendar() -> GoogleCalendarOut:
        found = state.gcal.status()
        return GoogleCalendarOut(state=found.state, last_ok=found.last_ok, problem=found.problem)
