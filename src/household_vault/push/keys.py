"""VAPID P-256 key creation (mode 0600) and loading."""

from __future__ import annotations

import base64
import contextlib
import logging
import os
import secrets
import stat
import threading
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from py_vapid import Vapid

log = logging.getLogger(__name__)
_KEY_LOCK = threading.Lock()


def _tighten_permissions(path: Path) -> None:
    if stat.S_IMODE(path.stat().st_mode) & 0o077:
        os.chmod(path, 0o600)
        log.warning("Tightened the push key's permissions.")


def ensure_vapid_key(path: Path) -> Path:
    """Create a P-256 private key at `path` (PKCS8 PEM, mode 0600) atomically, or reuse it."""
    resolved = path.expanduser()
    with _KEY_LOCK:
        if resolved.is_symlink():
            raise OSError(f"refusing symlinked VAPID key path: {resolved}")
        if resolved.is_file():
            _tighten_permissions(resolved)
            return resolved
        resolved.parent.mkdir(parents=True, exist_ok=True)
        private_key = ec.generate_private_key(ec.SECP256R1())
        pem = private_key.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.PKCS8,
            encryption_algorithm=serialization.NoEncryption(),
        )
        tmp = resolved.with_name(f".{resolved.name}.{secrets.token_hex(6)}.tmp")
        fd = os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        try:
            with os.fdopen(fd, "wb") as handle:
                handle.write(pem)
                handle.flush()
                os.fsync(handle.fileno())
            try:
                os.link(str(tmp), str(resolved))
            except FileExistsError:
                if resolved.is_symlink():
                    raise OSError(f"refusing symlinked VAPID key path: {resolved}") from None
                _tighten_permissions(resolved)
        finally:
            with contextlib.suppress(FileNotFoundError):
                tmp.unlink()
        return resolved


def load_vapid(path: Path) -> Vapid:
    """Load the VAPID key after ensuring the 0600 PEM file exists."""
    resolved = ensure_vapid_key(path)
    return Vapid.from_file(private_key_file=str(resolved))


def public_key_b64(path: Path) -> str:
    """Unpadded base64url of the 65-byte uncompressed P-256 public point."""
    vapid = load_vapid(path)
    raw = vapid.public_key.public_bytes(
        encoding=serialization.Encoding.X962,
        format=serialization.PublicFormat.UncompressedPoint,
    )
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")
