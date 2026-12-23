"""The sign-in gate: a request that came through `tailscale serve` needs a session for `/v1/*`.

A request made on the Mac itself needs none. The page, its files and `/healthz` are public, so a
phone can load the sign-in screen. The gate sits inside the host check and outside the origin
check (ADR 0029), so a name that is not ours is refused as such and never answered 401.
"""

from __future__ import annotations

import json
from typing import TYPE_CHECKING

from starlette.concurrency import run_in_threadpool
from starlette.datastructures import Headers
from starlette.requests import cookie_parser
from starlette.types import ASGIApp, Receive, Scope, Send

from household_vault.access.requests import classify, tailnet_login
from household_vault.access.who import ASKING, MAC, Who

if TYPE_CHECKING:
    from household_vault.app_state import AppState

COOKIE = "__Host-arca_session"
SIGN_IN = "Sign in to use Arca."
MAC_DEVICE = "mac"  # the device id of a request made on the Mac itself


def _is_sign_in(scope: Scope) -> bool:
    return bool(scope["method"] == "POST" and scope["path"] == "/v1/session")


def _is_api(path: str) -> bool:
    return path == "/v1" or path.startswith("/v1/")


class SignInGate:
    """A request that is not the Mac, or that cannot be classified, needs a session on `/v1/*`."""

    def __init__(self, app: ASGIApp, state: AppState) -> None:
        self.app = app
        self.state = state

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = Headers(scope=scope)  # the first of a repeated header, as everywhere else
        kind = classify(headers.get("host", ""), headers, self.state.tailnet_host)
        mine = scope.setdefault("state", {})
        mine["kind"] = kind
        mine["login"] = tailnet_login(headers)
        who: Who | None = None
        if kind == "mac":
            mine["device_id"] = MAC_DEVICE
            who = MAC
        elif _is_api(scope["path"]) and (kind is None or not _is_sign_in(scope)):
            # HTTP/2 may split the cookies over several headers.
            raw = cookie_parser("; ".join(headers.getlist("cookie"))).get(COOKIE, "")
            session = None
            if kind == "tailnet" and raw and mine["login"]:
                session = await run_in_threadpool(self.state.sessions.find, raw, mine["login"])
            if session is None:
                await _unauthorised(send)
                return
            mine["device_id"] = session.device_id
            who = await run_in_threadpool(self._holder, session.device_id)
        asking = ASKING.set(who)
        try:
            await self.app(scope, receive, send)
        finally:
            ASKING.reset(asking)

    def _holder(self, device_id: str) -> Who | None:
        """The phone and the person who said it is theirs, while they are in the household."""
        device = self.state.sessions.device(device_id)
        if device is None:  # signed out a moment ago
            return None
        people = self.state.store.household().people if device.person else []
        person = next((p for p in people if p.id == device.person), None)
        if person is None:
            return Who(device.name, device_id=device.id)
        return Who(device.name, person.id, person.name, device_id=device.id)


async def _unauthorised(send: Send) -> None:
    body = json.dumps({"detail": SIGN_IN}).encode()
    await send(
        {
            "type": "http.response.start",
            "status": 401,
            "headers": [
                (b"content-type", b"application/json"),
                (b"content-length", str(len(body)).encode()),
            ],
        }
    )
    await send({"type": "http.response.body", "body": body})
