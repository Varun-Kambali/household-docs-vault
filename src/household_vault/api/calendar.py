"""Private calendar subscription route outside `/v1` and the session gate.

Phone calendar apps cannot carry the browser session cookie, so `/cal/{token}.ics` sits outside
`/v1` and checks the token's hash against the Tailscale login (or Mac loopback classification)
set by `SignInGate`. Every failure answers 404 with one fixed body.
"""

from __future__ import annotations

from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse

from household_vault.app_state import AppState
from household_vault.reminders.feed import alarm_test_ics, empty_feed_ics


def _not_found() -> JSONResponse:
    return JSONResponse(
        status_code=404,
        content={"detail": "Not found."},
        headers={"Cache-Control": "no-store"},
    )


def add_calendar_routes(app: FastAPI, state: AppState) -> None:
    @app.get("/cal/{token}.ics")
    def calendar_feed(token: str, request: Request) -> Response:
        kind = getattr(request.state, "kind", None)
        login = getattr(request.state, "login", None)
        if kind == "mac":
            caller_login: str | None = None
        elif kind == "tailnet" and isinstance(login, str) and login:
            caller_login = login
        else:
            return _not_found()
        link = state.links.find(token, caller_login)
        if link is None:
            return _not_found()
        body = (
            alarm_test_ics(link.created_at, uid=link.token_hash)
            if link.kind == "alarm-test"
            else empty_feed_ics()
        )
        return Response(
            content=body,
            media_type="text/calendar; charset=utf-8",
            headers={"Cache-Control": "no-store"},
        )
