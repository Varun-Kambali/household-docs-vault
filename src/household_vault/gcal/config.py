"""The script's address and secret, typed in by the owner and kept in a 0600 file.

Anyone holding both could rewrite the Arca calendar, so neither is ever logged, shown by a repr
or put in an error text.
"""

import contextlib
import json
import logging
import os
import re
import secrets
import stat
from dataclasses import dataclass, field
from pathlib import Path

log = logging.getLogger(__name__)

_URL = re.compile(r"https://script\.google\.com/macros/s/[A-Za-z0-9_-]{20,200}/exec")
_SECRET = re.compile(r"[0-9a-f]{64}")


@dataclass(frozen=True)
class GcalConfig:
    url: str = field(repr=False)
    secret: str = field(repr=False)


def valid_url(url: str) -> bool:
    """The address of a deployed web app, exactly as Apps Script shows it."""
    return _URL.fullmatch(url) is not None


def valid_secret(secret: str) -> bool:
    """The shape the script's `newSecret` makes."""
    return _SECRET.fullmatch(secret) is not None


def load(path: Path) -> GcalConfig | None:
    """The saved connection, or None when there is none or the file is damaged."""
    if not path.is_symlink() and not path.exists():
        return None
    try:
        if path.is_symlink():
            raise ValueError("symlink")
        if stat.S_IMODE(path.stat().st_mode) & 0o077:
            os.chmod(path, 0o600)
            log.warning("Tightened the Google Calendar settings file's permissions.")
        data = json.loads(path.read_text(encoding="utf-8"))
        config = GcalConfig(data["url"], data["secret"])
        _check(config)
    except (OSError, ValueError, KeyError, TypeError):
        # The reason could quote the file, so it is left out.
        log.warning("The Google Calendar settings file could not be read. Connect it again.")
        return None
    return config


def save(path: Path, config: GcalConfig) -> None:
    """Write the file whole or not at all, readable by this Mac user only."""
    _check(config)
    if path.is_symlink():
        raise OSError("refusing a symlinked settings file")
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{secrets.token_hex(6)}.tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump({"url": config.url, "secret": config.secret}, handle)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp, path)
    finally:
        with contextlib.suppress(FileNotFoundError):
            tmp.unlink()


def remove(path: Path) -> bool:
    """Forget the connection. False when there was none."""
    try:
        path.unlink()
    except FileNotFoundError:
        return False
    return True


def _check(config: GcalConfig) -> None:
    if not valid_url(config.url) or not valid_secret(config.secret):
        raise ValueError("the address or the secret is not valid")
