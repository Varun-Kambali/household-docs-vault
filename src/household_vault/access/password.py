"""The household password, kept only as an Argon2id hash (ADR 0029).

The parameters were measured on the Mac the app runs on: about half a second for one hash. They
are set here explicitly, never left to a library default, and a test refuses anything under the
OWASP floor (m = 19456 KiB, t = 2, p = 1).
"""

from __future__ import annotations

import threading
from functools import lru_cache

from argon2 import Parameters, PasswordHasher, Type
from argon2.exceptions import InvalidHashError, VerificationError

PASSWORD_KEY = "household_password"  # the key in the settings table
MIN_LENGTH = 10
# Each Argon2 run holds 128 MiB, so only a few run at once however many sign-ins arrive. The
# rest wait for a slot; the throttle keeps one login from filling them.
MAX_AT_ONCE = 2
_SLOTS = threading.BoundedSemaphore(MAX_AT_ONCE)

PARAMS = Parameters(
    type=Type.ID,
    version=19,
    salt_len=16,
    hash_len=32,
    time_cost=5,
    memory_cost=131072,  # KiB: 128 MiB
    parallelism=1,
)
_HASHER = PasswordHasher.from_parameters(PARAMS)


def hash_password(password: str) -> str:
    with _SLOTS:
        return _HASHER.hash(password)


def verify_password(stored: str, password: str) -> bool:
    try:
        with _SLOTS:
            return _HASHER.verify(stored, password)
    except (VerificationError, InvalidHashError):
        return False


@lru_cache(maxsize=1)
def _dummy_hash() -> str:
    return hash_password("no household password has been set")


def burn_verify(password: str) -> None:
    """Do the work of a check against no stored hash, so the time says nothing about it."""
    verify_password(_dummy_hash(), password)
