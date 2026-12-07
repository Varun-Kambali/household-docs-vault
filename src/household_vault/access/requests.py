"""Which kind of request this is: made on the Mac itself, or arriving through `tailscale serve`.

What the real serve does (measured in Task 63): it keeps the Host header as the tailnet name and
adds Tailscale-User-Login and Tailscale-User-Name, replacing any the client sent. A request made
straight to 127.0.0.1 has a loopback host and no identity headers.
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


def _has_tailscale_header(headers: Mapping[str, str]) -> bool:
    return any(name.lower().startswith("tailscale-") for name in headers)


def classify(host: str, headers: Mapping[str, str], ts_host: str | None) -> RequestKind | None:
    """`mac` or `tailnet`; None means refuse.

    A request is the Mac only when its host is a loopback name and it carries no `Tailscale-*`
    header at all. Any such header, even one without a usable login, makes it a tailnet request;
    with no login it can never match a session, so it fails closed. Without a known tailnet name
    a request that carries a tailnet header cannot be checked, so it is refused."""
    name = hostname(host)
    login = tailnet_login(headers)
    tagged = _has_tailscale_header(headers)
    if tagged and ts_host is None:
        return None
    if name in _LOOPBACK:
        return "tailnet" if tagged else "mac"
    if ts_host is not None and name == ts_host.lower():
        return "tailnet" if login else None
    return None
