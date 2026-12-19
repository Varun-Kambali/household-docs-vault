"""Web Push subscription and VAPID public key routes (Task 80).

Tailnet device sessions only: the Mac receives 409 and requests without a session receive 401
from `SignInGate` (or here on race). Endpoints and keys are never logged.
"""

from __future__ import annotations

from fastapi import FastAPI, Request, Response
from pydantic import BaseModel

from household_vault.access.gate import SIGN_IN
from household_vault.api.access import _detail
from household_vault.app_state import AppState
from household_vault.push.keys import public_key_b64
from household_vault.push.send import delete_subscription, save_subscription, validate_subscription

NO_PUSH_ON_MAC = "Turn on reminders on the phone that will get them."


class PushKeyOut(BaseModel):
    key: str


class PushKeysIn(BaseModel):
    p256dh: str
    auth: str


class PushSubscriptionIn(BaseModel):
    endpoint: str
    keys: PushKeysIn


def _require_tailnet_device(request: Request, state: AppState) -> str | Response:
    kind = getattr(request.state, "kind", None)
    login = getattr(request.state, "login", None)
    if kind == "mac":
        return _detail(409, NO_PUSH_ON_MAC)
    if kind != "tailnet" or not isinstance(login, str) or not login:
        return _detail(401, SIGN_IN)
    device_id = getattr(request.state, "device_id", "")
    if not isinstance(device_id, str) or not device_id:
        return _detail(401, SIGN_IN)
    if all(d.id != device_id for d in state.sessions.devices()):
        return _detail(401, SIGN_IN)
    return device_id


def add_push_routes(app: FastAPI, state: AppState) -> None:
    @app.get("/v1/push/key", response_model=PushKeyOut)
    def push_key(request: Request) -> Response | PushKeyOut:
        checked = _require_tailnet_device(request, state)
        if isinstance(checked, Response):
            return checked
        return PushKeyOut(key=public_key_b64(state.settings.push_key_path))

    @app.put("/v1/push/subscription", status_code=204)
    def put_push_subscription(body: PushSubscriptionIn, request: Request) -> Response:
        checked = _require_tailnet_device(request, state)
        if isinstance(checked, Response):
            return checked
        try:
            endpoint, keys = validate_subscription(body.endpoint, body.keys.p256dh, body.keys.auth)
        except ValueError as exc:
            return _detail(422, str(exc))
        try:
            save_subscription(state.store, checked, endpoint, keys, state.clock())
        except LookupError:
            return _detail(401, SIGN_IN)
        return Response(status_code=204)

    @app.delete("/v1/push/subscription", status_code=204)
    def delete_push_subscription(request: Request) -> Response:
        checked = _require_tailnet_device(request, state)
        if isinstance(checked, Response):
            return checked
        delete_subscription(state.store, checked)
        return Response(status_code=204)
