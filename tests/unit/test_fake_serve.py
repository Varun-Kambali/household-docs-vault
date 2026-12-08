"""scripts/fake_serve.py: the stand-in for `tailscale serve` that the phone scenario tests use.

The forwarding logic is tested without TLS (an ASGI echo app behind the proxy app); starting TLS
is left to the Playwright run, which needs it."""

from __future__ import annotations

import asyncio
import importlib.util
import json
import sys
from pathlib import Path

import httpx

from household_vault.access.requests import classify

_SPEC = importlib.util.spec_from_file_location(
    "fake_serve", Path(__file__).resolve().parents[2] / "scripts" / "fake_serve.py"
)
assert _SPEC is not None and _SPEC.loader is not None
fake_serve = importlib.util.module_from_spec(_SPEC)
sys.modules["fake_serve"] = fake_serve
_SPEC.loader.exec_module(fake_serve)

TS_HOST = "vault.test.ts.net"
LOGIN = "tester@example.com"


async def echo_app(scope, receive, send):  # type: ignore[no-untyped-def]
    """Answers with the Host header and the headers it received, as JSON."""
    headers = [(k.decode().lower(), v.decode()) for k, v in scope["headers"]]
    body = json.dumps(
        {"host": dict(headers).get("host"), "headers": headers, "path": scope["path"]}
    ).encode()
    await send(
        {"type": "http.response.start", "status": 200, "headers": [(b"content-type", b"text/json")]}
    )
    await send({"type": "http.response.body", "body": body})


async def through_serve(headers: dict[str, str] | None = None) -> dict[str, object]:
    upstream = httpx.AsyncClient(
        transport=httpx.ASGITransport(app=echo_app), base_url="http://dev-app"
    )
    app = fake_serve.make_app(upstream, login=LOGIN)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url=f"https://{TS_HOST}"
    ) as client:
        response = await client.get("/v1/ping", headers=headers)
    await upstream.aclose()
    assert response.status_code == 200
    seen: dict[str, object] = response.json()
    return seen


def test_forwards_host_and_sets_the_identity_header() -> None:
    seen = asyncio.run(through_serve())
    headers = dict(seen["headers"])  # type: ignore[call-overload]
    assert seen["host"] == TS_HOST
    assert seen["path"] == "/v1/ping"
    assert headers["tailscale-user-login"] == LOGIN
    assert "tailscale-user-name" in headers
    assert classify(TS_HOST, headers, TS_HOST) == "tailnet"


def test_overwrites_a_client_identity_header() -> None:
    seen = asyncio.run(through_serve({"Tailscale-User-Login": "forged@example.com"}))
    logins = [v for k, v in seen["headers"] if k == "tailscale-user-login"]  # type: ignore[attr-defined]
    assert logins == [LOGIN]


def test_strips_every_client_tailscale_header() -> None:
    seen = asyncio.run(through_serve({"Tailscale-Foo": "x", "tailscale-user-name": "Forged"}))
    names = [k for k, _ in seen["headers"]]  # type: ignore[attr-defined]
    assert "tailscale-foo" not in names
    values = [v for k, v in seen["headers"] if k == "tailscale-user-name"]  # type: ignore[attr-defined]
    assert "Forged" not in values
    assert names.count("tailscale-user-name") == 1


def test_adds_the_forwarding_headers_serve_adds() -> None:
    seen = asyncio.run(through_serve({"X-Forwarded-For": "6.6.6.6", "forwarded": "for=6.6.6.6"}))
    headers = seen["headers"]
    names = [k for k, _ in headers]  # type: ignore[attr-defined]
    assert names.count("x-forwarded-for") == 1
    assert names.count("x-forwarded-host") == 1
    assert names.count("x-forwarded-proto") == 1
    assert "forwarded" not in names
    values = dict(headers)  # type: ignore[call-overload]
    assert values["x-forwarded-for"] != "6.6.6.6"
    assert values["x-forwarded-host"] == TS_HOST
    assert values["x-forwarded-proto"] == "https"
