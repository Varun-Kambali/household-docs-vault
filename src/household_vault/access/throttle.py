"""A slow-down for failed sign-ins: three free tries, then waits that double up to five minutes.

Kept in memory, so a restart clears it. The key is any opaque string; the sign-in route uses the
tailnet login, and other checks can pass their own (for example `reveal:<device>`).
"""

from __future__ import annotations

import threading
from collections.abc import Callable
from datetime import datetime

FREE_TRIES = 3
FIRST_WAIT = 2.0
MAX_WAIT = 300.0
_COUNT_CAP = FREE_TRIES + 20  # 2 * 2 ** 20 is far past the cap; a bigger count adds nothing


class FailedSignIns:
    def __init__(self, clock: Callable[[], datetime]) -> None:
        self._clock = clock
        self._lock = threading.Lock()
        self._state: dict[str, tuple[int, datetime]] = {}

    def wait(self, login: str) -> float:
        """Seconds still to wait before the next try; 0 when one may be made now."""
        with self._lock:
            return self._left(login)

    def reserve(self, login: str) -> float:
        """Ask for a try and, when it is granted (0 is returned), count it at once. Checking and
        counting happen under one lock, so tries that arrive together cannot all see a free
        slot while the first is still being verified. A try that succeeds is cleared by
        `succeeded`; one that fails needs nothing more."""
        with self._lock:
            left = self._left(login)
            if left > 0:
                return left
            self._count(login)
            return 0.0

    def failed(self, login: str) -> None:
        with self._lock:
            self._count(login)

    def succeeded(self, login: str) -> None:
        with self._lock:
            self._state.pop(login, None)

    def _count(self, login: str) -> None:
        count = self._state.get(login, (0, self._clock()))[0]
        self._state[login] = (min(count + 1, _COUNT_CAP), self._clock())

    def _left(self, login: str) -> float:
        entry = self._state.get(login)
        if entry is None or entry[0] < FREE_TRIES:
            return 0.0
        count, at = entry
        delay = min(MAX_WAIT, FIRST_WAIT * 2 ** (count - FREE_TRIES))
        return float(max(0.0, delay - (self._clock() - at).total_seconds()))
