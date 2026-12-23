"""Which seconds of a recording the speech model hears.

Whisper fills a long pause by repeating a sentence, so pauses are left out and each stretch is
heard on its own. Loudness is all there is to go by: a stretch is a run of moments louder than the
recording's own quiet. In a loud room that rule throws speech away without a word, so when the
loud and quiet moments are too close to tell apart, everything is heard. Needs numpy only.
"""

from __future__ import annotations

from itertools import pairwise
from typing import Any

import numpy as np

RATE = 16_000
LONGEST = 15.0
_STEPS_A_SECOND = 50
_STEP = RATE // _STEPS_A_SECOND
_EDGE = 0.2  # seconds kept on each side of a stretch, so a soft first or last sound stays
_SPEECH = 1.6  # times the quiet level, above which a moment counts as somebody speaking

# The loud moments (90th percentile) against the quiet ones (10th). Measured on the five made-up
# visits with noise added: the ratio is about 3.8 with the noise 10 dB under the voices (0.2% of
# the speech left out), 2.4 at 5 dB (1.3%), 2.0 at 3 dB (10%) and 1.6 at 0 dB (62%). The visits
# with echo, long pauses and noise at 10 dB give 4.0 or more, and keep their pauses left out.
TOO_CLOSE = 3.0

Stretches = list[tuple[float, float]]


def stretches(sound: Any) -> tuple[Stretches, bool]:
    """The stretches to hear, in seconds, and whether the room was too loud to find pauses."""
    loud = _loudness(sound)
    end = len(sound) / RATE
    if not len(loud):
        return [], False
    quiet, high = np.percentile(loud, [10, 90])
    if high < TOO_CLOSE * quiet:
        return cut(sound, 0.0, end), True
    found = [
        piece
        for a, b in _spoken(loud, _SPEECH * float(quiet))
        for piece in cut(sound, max(0.0, a), min(end, b))
    ]
    return found, False


def cut(sound: Any, start: float, end: float) -> Stretches:
    """`start` to `end` in stretches of at most 15 seconds, cut at the quietest moment found in
    the last third of each. The stretches touch, so nothing falls between them."""
    if end - start <= LONGEST:
        return [(start, end)] if end > start else []
    loud = _loudness(sound[round(start * RATE) : round(end * RATE)])
    pieces: Stretches = []
    at = start
    while end - at > LONGEST:
        first = round((at - start + LONGEST * 2 / 3) * _STEPS_A_SECOND)
        last = round((min(at + LONGEST, end - 1.0) - start) * _STEPS_A_SECOND)
        cut_at = start + (first + int(np.argmin(loud[first:last]))) / _STEPS_A_SECOND
        pieces.append((at, cut_at))
        at = cut_at
    return [*pieces, (at, end)]


def _loudness(sound: Any) -> Any:
    """How loud each fiftieth of a second is, smoothed over a tenth."""
    whole = sound[: len(sound) // _STEP * _STEP]
    if not len(whole):
        return np.zeros(0)
    loud = np.sqrt((whole.reshape(-1, _STEP) ** 2).mean(axis=1))
    return np.convolve(loud, np.ones(5) / 5, mode="same")[: len(loud)]


def _spoken(loud: Any, level: float) -> Stretches:
    """Runs of moments above `level`, joined over short pauses, with a little kept on each side."""
    on = np.flatnonzero(loud > level)
    if len(on) < 10:
        return []
    runs = [[int(on[0]), int(on[0])]]
    for i in on[1:]:
        if i - runs[-1][1] <= 15:  # a gap of 0.3 seconds is inside a word or between two
            runs[-1][1] = int(i)
        else:
            runs.append([int(i), int(i)])
    pieces: list[list[float]] = []
    for x, y in runs:
        if y - x < 10:  # shorter than 0.2 seconds is a knock
            continue
        a, b = x / _STEPS_A_SECOND, y / _STEPS_A_SECOND
        near = pieces and a - pieces[-1][1] < 2.0
        if near and b - pieces[-1][0] <= LONGEST - 2 * _EDGE:
            pieces[-1][1] = b
        else:
            pieces.append([a, b])
    padded = [[a - _EDGE, b + _EDGE] for a, b in pieces]
    for earlier, later in pairwise(padded):
        if later[0] < earlier[1]:  # no moment is heard twice
            earlier[1] = later[0] = (earlier[1] + later[0]) / 2
    return [(a, b) for a, b in padded]
