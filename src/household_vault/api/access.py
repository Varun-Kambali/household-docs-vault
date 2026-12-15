"""Sign-in and device routes (ADR 0029).

`POST /v1/session` is the one `/v1` route a phone can call without a session. A wrong password
and a missing one cost the same Argon2 work before they are answered, so the time says nothing
about whether a password is set. Nothing here logs a password, a session id or a tailnet login.
"""

from __future__ import annotations

import logging
import math
from collections.abc import Sequence
from datetime import UTC, datetime
from typing import Literal

from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator

from household_vault.access.gate import COOKIE, MAC_DEVICE, SIGN_IN
from household_vault.access.password import PASSWORD_KEY, burn_verify, verify_password
from household_vault.access.sessions import SESSION_DAYS, Device
from household_vault.app_state import AppState
from household_vault.db import RevealEntry

log = logging.getLogger(__name__)

WRONG_PASSWORD = "That is not the household password."
NO_PASSWORD_YET = "The household password has not been set yet. Set it at the Mac."
TOO_MANY = "Too many tries. Wait a moment, then try again."
NO_DEVICE = "That device is not known."
_NAME_MAX = 60

__all__ = ["NO_PASSWORD_YET", "SIGN_IN", "TOO_MANY", "WRONG_PASSWORD", "add_access_routes"]


class RevealOut(BaseModel):
    document_id: str
    title: str
    at: datetime


class DeviceOut(BaseModel):
    """A device as the list shows it. The tailnet login is never part of it."""

    id: str
    name: str
    platform: Literal["android", "iphone", "mac", "other"]
    last_used: datetime
    this_device: bool
    reveals: list[RevealOut] = []


class SessionOut(BaseModel):
    device: DeviceOut


class SessionStatusOut(BaseModel):
    kind: Literal["mac", "tailnet"]
    device: DeviceOut | None


class ServeCheckOut(BaseModel):
    state: Literal["ok", "missing", "no-tailscale"]


class SignInIn(BaseModel):
    password: str = Field(max_length=1024)


class RenameIn(BaseModel):
    name: str

    @field_validator("name")
    @classmethod
    def _plain(cls, value: str) -> str:
        value = " ".join(value.split())
        if not value or len(value) > _NAME_MAX:
            raise ValueError("a device name is 1 to 60 characters")
        return value


def _detail(status: int, message: str, **headers: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"detail": message}, headers=headers)


def _out(device: Device, this: str, reveals: Sequence[RevealEntry] = ()) -> DeviceOut:
    return DeviceOut(
        id=device.id,
        name=device.name,
        platform=device.platform,
        last_used=device.last_used_at,
        this_device=device.id == this,
        reveals=[RevealOut(document_id=r.document_id, title=r.title, at=r.at) for r in reveals],
    )


def from_the_mac(request: Request) -> bool:
    """True only when the sign-in gate classified this request as made on the Mac itself: a
    loopback host and no Tailscale identity header. Every Mac-only route asks this, never the Host
    header, which a phone can set to anything."""
    return getattr(request.state, "kind", None) == "mac"


def add_access_routes(app: FastAPI, state: AppState) -> None:
    def here(request: Request) -> str:
        return getattr(request.state, "device_id", "")

    @app.post("/v1/session", response_model=SessionOut)
    def sign_in(body: SignInIn, request: Request, response: Response) -> Response | SessionOut:
        kind = getattr(request.state, "kind", None)
        login = getattr(request.state, "login", None)
        if kind == "mac":  # the Mac needs no session, so none is made
            return SessionOut(
                device=DeviceOut(
                    id=MAC_DEVICE,
                    name="This Mac",
                    platform="mac",
                    last_used=datetime.now(UTC),
                    this_device=True,
                )
            )
        if kind != "tailnet" or login is None:  # the gate refuses these first
            return _detail(401, SIGN_IN)
        wait = state.throttle.reserve(login)  # counts this try now, before the slow verify
        if wait > 0:
            return _detail(429, TOO_MANY, **{"Retry-After": str(max(1, math.ceil(wait)))})
        stored = state.store.setting(PASSWORD_KEY)
        if stored is None:
            burn_verify(body.password)
            return _detail(503, NO_PASSWORD_YET)
        if not verify_password(stored, body.password):
            return _detail(403, WRONG_PASSWORD)
        state.throttle.succeeded(login)
        raw, session = state.sessions.create(login, request.headers.get("user-agent", ""))
        device = next(d for d in state.sessions.devices() if d.id == session.device_id)
        response.set_cookie(
            COOKIE,
            raw,
            max_age=SESSION_DAYS * 86400,
            path="/",
            secure=True,
            httponly=True,
            samesite="strict",
        )
        log.info("a device signed in: %s", device.platform)
        return SessionOut(device=_out(device, device.id))

    @app.get("/v1/session")
    def session_status(request: Request) -> SessionStatusOut:
        kind: Literal["mac", "tailnet"] = "mac" if from_the_mac(request) else "tailnet"
        this = here(request)
        mine = next((d for d in state.sessions.devices() if d.id == this), None)
        return SessionStatusOut(kind=kind, device=None if mine is None else _out(mine, this))

    @app.delete("/v1/session", status_code=204)
    def sign_out(request: Request) -> Response:
        raw = request.cookies.get(COOKIE)
        out = Response(status_code=204)
        if raw and getattr(request.state, "kind", None) == "tailnet":
            state.sessions.end(raw)
            out.delete_cookie(COOKIE, path="/", secure=True, httponly=True, samesite="strict")
        return out

    @app.get("/v1/devices")
    def devices(request: Request) -> list[DeviceOut]:
        this = here(request)
        return [
            _out(d, this, state.store.reveals_for_device(d.id)) for d in state.sessions.devices()
        ]

    @app.patch("/v1/devices/{device_id}", response_model=DeviceOut)
    def rename(device_id: str, body: RenameIn, request: Request) -> Response | DeviceOut:
        try:
            renamed = state.sessions.rename(device_id, body.name)
        except KeyError:
            return _detail(404, NO_DEVICE)
        return _out(renamed, here(request), state.store.reveals_for_device(device_id))

    @app.delete("/v1/devices/{device_id}", status_code=204)
    def end_device(device_id: str) -> Response:
        if all(d.id != device_id for d in state.sessions.devices()):
            return _detail(404, NO_DEVICE)
        state.sessions.end_device(device_id)
        return Response(status_code=204)

    @app.get("/v1/serve-check", response_model=ServeCheckOut)
    def serve_check(request: Request) -> Response | ServeCheckOut:
        if not from_the_mac(request):  # a phone is told nothing about how the Mac is set up
            return _detail(404, "Not found")
        return ServeCheckOut(state=state.serve.state)
