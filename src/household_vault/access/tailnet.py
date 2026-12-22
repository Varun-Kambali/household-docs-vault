"""This Mac's own tailnet name, from `tailscale status --json` (`Self.DNSName`), and the check
that `tailscale serve` still points at this app (`tailscale serve status --json`)."""

from __future__ import annotations

import json
import logging
import os
import shutil
import subprocess
import threading
from collections.abc import Callable
from datetime import datetime, timedelta
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from household_vault.agent import Result, Runner
from household_vault.config import Settings

log = logging.getLogger(__name__)

ServeState = Literal["ok", "missing", "no-tailscale"]
CHECK_EVERY = timedelta(minutes=10)
_LOOPBACK = frozenset({"127.0.0.1", "localhost", "::1"})

_TIMEOUT_SECONDS = 10


# Where the macOS install puts the command, from Tailscale's docs (tailscale.com/docs/reference/
# tailscale-cli: the standalone app's CLI integration writes /usr/local/bin/tailscale, and the App
# Store app bundles it inside the app; the Jamf page names /opt/homebrew/bin and /usr/local/bin as
# the Homebrew locations). launchd gives an agent a minimal PATH that holds none of them.
KNOWN_LOCATIONS = (
    "/usr/local/bin/tailscale",
    "/opt/homebrew/bin/tailscale",
    "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
)


def _is_runnable(path: str) -> bool:
    return os.path.isfile(path) and os.access(path, os.X_OK)


def find_tailscale(
    configured: Path | str | None,
    which: Callable[[str], str | None] = shutil.which,
    runnable: Callable[[str], bool] = _is_runnable,
) -> str:
    """The tailscale command to run: the configured one, else the one on PATH, else the first
    known install location that exists. When nothing is found the bare name is returned, which
    fails to start and so reads as `no-tailscale`, as before."""
    if configured:
        return str(configured)
    found = which("tailscale")
    if found:
        return found
    return next((p for p in KNOWN_LOCATIONS if runnable(p)), "tailscale")


def run_tailscale(argv: list[str]) -> Result:
    """The one place the tailscale command starts. A missing command or a hang is a failure."""
    try:
        done = subprocess.run(
            argv, capture_output=True, text=True, check=False, timeout=_TIMEOUT_SECONDS
        )
    except (OSError, subprocess.SubprocessError):
        return Result(1, "")
    return Result(done.returncode, done.stdout.strip())


def tailnet_host(run: Runner, cli: str = "tailscale") -> str | None:
    """The name phones use to reach this Mac, without the trailing dot; None when unknown."""
    try:
        done = run([cli, "status", "--json"])
        if done.returncode != 0:
            return None
        name = json.loads(done.output)["Self"]["DNSName"]
    except (OSError, ValueError, KeyError, TypeError):
        return None
    if not isinstance(name, str):
        return None
    return name.strip().rstrip(".").lower() or None


def configured_host(settings: Settings) -> str | None:
    """The tailnet name from the settings, else looked up when the real reader is on (commands)."""
    if settings.ts_host:
        return settings.ts_host.strip().rstrip(".").lower()
    if settings.reader != "mac":
        return None
    return tailnet_host(run_tailscale, find_tailscale(settings.tailscale_cli))


def _proxies_to(target: object, port: int) -> bool:
    """True when a handler's `Proxy` forwards to this app's loopback port. The CLI writes
    "http://127.0.0.1:8710", and the config also allows "localhost:8710" or a bare "8710"."""
    if not isinstance(target, str) or not target.strip():
        return False
    text = target.strip()
    if text.isdigit():
        return int(text) == port
    try:
        parts = urlsplit(text if "//" in text else f"//{text}")
        return parts.hostname in _LOOPBACK and parts.port == port
    except ValueError:
        return False


def serve_check(run: Runner, port: int, cli: str = "tailscale") -> ServeState:
    """`ok` only when a web handler proxies to this app's loopback port. Anything else that
    parses is `missing`; a missing command, a hang, a failure or unreadable output is
    `no-tailscale`. The shape is ipn.ServeConfig: `Web` maps "name:port" to `Handlers` by mount
    point, each handler with a `Proxy` (tailscale/tailscale, ipn/serve.go)."""
    try:
        done = run([cli, "serve", "status", "--json"])
        if done.returncode != 0:
            return "no-tailscale"
        config = json.loads(done.output)
    except (OSError, ValueError, subprocess.SubprocessError):
        return "no-tailscale"
    web = config.get("Web") if isinstance(config, dict) else None
    for site in web.values() if isinstance(web, dict) else ():
        handlers = site.get("Handlers") if isinstance(site, dict) else None
        for handler in handlers.values() if isinstance(handlers, dict) else ():
            if isinstance(handler, dict) and _proxies_to(handler.get("Proxy"), port):
                return "ok"
    return "missing"


class ServeWatch:
    """The latest serve check, kept for the route. The worker calls `tick` on every pass; the
    command runs at the first tick and then every ten minutes. Until the first check the state
    is `no-tailscale`, which shows no warning."""

    def __init__(self, run: Runner, port: int, cli: str = "tailscale") -> None:
        self._run, self._port, self._cli = run, port, cli
        self._lock = threading.Lock()
        self._last: datetime | None = None
        self.state: ServeState = "no-tailscale"

    def tick(self, now: datetime) -> None:
        with self._lock:
            if self._last is not None and now - self._last < CHECK_EVERY:
                return
            self._last = now
        try:
            found = serve_check(self._run, self._port, self._cli)
        except Exception as exc:  # the worker stays alive; the type is all that is logged
            log.warning("the serve check failed: %s", type(exc).__name__)
            found = "no-tailscale"
        self.state = found
