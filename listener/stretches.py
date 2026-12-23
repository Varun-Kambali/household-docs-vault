"""Which seconds of a recording the speech model hears.

Whisper fills a long silence by repeating a sentence, so long silences are left out and each
stretch is heard on its own. Loudness is all there is to go by, measured against the recording's
own quiet level. The rule leans towards hearing too much, because speech left out is lost without
a word about it, and in a real visit one person often sits further from the phone:

- Nothing but steady noise, or true silence: nothing is heard, so no lines are made up.
  `noisy` is true for steady noise and false for true silence, where no room was loud.
- Loud and quiet moments too close to tell apart: everything is heard, and `noisy` is true.
- Otherwise: everything but the silences of ten seconds or more.

Needs numpy only.
"""

from __future__ import annotations

from typing import Any

import numpy as np

RATE = 16_000
LONGEST = 15.0
_STEPS_A_SECOND = 50
_STEP = RATE // _STEPS_A_SECOND
_EDGE = 0.2  # seconds kept on each side of a stretch, so a soft first or last sound stays

# Measured on the five made-up visits and on noise made in code, in times the quiet level (the
# 10th percentile of loudness).
_SILENT = 1e-4  # no moment reaches this (-80 dB of full scale): there is nothing to measure
# Something stands out when the loud moments (99th percentile) or the loudest second reach this.
# Noise alone stays under 1.18 and 1.12, over an hour too; speech 5 dB under the noise gives 1.35
# or more. The loudest second keeps a few words in a long recording, which a percentile misses.
_STANDS_OUT = 1.25
# A moment this loud may be somebody speaking. Noise alone reached 1.255 at most in an hour. At
# 1.6 a speaker 12 dB quieter than the other, with noise 10 dB under the louder, lost 75% unsaid.
_SOUND = 1.3
# Only a silence this long is left out. A shorter one may hold a voice too quiet to measure.
_PAUSE = 10.0
# Loud moments (90th percentile) under this are too close to the quiet ones, and `noisy` is set.
# The ratio is about 3.8 with noise 10 dB under the voices, 2.4 at 5 dB and 1.6 at 0 dB, and 4.0
# or more for the visits with echo, long pauses and noise at 10 dB.
TOO_CLOSE = 3.0

Stretches = list[tuple[float, float]]


def stretches(sound: Any) -> tuple[Stretches, bool]:
    """The stretches to hear, in seconds, and whether the room was too loud to trust the pauses."""
    loud = _loudness(sound)
    end = len(sound) / RATE
    if not len(loud) or loud.max() < _SILENT:
        return [], False
    quiet, high, peaks = np.percentile(loud, [10, 90, 99])
    second = min(len(loud), _STEPS_A_SECOND)
    loudest_second = np.convolve(loud, np.ones(second) / second, mode="valid").max()
    if max(peaks, loudest_second) < _STANDS_OUT * quiet:
        return [], True
    if high < TOO_CLOSE * quiet:
        return cut(sound, 0.0, end), True
    on = loud > _SOUND * quiet
    found = [
        (a, b)
        for start, stop in _spans(on)
        for a, b in cut(sound, max(0.0, start), min(end, stop))
        # A cut can leave a piece that is all pause, which only invites the model to fill it.
        if on[int(a * _STEPS_A_SECOND) : int(np.ceil(b * _STEPS_A_SECOND))].any()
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


def _spans(on: Any) -> Stretches:
    """The moments that are on, joined over every silence shorter than the pause, with a little
    kept on each side."""
    at = np.flatnonzero(on)
    if not len(at):
        return []
    groups = np.split(at, np.flatnonzero(np.diff(at) > _PAUSE * _STEPS_A_SECOND) + 1)
    return [
        (g[0] / _STEPS_A_SECOND - _EDGE, (g[-1] + 1) / _STEPS_A_SECOND + _EDGE)
        for g in groups
        if len(g) >= 10  # under 0.2 seconds in all is a knock
    ]
