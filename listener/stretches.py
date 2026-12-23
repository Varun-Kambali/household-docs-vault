"""Which seconds of a recording the speech model hears.

Whisper fills a long silence by repeating a sentence, and writes sentences for a room with nobody
in it, so it is given only what stands out from the room's own noise. The rule leans towards
hearing too much, because speech left out is lost without a word about it:

- The sound is looked at in bands of 250 Hz, from 300 to 3800 Hz. In each, "quiet" is measured
  over the forty seconds around the moment, so a fan that stops does not hide what comes after,
  and steady noise of any pitch, a hum included, stands out from itself no more than hiss does.
- A bang of a tenth of a second is taken out of this measure (the model still hears it).
- Nothing stands out, or true silence: nothing is heard. `noisy` is true for a noisy room and
  false for true silence.
- What stands out is not much above the noise: everything is heard, and `noisy` is true.
- Otherwise: everything but the silences of ten seconds or more. A recording shorter than that
  is heard whole.

The thresholds come from `evals/listener_eval.py`; its results are in `evals/results/`.
Needs numpy only.
"""

from __future__ import annotations

from typing import Any

import numpy as np

RATE = 16_000
LONGEST = 15.0
_STEPS_A_SECOND = 50
_STEP = RATE // _STEPS_A_SECOND
_EDGE = 0.3  # seconds kept on each side of a stretch, so a soft first or last sound stays
_SILENT = 1e-4  # no moment reaches this (-80 dB of full scale): there is nothing to measure

# The bands: a window of 64 ms every 20 ms, so a hum's beat stays inside one window.
_WINDOW = 1024
_LOW_BIN, _BAND_BINS, _BANDS = 20, 16, 14  # 312 Hz upwards, 250 Hz a band
_BLOCK = _STEPS_A_SECOND  # a second: each gives one middle value per band
_AROUND = 20  # blocks on each side in which a band's quiet is looked for
_QUIET = 10  # percentile of those values
_AT_MOST = 10.0  # one band cannot say more than this many times its quiet
_SMOOTH = 5  # moments of 20 ms averaged in each band
_HOLD = 11  # the middle of this many moments decides one

# How far the bands stand above their quiet, on average, for a moment to count.
_STANDS_OUT = 1.4
# Under this, the loudest tenth of what stands out is too close to the noise to trust the pauses.
_TOO_CLOSE = 2.1
_PAUSE = 10.0  # only a silence this long is left out: a shorter one may hold a faint voice
_FEWEST = 5  # moments in all; less is a knock

# A bang: at most 120 ms with more than four times the energy of the second around it.
_BANG_RATIO, _BANG_BLOCKS = 4.0, 6

Stretches = list[tuple[float, float]]


def stretches(sound: Any) -> tuple[Stretches, bool]:
    """The stretches to hear, in seconds, and whether the room was too loud to trust the pauses."""
    loud = _loudness(sound)
    end = len(sound) / RATE
    if not len(loud) or loud.max() < _SILENT:
        return [], False
    standing, level = measure(sound)
    spans = spans_of(standing)
    if not spans:
        return [], True
    if above_noise(level, spans) < _TOO_CLOSE:
        return cut(sound, 0.0, end), True
    if end <= _PAUSE:  # no silence long enough to leave out, and little to compare against
        return cut(sound, 0.0, end), False
    return [
        piece for start, stop in spans for piece in cut(sound, max(0.0, start), min(end, stop))
    ], False


def above_noise(level: Any, spans: Stretches) -> float:
    """How far the loudest tenth of what stands out is above the noise, as a ratio."""
    inside = np.zeros(len(level), dtype=bool)
    for start, stop in spans:
        inside[max(0, int(start * _STEPS_A_SECOND)) : int(stop * _STEPS_A_SECOND)] = True
    return float(np.percentile(level[inside], 90))


def spans_of(standing: Any) -> Stretches:
    """Where to listen, before any cutting into pieces."""
    return _spans(standing > _STANDS_OUT)


def measure(sound: Any) -> tuple[Any, Any]:
    """For each moment of 20 ms: how far the bands stand above their quiet, and how loud all of
    them are against it."""
    # The difference from one sample to the next, so a low rumble does not spill into the bands.
    sharp = _without_bangs((sound[1:] - 0.97 * sound[:-1]).astype("float32"))
    power = _bands(sharp)
    if not len(power):
        return np.zeros(0), np.zeros(0)
    power = _mean_over(power, _SMOOTH)
    quiet = _quiet(power)
    standing = np.minimum(power / quiet, _AT_MOST).mean(axis=1)
    held = np.lib.stride_tricks.sliding_window_view(
        np.pad(standing, _HOLD // 2, mode="edge"), _HOLD
    )
    return np.median(held, axis=1), np.sqrt(power.sum(axis=1) / quiet.sum(axis=1))


def _without_bangs(sound: Any) -> Any:
    """A tap on the phone or a door, replaced by the sound just before it."""
    count = len(sound) // _STEP
    if count < 3:
        return sound
    # Taking the difference once more evens out low noise, whose own peaks would pass for bangs.
    flat = np.diff(sound[: count * _STEP], prepend=sound[:1])
    energy = (flat.reshape(count, _STEP).astype("float64") ** 2).mean(axis=1)
    width = min(51, count if count % 2 else count - 1)
    around = np.lib.stride_tricks.sliding_window_view(
        np.pad(energy, width // 2, mode="reflect"), width
    )
    at = np.flatnonzero(energy > _BANG_RATIO * np.median(around, axis=1) + 1e-12)
    if not len(at):
        return sound
    out = sound.copy()
    for group in np.split(at, np.flatnonzero(np.diff(at) > 1) + 1):
        if group[-1] - group[0] + 1 > _BANG_BLOCKS:
            continue  # longer than a bang: it may be a word
        first, last = max(0, group[0] - 1) * _STEP, min(count, group[-1] + 3) * _STEP
        length = last - first
        source = first - length if first >= length else last
        if source + length <= len(sound):
            out[first:last] = sound[source : source + length]
    return out


def _bands(sound: Any) -> Any:
    """The power in each band for each moment."""
    count = max(0, (len(sound) - _WINDOW) // _STEP + 1)
    window = np.hanning(_WINDOW).astype("float32")
    out = np.empty((count, _BANDS), dtype="float32")
    for first in range(0, count, 2048):  # in parts, so two hours do not need the memory at once
        many = min(2048, count - first)
        part = sound[first * _STEP : (first + many - 1) * _STEP + _WINDOW]
        frames = np.lib.stride_tricks.sliding_window_view(part, _WINDOW)[::_STEP]
        power = np.abs(np.fft.rfft(frames * window, axis=1)) ** 2
        power = power[:, _LOW_BIN : _LOW_BIN + _BANDS * _BAND_BINS]
        out[first : first + many] = power.reshape(many, _BANDS, _BAND_BINS).sum(axis=2)
    return out


def _mean_over(values: Any, width: int) -> Any:
    padded = np.pad(values, ((width // 2 + 1, width // 2), (0, 0)), mode="edge")
    total = np.cumsum(padded, axis=0, dtype="float64")
    return ((total[width:] - total[:-width]) / width).astype("float32")


def _quiet(power: Any) -> Any:
    """Each band's quiet at each moment, from the seconds around it."""
    blocks = max(1, len(power) // _BLOCK)
    if len(power) >= _BLOCK:
        middles = np.median(power[: blocks * _BLOCK].reshape(blocks, _BLOCK, _BANDS), axis=1)
    else:
        middles = np.median(power, axis=0, keepdims=True)
    width = min(blocks, 2 * _AROUND + 1)
    around = np.lib.stride_tricks.sliding_window_view(middles, width, axis=0)
    quiet = np.percentile(around, _QUIET, axis=2)
    # At either end the window stays inside the recording, rather than repeating the last second.
    quiet = quiet[np.clip(np.arange(blocks) - _AROUND, 0, blocks - width)]
    # A band with next to nothing in it (between the lines of a hum) must not shout over the rest.
    quiet = np.maximum(quiet, np.maximum(0.01 * quiet.mean(axis=1, keepdims=True), 1e-9))
    return quiet[np.minimum(np.arange(len(power)) // _BLOCK, blocks - 1)]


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
    middle = _WINDOW / 2 / RATE  # a moment's time is the middle of its window
    return [
        (g[0] / _STEPS_A_SECOND + middle - _EDGE, g[-1] / _STEPS_A_SECOND + middle + _EDGE)
        for g in groups
        if len(g) >= _FEWEST
    ]
