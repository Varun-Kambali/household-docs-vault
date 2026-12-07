"""This Mac's own tailnet name, from `tailscale status --json` (`Self.DNSName`)."""

from __future__ import annotations

import json
import subprocess

from household_vault.agent import Result, Runner

_TIMEOUT_SECONDS = 10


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
