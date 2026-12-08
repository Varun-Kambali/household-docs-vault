"""The launch agent: starts `vault run --app` when Varun logs in, so reminders and the nightly
backup run without a terminal. Only `vault agent install` writes the plist, and only into the
home it is given; every launchctl call goes through one injected runner.

launchd has a minimal PATH, so the plist holds the absolute path to `uv` (found when you
install) and the checkout to run from. The plist is built with `plistlib`, never by formatting
text. `KeepAlive` is off: a crash shows in the logs instead of looping.
"""

from __future__ import annotations

import os
import plistlib
import re
import shutil
import subprocess
import tempfile
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from pydantic import ValidationError

from household_vault import config, people

LABEL = "local.household-docs-vault"
IO_ERROR = 5
BOOTSTRAP_TRIES = 3
BOOTSTRAP_WAIT = 1.0


class AgentError(Exception):
    """Something the owner can fix; the message says what."""


@dataclass(frozen=True)
class Result:
    returncode: int
    output: str


Runner = Callable[[list[str]], Result]


def run_command(argv: list[str]) -> Result:
    """The one place a real process starts."""
    done = subprocess.run(argv, capture_output=True, text=True, check=False)
    return Result(done.returncode, (done.stdout + done.stderr).strip())


def default_checkout() -> Path:
    """The folder that holds `pyproject.toml`, found from this file (`src/household_vault`)."""
    return Path(__file__).resolve().parents[2]


def plist_path(home: Path) -> Path:
    return home / "Library" / "LaunchAgents" / f"{LABEL}.plist"


def log_dir(home: Path) -> Path:
    """The app's own log folder (`config.load_settings(app=True).log_dir`), so the output of the
    agent's process sits where the leak scan reads and where the app writes its redacted log."""
    return home / "Library" / "Application Support" / "household-vault" / "logs"


def plist(uv: Path, checkout: Path, home: Path) -> str:
    logs = log_dir(home)
    data = {
        "Label": LABEL,
        "ProgramArguments": [str(uv), "run", "--directory", str(checkout), "vault", "run", "--app"],
        "WorkingDirectory": str(checkout),
        "RunAtLoad": True,
        "KeepAlive": False,
        "StandardOutPath": str(logs / "out.log"),
        "StandardErrorPath": str(logs / "error.log"),
    }
    return plistlib.dumps(data).decode()


README = 'the README section "Set up the app on your Mac"'


def check_app_setup(config_dir: Path) -> None:
    """Load the app settings and the household the way `vault run --app` will, so a login that
    would fail is refused at install. Reads only `config_dir` and the vault folder it names."""
    config_file = config_dir / "config.toml"
    household_file = config_dir / "household.json"
    try:
        settings = config.load_settings(app=True, env={}, config_dir=config_dir)
    except config.ConfigError as exc:
        if not config_file.is_file():
            raise AgentError(
                f"{config_file} is missing; create it as described in {README}"
            ) from None
        key = "vault_root" if "vault_root" in str(exc) else "a setting"
        raise AgentError(
            f"{config_file} is not valid ({key}: {str(exc).splitlines()[0]}); "
            f"fix it as described in {README}"
        ) from None
    if not settings.vault_root.is_dir():
        raise AgentError(
            f"vault_root in {config_file} ({settings.vault_root}) is not an existing folder; "
            f"point it at your vault folder as described in {README}"
        )
    if not household_file.is_file():
        raise AgentError(f"{household_file} is missing; create it as described in {README}")
    try:
        people.load_household(household_file)
    except (ValidationError, OSError, ValueError) as exc:
        raise AgentError(
            f"{household_file} is not a valid household file ({type(exc).__name__}); "
            f"fix it as described in {README}"
        ) from None


def _domain(uid: int) -> str:
    return f"gui/{uid}"


def _print(runner: Runner, uid: int) -> Result:
    return runner(["launchctl", "print", f"{_domain(uid)}/{LABEL}"])


def _loaded(runner: Runner, uid: int) -> bool:
    return _print(runner, uid).returncode == 0


def install(
    home: Path,
    uv: Path | None,
    checkout: Path,
    runner: Runner | None = None,
    uid: int | None = None,
    sleep: Callable[[float], None] = time.sleep,
    config_dir: Path | None = None,
) -> Path:
    runner = runner or run_command
    uid = os.getuid() if uid is None else uid
    if uv is None:
        raise AgentError("uv was not found on PATH; install uv first (https://docs.astral.sh/uv/)")
    if not (checkout / "pyproject.toml").is_file():
        raise AgentError(f"{checkout} is not a checkout of the project (no pyproject.toml)")
    if ".worktrees" in checkout.parts:
        raise AgentError(
            f"{checkout} is a git worktree, which is deleted when its branch is done; "
            "run `vault agent install` from the main checkout instead"
        )
    check_app_setup(config_dir or log_dir(home).parent)
    path = plist_path(home)
    logs = log_dir(home)
    logs.mkdir(parents=True, exist_ok=True)
    logs.chmod(0o700)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp = tempfile.mkstemp(dir=path.parent, prefix=".agent-", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(plist(uv, checkout, home))
        os.chmod(temp, 0o644)
        os.replace(temp, path)
    except BaseException:
        Path(temp).unlink(missing_ok=True)
        raise
    if _loaded(runner, uid):
        runner(["launchctl", "bootout", f"{_domain(uid)}/{LABEL}"])
    for attempt in range(BOOTSTRAP_TRIES):
        done = runner(["launchctl", "bootstrap", _domain(uid), str(path)])
        # Right after bootout, some macOS versions answer exit 5 (I/O error); wait and retry.
        if done.returncode != IO_ERROR or attempt == BOOTSTRAP_TRIES - 1:
            break
        sleep(BOOTSTRAP_WAIT)
    if done.returncode != 0:
        raise AgentError(f"launchctl could not load the agent: {done.output or done.returncode}")
    return path


def uninstall(home: Path, runner: Runner | None = None, uid: int | None = None) -> None:
    runner = runner or run_command
    uid = os.getuid() if uid is None else uid
    runner(["launchctl", "bootout", f"{_domain(uid)}/{LABEL}"])  # "not loaded" is fine
    plist_path(home).unlink(missing_ok=True)


def restart(runner: Runner | None = None, uid: int | None = None) -> None:
    """Stop and start the app again at once (`launchctl kickstart -k`): a new password or a new
    build takes effect without a login."""
    runner = runner or run_command
    uid = os.getuid() if uid is None else uid
    done = runner(["launchctl", "kickstart", "-k", f"{_domain(uid)}/{LABEL}"])
    if done.returncode != 0:
        raise AgentError(
            "launchctl could not restart the agent; if it is not installed, "
            f"run `vault agent install` first ({done.output or done.returncode})"
        )


STALE_BUILD = (
    "The web app was built before the latest change to it. "
    + "Run `make web-build`, then restart again."
)


def web_build_time(checkout: Path) -> int | None:
    """When `web/dist/index.html` was last written, or None when there is no build."""
    try:
        return int((checkout / "web" / "dist" / "index.html").stat().st_mtime)
    except OSError:
        return None


_SOURCE_DIRS = ("src", "public")
_SOURCE_FILES = ("index.html", "vite.config.ts", "package.json", "package-lock.json")


def web_source_time(checkout: Path) -> int | None:
    """The newest modification time among the files the web build reads: everything under
    `web/src` and `web/public`, plus `web/index.html`, `vite.config.ts`, `package.json` and
    `package-lock.json`. A pull or checkout writes a changed file with the current time, so this
    also catches a build made after a merge but before the pull. `node_modules` and `dist` are
    never read. None when none of them exist."""
    web = checkout / "web"
    newest: float | None = None
    paths: list[Path] = [web / name for name in _SOURCE_FILES]
    for folder in _SOURCE_DIRS:
        root = web / folder
        if root.is_dir():
            paths.extend(p for p in root.rglob("*") if p.is_file())
    for path in paths:
        try:
            mtime = path.stat().st_mtime
        except OSError:
            continue  # a missing source path is skipped
        if newest is None or mtime > newest:
            newest = mtime
    return None if newest is None else int(newest)


def running_checkout(home: Path) -> Path:
    """The checkout the installed agent runs from (the plist's `WorkingDirectory`), or the one
    this code is in when there is no plist or no such key."""
    try:
        with plist_path(home).open("rb") as handle:
            data = plistlib.load(handle)
    except Exception:  # a bad plist (ExpatError and others) never stops a restart
        return default_checkout()
    value = data.get("WorkingDirectory") if isinstance(data, dict) else None
    return Path(value) if isinstance(value, str) and value else default_checkout()


def stale_build_warning(built: int | None, newest_source: int | None) -> str | None:
    """A line to print when the web build is missing or older than the files it is built from.
    Nothing when there is a build and no source file to compare it with."""
    if built is None or (newest_source is not None and built < newest_source):
        return STALE_BUILD
    return None


_STATE = re.compile(r"^\s*state = (.+?)\s*$", re.MULTILINE)
_EXIT = re.compile(r"^\s*last exit code = (-?\d+)\s*$", re.MULTILINE)


def status(home: Path, runner: Runner | None = None, uid: int | None = None) -> str:
    """ "running", "not loaded", or "not running (last exit N), see <log>". `launchctl print`
    succeeds for any loaded service, so the answer comes from its `state =` line: a crash at
    login leaves the agent loaded with no app behind it."""
    runner = runner or run_command
    uid = os.getuid() if uid is None else uid
    printed = _print(runner, uid)
    if printed.returncode != 0:
        first = "not loaded"
    else:
        state, code = _STATE.search(printed.output), _EXIT.search(printed.output)
        if state is not None and state[1] == "running":
            first = "running"
        else:
            first = (
                f"not running (last exit {code[1] if code else 'unknown'}), "
                f"see {log_dir(home) / 'error.log'}"
            )
    return f"{first}\n{plist_path(home)}"


def which_uv() -> Path | None:
    found = shutil.which("uv")
    return Path(found) if found else None


__all__ = [
    "AgentError",
    "Result",
    "install",
    "plist",
    "restart",
    "running_checkout",
    "stale_build_warning",
    "status",
    "uninstall",
    "web_build_time",
    "web_source_time",
    "which_uv",
]
