"""Which kind of request this is: made on the Mac itself, or arriving through `tailscale serve`.

What the real serve does (Tailscale 1.106.4; first measured in Task 63, completed on 2026-12-08
in the live check, scenario 25 in docs/testing/m4b-scenarios.md): it keeps the Host header as the
tailnet name, so a Host the client sets to a loopback name reaches the app unchanged. It adds
X-Forwarded-For, X-Forwarded-Host and X-Forwarded-Proto to every request it proxies, and for a
member's device also Tailscale-User-Login, Tailscale-User-Name, Tailscale-User-Profile-Pic and
Tailscale-Headers-Info. A request made straight to 127.0.0.1 has a loopback host and none of
these headers, so any `Tailscale-*` or forwarding header marks a request that came through serve.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Literal

RequestKind = Literal["mac", "tailnet"]

LOGIN_HEADER = "tailscale-user-login"
_LOOPBACK = ("localhost", "127.0.0.1", "[::1]", "::1")


def hostname(host: str) -> str:
    """The host part of a Host header, without its port, in lower case."""
    host = host.strip().lower()
    if host.startswith("["):
        return host[: host.find("]") + 1]
    return host.split(":", 1)[0]


def tailnet_login(headers: Mapping[str, str]) -> str | None:
    for name, value in headers.items():
        if name.lower() == LOGIN_HEADER:
            return value.strip() or None
    return None


def _came_through_serve(headers: Mapping[str, str]) -> bool:
    """True when a header only serve (or another proxy) adds is present: `Tailscale-*`,
    `X-Forwarded-*` or `Forwarded`, in any case."""
    for name in headers:
        lower = name.lower()
        if lower.startswith(("tailscale-", "x-forwarded-")) or lower == "forwarded":
            return True
    return False


def classify(host: str, headers: Mapping[str, str], ts_host: str | None) -> RequestKind | None:
    """`mac` or `tailnet`; None means refuse.

    A request is the Mac only when its host is a loopback name and it carries no `Tailscale-*`,
    `X-Forwarded-*` or `Forwarded` header. Any such header, even without a usable login, makes it
    a tailnet request;
    with no login it can never match a session, so it fails closed. Without a known tailnet name
    a request that carries a tailnet header cannot be checked, so it is refused."""
    name = hostname(host)
    login = tailnet_login(headers)
    tagged = _came_through_serve(headers)
    if tagged and ts_host is None:
        return None
    if name in _LOOPBACK:
        return "tailnet" if tagged else "mac"
    if ts_host is not None and name == ts_host.lower():
        return "tailnet" if login else None
    return None
