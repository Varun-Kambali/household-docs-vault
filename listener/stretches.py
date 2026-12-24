"""Which seconds of a recording the speech model hears.

Whisper fills a long silence by repeating a sentence, and writes sentences for a room with nobody
in it, so it is given only what stands out from the room's own noise. The rule leans towards
hearing too much, because what is left out never reaches the words:

- The sound is looked at in bands of 250 Hz, from 300 to 3800 Hz. In each, "quiet" is measured
  over the forty seconds around the moment, so a fan that stops does not hide what comes after,
  and steady noise of any pitch, a hum included, stands out from itself no more than hiss does.
- A bang of a tenth of a second is taken out of a copy, which only says whether a stretch holds
  anything real: a one-word answer is as short, so the sound as it is counts too, but only near
  something that is no bang.
- Nothing stands out, or true silence: nothing is heard. `noisy` is true for a noisy room and
  false for true silence.
- What stands out is not much above the noise: everything is heard, and `noisy` is true.
- Even the quietest moments of a while are near the voices heard elsewhere, and not far under its
  own loudest: that part is heard, and `noisy` is true.
- Otherwise: everything but the silences of ten seconds or more. A recording shorter than that
  is heard whole.

`left_out` lists what is not heard, so a wrong guess can be seen and played.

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
SHORTEST_LEFT_OUT = 1.0

# The bands: a window of 64 ms every 20 ms, so a hum's beat stays inside one window.
_WINDOW = 1024
_LOW_BIN, _BAND_BINS, _BANDS = 20, 16, 14  # 312 Hz upwards, 250 Hz a band
_BLOCK = _STEPS_A_SECOND  # a second: each gives one middle value per band
_AROUND = 20  # blocks on each side in which a band's quiet is looked for
_QUIET = 10  # percentile of those values
_AT_MOST = 10.0  # one band cannot say more than this many times its quiet
_SMOOTH = 5  # moments of 20 ms averaged in each band
_HOLD = 11  # the middle of this many moments decides one

# What the difference from one sample to the next does to each band, and the power that noise of
# one step of 16-bit sound would leave there.
_GAIN = np.abs(1 - 0.97 * np.exp(-2j * np.pi * np.arange(_WINDOW // 2 + 1) / _WINDOW)) ** 2
_GAIN = _GAIN[_LOW_BIN : _LOW_BIN + _BANDS * _BAND_BINS].reshape(_BANDS, _BAND_BINS)
_ONE_STEP = (_GAIN.sum(axis=1) * (np.hanning(_WINDOW) ** 2).sum() / 32768**2).astype("float32")

# How far the bands stand above their quiet, on average, for a moment to count.
_STANDS_OUT = 1.4
# Under this, the loudest tenth of what stands out is too close to the noise to trust the pauses.
_TOO_CLOSE = 2.1
_NOISE_WINDOW = 10  # seconds looked at, at a time, for noise that came up for a while
_NEAR_TALK = 0.52  # its quietest moments against the talk
_EVEN = 0.25  # and against its own loudest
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
    as_it_is, without_bangs = _powers(sound)
    if not len(as_it_is):
        return [], True
    standing, level = _standing(without_bangs)
    real = spans_of(standing)
    if not real:
        return [], True
    # A short answer is as short as a bang, so the sound as it is counts too, but only near
    # something that is no bang: taps would otherwise carry a stretch on through a long silence.
    on = standing > _STANDS_OUT
    spans = _spans(on | ((_standing(as_it_is)[0] > _STANDS_OUT) & _near(on)))
    if above_noise(level, spans) < _TOO_CLOSE:
        return cut(sound, 0.0, end), True
    if end <= _PAUSE:  # no silence long enough to leave out, and little to compare against
        return cut(sound, 0.0, end), False
    hidden = _noise_near_talk(without_bangs, standing)
    if hidden:
        spans = _joined(spans + hidden, _PAUSE)
    # A sliver of under a second at either end is not worth leaving out, or telling anyone about.
    pieces = [
        piece
        for start, stop in spans
        for piece in cut(
            sound,
            0.0 if start < SHORTEST_LEFT_OUT else start,
            end if end - stop < SHORTEST_LEFT_OUT else stop,
        )
    ]
    return pieces, bool(hidden)


def left_out(pieces: Stretches, start: float, end: float) -> Stretches:
    """Every part of a second or more between `start` and `end` that no piece covers."""
    gaps = []
    for a, b in [*pieces, (end, end)]:
        if min(a, end) - start >= SHORTEST_LEFT_OUT - 1e-9:
            gaps.append((start, min(a, end)))
        start = max(start, b)
    return gaps


def _near(on: Any) -> Any:
    """The moments within a pause's length of one that is on."""
    count = np.concatenate([[0], np.cumsum(on)])
    at = np.arange(len(on))
    reach = int(_PAUSE * _STEPS_A_SECOND)
    near = count[np.minimum(at + reach + 1, len(on))] > count[np.maximum(at - reach, 0)]
    return near


def _joined(spans: Stretches, apart: float) -> Stretches:
    """`spans` in order, those no more than `apart` seconds from each other made one."""
    out: Stretches = []
    for start, stop in sorted(spans):
        if out and start - out[-1][1] <= apart:
            out[-1] = (out[-1][0], max(out[-1][1], stop))
        else:
            out.append((start, stop))
    return out


def _inside(spans: Stretches, count: int) -> Any:
    inside = np.zeros(count, dtype=bool)
    for start, stop in spans:
        inside[max(0, int(start * _STEPS_A_SECOND)) : int(stop * _STEPS_A_SECOND)] = True
    return inside


def noise_against_talk(power: Any, standing: Any) -> tuple[Any, Any, Any, int]:
    """The quietest moments of each window against the talk heard elsewhere, and against the
    loudest moments of the window itself: the windows' first moments, the two ratios, and the
    windows' width."""
    loud = np.sqrt(power.sum(axis=1))
    talk = np.percentile(loud[standing > _STANDS_OUT], 75)
    width = min(len(loud), _NOISE_WINDOW * _STEPS_A_SECOND)
    firsts = np.unique([*range(0, len(loud) - width, _STEPS_A_SECOND // 2), len(loud) - width])
    windows = np.lib.stride_tricks.sliding_window_view(loud, width)[firsts]
    quietest, loudest = np.percentile(windows, [5, 90], axis=1)
    return firsts, quietest / talk, quietest / loudest, width


def _noise_near_talk(power: Any, standing: Any) -> Stretches:
    """Parts where even the quietest moments are near the voices heard elsewhere: a fan or a road
    that came up for a while, which the rest of a clear recording would hide. Whether anything
    stands out there or not, such a part is not a silence."""
    firsts, near_talk, even, width = noise_against_talk(power, standing)
    # One voice much closer than the rest also has quiet moments as loud as the others' talk, but
    # far under its own.
    return [
        (float(n) / _STEPS_A_SECOND, float(n + width) / _STEPS_A_SECOND)
        for n in firsts[(near_talk >= _NEAR_TALK) & (even >= _EVEN)]
    ]


def above_noise(level: Any, spans: Stretches) -> float:
    """How far the loudest tenth of what stands out is above the noise, as a ratio."""
    return float(np.percentile(level[_inside(spans, len(level))], 90))


def spans_of(standing: Any) -> Stretches:
    """Where to listen, before any cutting into pieces."""
    return _spans(standing > _STANDS_OUT)


def measure(sound: Any) -> tuple[Any, Any]:
    """For each moment of 20 ms: how far the bands stand above their quiet, and how loud all of
    them are against it, with bangs taken out."""
    return _standing(_powers(sound)[1])


def _standing(power: Any) -> tuple[Any, Any]:
    if not len(power):
        return np.zeros(0), np.zeros(0)
    power = _mean_over(power, _SMOOTH)
    quiet = _quiet(power)
    standing = np.minimum(power / quiet, _AT_MOST).mean(axis=1)
    held = np.lib.stride_tricks.sliding_window_view(
        np.pad(standing, _HOLD // 2, mode="edge"), _HOLD
    )
    return np.median(held, axis=1), np.sqrt(power.sum(axis=1) / quiet.sum(axis=1))


def _sharp(sound: Any, first: int, last: int) -> Any:
    """Samples `first` to `last` of the difference from one sample to the next, so a low rumble
    does not spill into the bands. Made a part at a time: two hours whole is half a gigabyte."""
    part = sound[first : last + 1].astype("float32")
    return part[1:] - np.float32(0.97) * part[:-1]


def _powers(sound: Any) -> tuple[Any, Any]:
    """The power in each band for each moment: of the sound as it is, and with bangs taken out."""
    length = max(0, len(sound) - 1)
    count = max(0, (length - _WINDOW) // _STEP + 1)
    as_it_is = _bands(lambda a, b: _sharp(sound, a, b), np.arange(count))
    patches = _bangs(sound)
    if not patches or not count:
        return as_it_is, as_it_is

    def patched(a: int, b: int) -> Any:
        out = _sharp(sound, a, b)
        for first, last, source in patches:
            low, high = max(a, first), min(b, last)
            if low < high:
                out[low - a : high - a] = _sharp(sound, source + low - first, source + high - first)
        return out

    touched = np.zeros(count, dtype=bool)
    for first, last, _ in patches:
        touched[max(0, (first - _WINDOW) // _STEP + 1) : (last - 1) // _STEP + 1] = True
    without = as_it_is.copy()
    at = np.flatnonzero(touched)
    without[at] = _bands(patched, at)
    return as_it_is, without


def _bangs(sound: Any) -> list[tuple[int, int, int]]:
    """Where a tap on the phone or a door is: its first and last sample, and where the sound that
    stands in for it starts."""
    length = max(0, len(sound) - 1)
    count = length // _STEP
    if count < 3:
        return []
    energy = np.empty(count)
    for first in range(0, count, 3000):  # a minute at a time
        many = min(3000, count - first)
        start = max(0, first * _STEP - 1)
        part = _sharp(sound, start, (first + many) * _STEP)
        # Taking the difference once more evens out low noise, whose own peaks would pass for
        # bangs.
        flat = np.diff(part, prepend=part[:1])[first * _STEP - start :]
        energy[first : first + many] = (flat.reshape(many, _STEP).astype("float64") ** 2).mean(1)
    width = min(51, count if count % 2 else count - 1)
    around = np.lib.stride_tricks.sliding_window_view(
        np.pad(energy, width // 2, mode="reflect"), width
    )
    at = np.flatnonzero(energy > _BANG_RATIO * np.median(around, axis=1) + 1e-12)
    patches: list[tuple[int, int, int]] = []
    if not len(at):
        return patches
    for group in np.split(at, np.flatnonzero(np.diff(at) > 1) + 1):
        if group[-1] - group[0] + 1 > _BANG_BLOCKS:
            continue  # longer than a bang: it may be a word
        first, last = max(0, group[0] - 1) * _STEP, min(count, group[-1] + 3) * _STEP
        size = last - first
        source = first - size if first >= size else last
        if source + size <= length:
            patches.append((int(first), int(last), int(source)))
    return patches


def _bands(sharp: Any, moments: Any) -> Any:
    """The power in each band at each of `moments`, which are in order."""
    window = np.hanning(_WINDOW).astype("float32")
    out = np.empty((len(moments), _BANDS), dtype="float32")
    done = 0
    while done < len(moments):  # in parts, so two hours do not need the memory at once
        first = moments[done]
        upto = int(np.searchsorted(moments, first + 2048))
        here = moments[done:upto] - first
        part = sharp(int(first) * _STEP, int(first + here[-1]) * _STEP + _WINDOW)
        frames = np.lib.stride_tricks.sliding_window_view(part, _WINDOW)[::_STEP][here]
        power = np.abs(np.fft.rfft(frames * window, axis=1)) ** 2
        power = power[:, _LOW_BIN : _LOW_BIN + _BANDS * _BAND_BINS]
        out[done:upto] = power.reshape(len(here), _BANDS, _BAND_BINS).sum(axis=2)
        done = upto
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
    quiet = np.maximum(quiet, 0.01 * quiet.mean(axis=1, keepdims=True))
    quiet = np.maximum(quiet, _ONE_STEP)  # under one step of 16-bit sound there is nothing to hear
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
    count = len(sound) // _STEP
    if not count:
        return np.zeros(0)
    loud = np.empty(count, dtype="float32")
    for first in range(0, count, 3000):  # a minute at a time
        part = sound[first * _STEP : min(count, first + 3000) * _STEP]
        loud[first : first + 3000] = np.sqrt((part.reshape(-1, _STEP) ** 2).mean(axis=1))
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
