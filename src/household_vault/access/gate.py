"""The sign-in gate: a request that came through `tailscale serve` needs a session for `/v1/*`.

A request made on the Mac itself needs none. The page, its files and `/healthz` are public, so a
phone can load the sign-in screen. The gate sits inside the host check and outside the origin
check (ADR 0029), so a name that is not ours is refused as such and never answered 401.
"""

from __future__ import annotations

import json
from typing import TYPE_CHECKING

from starlette.concurrency import run_in_threadpool
from starlette.requests import cookie_parser
from starlette.types import ASGIApp, Receive, Scope, Send

from household_vault.access.requests import classify, tailnet_login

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
    """`strict` is on whenever the host check is on. Off, an unknown host cannot be classified
    (the stand-in reader on all addresses, tests only): it is let through and is never "mac"."""

    def __init__(self, app: ASGIApp, state: AppState, strict: bool = True) -> None:
        self.app = app
        self.state = state
        self.strict = strict

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope["headers"]}
        kind = classify(headers.get("host", ""), headers, self.state.tailnet_host)
        mine = scope.setdefault("state", {})
        mine["kind"] = kind
        mine["login"] = tailnet_login(headers)
        if kind == "mac" or (kind is None and not self.strict):
            # Not strict means no host check, so an unknown name cannot be classified (tests with
            # the stand-in reader on all addresses): it is let through, but it is never "mac".
            mine["device_id"] = MAC_DEVICE
        elif _is_api(scope["path"]) and (kind is None or not _is_sign_in(scope)):
            raw = cookie_parser(headers.get("cookie", "")).get(COOKIE, "")
            session = None
            if kind == "tailnet" and raw:
                session = await run_in_threadpool(self.state.sessions.find, raw, mine["login"])
            if session is None:
                await _unauthorised(send)
                return
            mine["device_id"] = session.device_id
        await self.app(scope, receive, send)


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
