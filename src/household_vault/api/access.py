"""Sign-in and device routes (ADR 0029).

`POST /v1/session` is the one `/v1` route a phone can call without a session. A wrong password
and a missing one cost the same Argon2 work before they are answered, so the time says nothing
about whether a password is set. Nothing here logs a password, a session id or a tailnet login.
"""

from __future__ import annotations

import logging
import math
from collections.abc import Collection, Sequence
from dataclasses import replace
from datetime import UTC, datetime
from typing import Literal

from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator

from household_vault.access.gate import COOKIE, MAC_DEVICE, SIGN_IN
from household_vault.access.links import CalendarLink, LinkKind
from household_vault.access.password import PASSWORD_KEY, burn_verify, verify_password
from household_vault.access.sessions import SESSION_DAYS, Device
from household_vault.access.who import ASKING
from household_vault.activity import Step
from household_vault.app_state import AppState
from household_vault.db import RevealEntry

log = logging.getLogger(__name__)

WRONG_PASSWORD = "That is not the household password."
NO_PASSWORD_YET = "The household password has not been set yet. Set it at the Mac."
TOO_MANY = "Too many tries. Wait a moment, then try again."
NO_DEVICE = "That device is not known."
NO_PERSON = "That person is not in the household."
NOT_THIS_PHONE = "Say whose phone it is on that phone, or on the Mac."
NO_LINK = "That calendar link is not known."
NO_LINK_ON_MAC = "Make a calendar link on the phone that will use it."
_NAME_MAX = 60

__all__ = ["NO_PASSWORD_YET", "SIGN_IN", "TOO_MANY", "WRONG_PASSWORD", "add_access_routes"]


class RevealOut(BaseModel):
    document_id: str
    title: str
    at: datetime


class CalendarLinkOut(BaseModel):
    """A calendar link on a device. Never holds the raw address or token."""

    token_hash: str
    kind: LinkKind
    created_at: datetime
    expires_at: datetime | None = None
    rings_at: datetime | None = None


class EarlierLinkOut(CalendarLinkOut):
    """An active calendar link whose device session has ended by expiry."""

    device_name: str


class CalendarLinkIn(BaseModel):
    kind: LinkKind


class CalendarLinkCreatedOut(BaseModel):
    """Returned once when a calendar link is created."""

    url: str
    link: CalendarLinkOut


class DeviceOut(BaseModel):
    """A device as the list shows it. The tailnet login is never part of it."""

    id: str
    name: str
    platform: Literal["android", "iphone", "mac", "other"]
    last_used: datetime
    this_device: bool
    person: str | None = None  # whose it is; None on the Mac and until it is said
    reveals: list[RevealOut] = []
    calendar_links: list[CalendarLinkOut] = []


class SessionOut(BaseModel):
    kind: Literal["mac", "tailnet"]
    device: DeviceOut


class SessionStatusOut(BaseModel):
    kind: Literal["mac", "tailnet"]
    device: DeviceOut | None
    password_set: bool


class ServeCheckOut(BaseModel):
    state: Literal["ok", "missing", "no-tailscale"]


class SignInIn(BaseModel):
    password: str = Field(max_length=1024)


class PersonOfIn(BaseModel):
    person: str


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


def refuse_password(state: AppState, request: Request, password: str) -> JSONResponse | None:
    """Check the household password for this request, on the same count as sign-ins. None when it
    is right; otherwise the answer to give."""
    login = getattr(request.state, "login", None) or MAC_DEVICE
    wait = state.throttle.reserve(login)  # counts this try now, before the slow verify
    if wait > 0:
        return _detail(429, TOO_MANY, **{"Retry-After": str(max(1, math.ceil(wait)))})
    stored = state.store.setting(PASSWORD_KEY)
    if stored is None:
        burn_verify(password)
        return _detail(503, NO_PASSWORD_YET)
    if not verify_password(stored, password):
        return _detail(403, WRONG_PASSWORD)
    state.throttle.succeeded(login)
    return None


def _link_out(link: CalendarLink) -> CalendarLinkOut:
    return CalendarLinkOut(
        token_hash=link.token_hash,
        kind=link.kind,
        created_at=link.created_at,
        expires_at=link.expires_at,
        rings_at=link.rings_at,
    )


def _out(
    device: Device,
    this: str,
    reveals: Sequence[RevealEntry] = (),
    links: Sequence[CalendarLink] = (),
    people: Collection[str] = (),
) -> DeviceOut:
    return DeviceOut(
        id=device.id,
        name=device.name,
        platform=device.platform,
        last_used=device.last_used_at,
        this_device=device.id == this,
        person=device.person if device.person in people else None,
        reveals=[RevealOut(document_id=r.document_id, title=r.title, at=r.at) for r in reveals],
        calendar_links=[_link_out(lnk) for lnk in links],
    )


def _request_host(request: Request) -> str:
    return (request.headers.get("host") or request.url.netloc).strip()


def from_the_mac(request: Request) -> bool:
    """True only when the sign-in gate classified this request as made on the Mac itself: a
    loopback host and no Tailscale identity header. Every Mac-only route asks this, never the Host
    header, which a phone can set to anything."""
    return getattr(request.state, "kind", None) == "mac"


def add_access_routes(app: FastAPI, state: AppState) -> None:
    def here(request: Request) -> str:
        return getattr(request.state, "device_id", "")

    def names() -> dict[str, str]:
        return {p.id: p.name for p in state.store.household().people}

    @app.post("/v1/session", response_model=SessionOut)
    def sign_in(body: SignInIn, request: Request, response: Response) -> Response | SessionOut:
        kind = getattr(request.state, "kind", None)
        login = getattr(request.state, "login", None)
        if kind == "mac":  # the Mac needs no session, so none is made
            return SessionOut(
                kind="mac",
                device=DeviceOut(
                    id=MAC_DEVICE,
                    name="This Mac",
                    platform="mac",
                    last_used=datetime.now(UTC),
                    this_device=True,
                ),
            )
        if kind != "tailnet" or login is None:  # the gate refuses these first
            return _detail(401, SIGN_IN)
        refused = refuse_password(state, request, body.password)
        if refused is not None:
            return refused
        raw, session = state.sessions.create(login, request.headers.get("user-agent", ""))
        device = next((d for d in state.sessions.devices() if d.id == session.device_id), None)
        if device is None:  # a new household password signed every device out just now
            return _detail(401, SIGN_IN)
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
        return SessionOut(kind="tailnet", device=_out(device, device.id))

    @app.get("/v1/session")
    def session_status(request: Request) -> SessionStatusOut:
        kind: Literal["mac", "tailnet"] = "mac" if from_the_mac(request) else "tailnet"
        this = here(request)
        mine = next((d for d in state.sessions.devices() if d.id == this), None)
        return SessionStatusOut(
            kind=kind,
            device=None if mine is None else _out(mine, this, people=names()),
            password_set=state.store.setting(PASSWORD_KEY) is not None,
        )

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
        this, people = here(request), names()
        return [
            _out(
                d,
                this,
                state.store.reveals_for_device(d.id),
                state.links.of_device(d.id),
                people,
            )
            for d in state.sessions.devices()
        ]

    @app.patch("/v1/devices/{device_id}", response_model=DeviceOut)
    def rename(device_id: str, body: RenameIn, request: Request) -> Response | DeviceOut:
        try:
            renamed = state.sessions.rename(device_id, body.name)
        except KeyError:
            return _detail(404, NO_DEVICE)
        return _out(
            renamed,
            here(request),
            state.store.reveals_for_device(device_id),
            state.links.of_device(device_id),
            names(),
        )

    @app.put("/v1/devices/{device_id}/person", response_model=DeviceOut)
    def whose(device_id: str, body: PersonOfIn, request: Request) -> Response | DeviceOut:
        """Say whose phone it is: a phone for itself, the Mac for any. Activity keeps each change,
        so a paper changed under the wrong name can be traced."""
        if not from_the_mac(request) and device_id != here(request):
            return _detail(403, NOT_THIS_PHONE)
        people = names()
        if body.person not in people:
            return _detail(422, NO_PERSON)
        with state.store.transaction():
            try:
                before = state.sessions.belongs_to(device_id, body.person)
            except KeyError:
                return _detail(404, NO_DEVICE)
            if before.person != body.person:
                said = f"{before.name} is now {people[body.person]}'s phone."
                if before.person in people:
                    said += f" It was {people[before.person]}'s."
                who = ASKING.get()  # the phone is known, not which of the two held it just now
                ASKING.set(who and replace(who, name=None))
                state.activity.record(None, Step.phone, "whose_phone", said)
        state.activity.backfill_csv()
        return _out(
            replace(before, person=body.person),
            here(request),
            state.store.reveals_for_device(device_id),
            state.links.of_device(device_id),
            people,
        )

    @app.delete("/v1/devices/{device_id}", status_code=204)
    def end_device(device_id: str) -> Response:
        if all(d.id != device_id for d in state.sessions.devices()):
            return _detail(404, NO_DEVICE)
        state.sessions.end_device(device_id)
        return Response(status_code=204)

    @app.post("/v1/calendar-links", response_model=CalendarLinkCreatedOut)
    def make_calendar_link(
        body: CalendarLinkIn, request: Request, response: Response
    ) -> Response | CalendarLinkCreatedOut:
        kind = getattr(request.state, "kind", None)
        login = getattr(request.state, "login", None)
        if kind == "mac":
            return _detail(409, NO_LINK_ON_MAC)
        if kind != "tailnet" or not isinstance(login, str) or not login:
            return _detail(401, SIGN_IN)
        device_id = here(request)
        device = next((d for d in state.sessions.devices() if d.id == device_id), None)
        if not device_id or device is None:
            return _detail(401, SIGN_IN)
        try:
            raw, created = state.links.make(device_id, login, body.kind, device.name)
        except LookupError:
            return _detail(401, SIGN_IN)
        response.headers["Cache-Control"] = "no-store"
        response.headers["Pragma"] = "no-cache"
        return CalendarLinkCreatedOut(
            url=f"https://{state.tailnet_host or _request_host(request)}/cal/{raw}.ics",
            link=_link_out(created),
        )

    @app.get("/v1/calendar-links/earlier", response_model=list[EarlierLinkOut])
    def earlier_calendar_links() -> list[EarlierLinkOut]:
        return [
            EarlierLinkOut(
                token_hash=lnk.token_hash,
                kind=lnk.kind,
                created_at=lnk.created_at,
                expires_at=lnk.expires_at,
                rings_at=lnk.rings_at,
                device_name=lnk.device_name,
            )
            for lnk in state.links.earlier()
        ]

    @app.delete("/v1/calendar-links/{token_hash}", status_code=204)
    def cancel_calendar_link(token_hash: str) -> Response:
        if not state.links.cancel(token_hash):
            return _detail(404, NO_LINK)
        return Response(status_code=204)

    @app.get("/v1/serve-check", response_model=ServeCheckOut)
    def serve_check(request: Request) -> Response | ServeCheckOut:
        if not from_the_mac(request):  # a phone is told nothing about how the Mac is set up
            return _detail(404, "Not found")
        return ServeCheckOut(state=state.serve.state)
