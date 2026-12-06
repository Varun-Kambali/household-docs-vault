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


class FailedSignIns:
    def __init__(self, clock: Callable[[], datetime]) -> None:
        self._clock = clock
        self._lock = threading.Lock()
        self._state: dict[str, tuple[int, datetime]] = {}

    def wait(self, login: str) -> float:
        """Seconds still to wait before the next try; 0 when one may be made now."""
        with self._lock:
            entry = self._state.get(login)
            if entry is None or entry[0] < FREE_TRIES:
                return 0.0
            count, at = entry
            delay = min(MAX_WAIT, FIRST_WAIT * 2 ** (count - FREE_TRIES))
            left = delay - (self._clock() - at).total_seconds()
            return float(max(0.0, left))

    def failed(self, login: str) -> None:
        with self._lock:
            count = self._state.get(login, (0, self._clock()))[0]
            self._state[login] = (count + 1, self._clock())

    def succeeded(self, login: str) -> None:
        with self._lock:
            self._state.pop(login, None)
