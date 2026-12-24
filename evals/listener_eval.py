"""Which seconds of a recording the listener gives to the speech model, and what comes of it.

    uv run python -m evals.listener_eval            which seconds are heard; no model
    uv run python -m evals.listener_eval --model    also the real listener, one run at a time

Needs a Mac (`afconvert` reads the FLAC files) and the made-up visits' audio (`make visits`);
`--model` also needs `make listener-setup`; `--clips <folder>` adds real clips kept outside
this repo. The results file holds numbers only: no line that was spoken or written. The
thresholds in `listener/stretches.py` were chosen with other random seeds
(noise 1 and 2, speech noise from 20261224) than the ones here (from `SEED`).
"""

from __future__ import annotations

import argparse
import importlib
import json
import resource
import subprocess
import sys
import tempfile
import time
import wave
from collections.abc import Sequence
from pathlib import Path
from typing import Any

import numpy as np
import yaml

from household_vault.config import load_settings
from household_vault.results import DEFAULT_DIRTY_PATHS, run_meta
from household_vault.safety import assert_safe_path
from household_vault.visits.hear import Heard, convert, hear, mix_to_mono
from listener import stretches
from spikes.transcription.room import PAUSE_SECONDS, in_a_room, noisy
from spikes.transcription.score import normalise

ROOT = Path(__file__).resolve().parents[1]
VISITS = ROOT / "evals" / "datasets" / "visits-v0"
SCRIPTS = ROOT / "synth" / "visits"
RESULTS = ROOT / "evals" / "results"
RATE = stretches.RATE
SEED = 101
SPEECH_DB = 18.0  # a moment of the clean audio within this of the speech level counts as speech
EDGE_ALLOWED = 1.0  # seconds beside a stretch of talk that may be heard without counting as pause
QUIET_ROOM_DB = 25.0  # the noise of an ordinary quiet room, under the voices

Audio = Any


def _read(path: Path) -> Audio:
    with wave.open(str(path), "rb") as file:
        raw = file.readframes(file.getnframes())
    return np.frombuffer(raw, "<i2").astype("float32") / 32768


def _write(path: Path, sound: Audio) -> Path:
    with wave.open(str(path), "wb") as file:
        file.setnchannels(1)
        file.setsampwidth(2)
        file.setframerate(RATE)
        file.writeframes((np.clip(sound, -1, 1) * 32767).astype("<i2").tobytes())
    return path


def visits(folder: Path) -> list[Audio]:
    out = []
    for n in range(1, 6):
        wav = folder / f"visit_{n}.wav"
        convert(VISITS / "audio" / f"visit_{n}.flac", wav)
        mix_to_mono(wav)
        out.append(_read(wav))
    return out


def level(sound: Audio) -> float:
    """How loud the voices are: the root mean square of everything that is not near silence."""
    return float(np.sqrt((sound[np.abs(sound) > 0.01] ** 2).mean()))


def speech(sound: Audio) -> Audio:
    """Which fiftieths of a second of a clean recording hold speech."""
    return stretches._loudness(sound) > level(sound) * 10 ** (-SPEECH_DB / 20)


def hiss(seconds: float, rms: float, seed: int) -> Audio:
    """The visits' own kind of room noise: white noise with the top taken off."""
    count = round(seconds * RATE)
    noise = np.convolve(np.random.default_rng(seed).normal(size=count), np.ones(8) / 8, "same")
    return (noise * rms / np.sqrt((noise**2).mean())).astype("float32")


def covered(pieces: Sequence[tuple[float, float]], count: int) -> Audio:
    out = np.zeros(count, dtype=bool)
    for start, end in pieces:
        out[int(start * 50) : int(np.ceil(end * 50))] = True
    return out


def given(pieces: Sequence[tuple[float, float]], truth: Audio) -> float:
    """The share of the speech moments inside the stretches."""
    return float(np.sum(covered(pieces, len(truth)) & truth) / np.sum(truth))


def whole(pieces: Sequence[tuple[float, float]], sound: Audio) -> bool:
    return sum(b - a for a, b in pieces) >= len(sound) / RATE - 0.1


def above_noise(sound: Audio) -> float:
    """The number `noisy` is decided by."""
    standing, levels = stretches.measure(sound)
    return stretches.above_noise(levels, stretches.spans_of(standing))


# l: for every case, the parts heard and the parts listed as not heard cover the recording.
COVERING = {"cases": 0, "not_covered_or_twice": 0}


def choose(sound: Audio) -> tuple[list[tuple[float, float]], bool]:
    pieces, loud = stretches.stretches(sound)
    end = len(sound) / RATE
    parts = sorted([*pieces, *stretches.left_out(pieces, 0.0, end)])
    edges = [0.0, *(t for part in parts for t in part), end]
    COVERING["cases"] += 1
    COVERING["not_covered_or_twice"] += (
        any(abs(b - a) > 0.01 for a, b in zip(edges[::2], edges[1::2], strict=True))
        if end >= stretches.SHORTEST_LEFT_OUT
        else 0
    )
    return pieces, loud


def near_talk(sound: Audio, start: int = 0, stop: int | None = None) -> float:
    """The number the check for noise that came up is decided by, at its highest between two
    moments of the recording."""
    power = stretches._powers(sound)[1]
    standing, _ = stretches.measure(sound)
    firsts, ratios, _, width = stretches.noise_against_talk(power, standing)
    inside = (firsts >= start) & (firsts + width <= (len(power) if stop is None else stop))
    return float(ratios[inside].max())


def as_they_are(sounds: list[Audio]) -> list[dict[str, Any]]:
    rows = []
    for n, sound in enumerate(sounds, 1):
        pieces, loud = choose(sound)
        rows.append(
            {
                "visit": n,
                "speech_given": given(pieces, speech(sound)),
                "noisy": loud,
                "above_noise": above_noise(sound),
                "near_talk": near_talk(sound),
            }
        )
    return rows


def room(sound: Audio, seed: int) -> Audio:
    return in_a_room(sound.astype("float64"), seed).astype("float32")


def room_pauses(sound: Audio) -> list[tuple[float, float]]:
    """The two inserted pauses: the only stretches of exact zeros as long as they are."""
    zero = np.concatenate([[False], sound == 0, [False]])
    edges = np.flatnonzero(np.diff(zero.astype(np.int8)))
    return [
        (a / RATE, b / RATE)
        for a, b in zip(edges[::2], edges[1::2], strict=True)
        if b - a >= PAUSE_SECONDS * RATE
    ]


def in_the_room(sounds: list[Audio]) -> list[dict[str, Any]]:
    rows = []
    for n, sound in enumerate(sounds, 1):
        mixed = room(sound, SEED + n)
        pieces, loud = choose(mixed)
        rows.append(
            {
                "above_noise": above_noise(mixed),
                "near_talk": near_talk(mixed),
                "visit": n,
                "seconds_heard": sum(b - a for a, b in pieces),
                "seconds": len(sound) / RATE + 2 * PAUSE_SECONDS,
                "noisy": loud,
            }
        )
    return rows


def long_silences(sounds: list[Audio]) -> list[dict[str, Any]]:
    """Eight seconds of talk on each side of a silence, in a quiet room."""
    rows = []
    for gap in (20, 45, 75, 120, 300):
        for n, sound in enumerate(sounds, 1):
            first, second = sound[20 * RATE : 28 * RATE], sound[60 * RATE : 68 * RATE]
            rest = np.zeros(gap * RATE, dtype="float32")
            clean = np.concatenate([rest[: 4 * RATE], first, rest, second, rest[: 4 * RATE]])
            truth = speech(np.concatenate([first, second]))
            truth_all = np.zeros(len(clean) // 320, dtype=bool)
            truth_all[4 * 50 : 12 * 50] = truth[: 8 * 50]
            truth_all[(12 + gap) * 50 : (20 + gap) * 50] = truth[8 * 50 : 16 * 50]
            noise = hiss(len(clean) / RATE, level(sound) / 10 ** (QUIET_ROOM_DB / 20), SEED + n)
            pieces, loud = choose(clean + noise[: len(clean)])
            inside = covered(pieces, len(truth_all))[
                int((12 + EDGE_ALLOWED) * 50) : int((12 + gap - EDGE_ALLOWED) * 50)
            ]
            rows.append(
                {
                    "silence": gap,
                    "visit": n,
                    "speech_given": given(pieces, truth_all),
                    "silence_seconds_heard": float(inside.sum() / 50),
                    "noisy": loud,
                }
            )
    return rows


def left_running(sounds: list[Audio], minutes: int = 30) -> list[dict[str, Any]]:
    rows = []
    for n, sound in enumerate(sounds, 1):
        tail = hiss(minutes * 60, level(sound) / 10 ** (QUIET_ROOM_DB / 20), SEED + n)
        pieces, loud = choose(np.concatenate([sound, tail]))
        rows.append(
            {
                "visit": n,
                "speech_given": given(pieces, speech(sound)),
                "quiet_seconds_heard": max(0.0, pieces[-1][1] - len(sound) / RATE),
                "noisy": loud,
            }
        )
    return rows


def changed_noise(
    sounds: list[Audio], direction: str, fall: int, share: float, seconds: int, n: int
) -> tuple[Audio, list[tuple[int, Audio]], int]:
    """A recording whose noise falls or rises by `fall` dB, the changed part `share` of it, with
    talk all through at 10 dB above the noise of its own part. Returns the sound, each part's
    first moment and speech moments, and the sample where the change comes."""
    loud_noise = 0.02
    quiet_noise = loud_noise * 10 ** (-fall / 20)
    noises = (loud_noise, quiet_noise) if direction == "falls" else (quiet_noise, loud_noise)
    changed = round(seconds * share)
    talk = np.concatenate([sounds[n % 5], sounds[(n + 1) % 5], sounds[(n + 2) % 5]])
    parts, truths, at = [], [], 0
    for number, (length, noise) in enumerate(
        zip((seconds - changed, changed), noises, strict=True)
    ):
        voice = talk[at : at + length * RATE]
        voice = voice * (noise * 10 ** (10 / 20) / level(voice))
        parts.append(voice + hiss(length, noise, SEED + n + number))
        truths.append((at // 320, speech(voice)))
        at += length * RATE
    return np.concatenate(parts).astype("float32"), truths, (seconds - changed) * RATE


def noise_changes(sounds: list[Audio]) -> list[dict[str, Any]]:
    rows = []
    n = 0
    for direction in ("falls", "rises"):
        for fall in (8, 12, 16, 22):
            for share in (0.05, 0.1, 0.12, 0.2, 0.3, 0.5):
                for seconds in (300, 600):
                    n += 1
                    sound, truths, _ = changed_noise(sounds, direction, fall, share, seconds, n)
                    pieces, loud = choose(sound)
                    seen = covered(pieces, len(sound) // 320)
                    parts = [
                        float((seen[at : at + len(t)] & t[: len(seen) - at]).sum() / t.sum())
                        for at, t in truths
                    ]
                    rows.append(
                        {
                            "noise": direction,
                            "by_db": fall,
                            "share": share,
                            "seconds": seconds,
                            "speech_given_first": parts[0],
                            "speech_given_second": parts[1],
                            "noisy": loud,
                            "whole": bool(whole(pieces, sound)),
                        }
                    )
    return rows


def aligned_lines(n: int, clean: Audio) -> list[tuple[str, int, int]]:
    """(speaker, first sample, last sample) of each line of visit `n`: the script's lines fitted
    to the pauses in the rendered audio by their lengths."""
    script = yaml.safe_load((SCRIPTS / f"visit_{n}.yaml").read_text())["lines"]
    loud = stretches._loudness(clean)
    quiet = loud < 3 * np.percentile(loud, 3)
    edges = np.flatnonzero(np.diff(np.concatenate([[False], quiet, [False]]).astype(np.int8)))
    inner = [
        (a, b)
        for a, b in zip(edges[::2], edges[1::2], strict=True)
        if b - a >= 20 and a > 25 and b < len(loud) - 25
    ]
    gaps = [(0, 25), *inner, (len(loud) - 25, len(loud))]
    who = [line["speaker"] for line in script]
    size = [len(line["text"]) for line in script]
    speed = {w: 16.0 for w in who}  # characters a second, fitted as the lines are
    count = len(script)
    found: list[tuple[int, int]] = []
    for _ in range(4):
        best = np.full((count + 1, len(gaps)), np.inf)
        back = np.zeros((count + 1, len(gaps)), dtype=int)
        best[0, 0] = 0
        for i in range(1, count + 1):
            want = size[i - 1] / speed[who[i - 1]]
            for j in range(1, len(gaps)):
                long = np.array([(gaps[j][0] - gaps[q][1]) / 50 for q in range(j)])
                cost = best[i - 1, :j] + (long - want) ** 2 / want
                back[i, j] = int(np.argmin(cost))
                best[i, j] = cost[back[i, j]]
        j, found = len(gaps) - 1, []
        for i in range(count, 0, -1):
            q = int(back[i, j])
            found.append((int(gaps[q][1]), int(gaps[j][0])))
            j = q
        found.reverse()
        for w in speed:
            mine = [i for i in range(count) if who[i] == w]
            took = sum(found[i][1] - found[i][0] for i in mine) / 50
            speed[w] = sum(size[i] for i in mine) / took
    return [(w, a * 320, b * 320) for w, (a, b) in zip(who, found, strict=True)]


def quiet_speaker_sound(
    clean: Audio, lines: list[tuple[str, int, int]], drop: int, under: int, seed: int
) -> tuple[Audio, dict[bool, list[tuple[int, Audio]]]]:
    """Everyone but the doctor `drop` dB quieter, silent between lines, over noise `under` dB
    below the doctor."""
    sound = np.zeros_like(clean)
    truths: dict[bool, list[tuple[int, Audio]]] = {True: [], False: []}
    for who, a, b in lines:
        part = clean[a:b]
        quiet = who != "doctor"
        sound[a:b] = part * (10 ** (-drop / 20) if quiet else 1.0)
        truth = stretches._loudness(part) > np.sqrt((part**2).mean()) * 10 ** (-SPEECH_DB / 20)
        truths[quiet].append((a // 320, truth))
    doctor = np.concatenate([clean[a:b] for who, a, b in lines if who == "doctor"])
    noise = hiss(len(sound) / RATE, float(np.sqrt((doctor**2).mean())) / 10 ** (under / 20), seed)
    return sound + noise[: len(sound)], truths


def quiet_speaker(sounds: list[Audio]) -> list[dict[str, Any]]:
    lines = [aligned_lines(n, sound) for n, sound in enumerate(sounds, 1)]
    rows = []
    for under in (25, 15, 10):
        for drop in (6, 12, 18):
            for n, sound in enumerate(sounds, 1):
                mixed, truths = quiet_speaker_sound(sound, lines[n - 1], drop, under, SEED + n)
                pieces, loud = choose(mixed)
                seen = covered(pieces, len(mixed) // 320 + 1)
                left = {
                    quiet: 1
                    - sum((t & seen[at : at + len(t)]).sum() for at, t in parts)
                    / sum(t.sum() for _, t in parts)
                    for quiet, parts in truths.items()
                }
                rows.append(
                    {
                        "quieter_db": drop,
                        "noise_under_db": under,
                        "visit": n,
                        "quiet_speech_left_out": float(left[True]),
                        "other_speech_left_out": float(left[False]),
                        "noisy": loud,
                    }
                )
    return rows


def steady_noise(sounds: list[Audio]) -> list[dict[str, Any]]:
    rows = []
    for under in (10, 5, 0, -5):
        for n, sound in enumerate(sounds, 1):
            mixed = noisy(sound, np.random.default_rng(SEED + n), level(sound) / 10 ** (under / 20))
            pieces, loud = choose(mixed)
            rows.append(
                {
                    "noise_under_db": under,
                    "visit": n,
                    "speech_given": given(pieces, speech(sound)),
                    "noisy": loud,
                    "above_noise": above_noise(mixed),
                }
            )
    return rows


def coloured(seconds: float, colour: float, seed: int, above: float = 0.0) -> Audio:
    """Steady noise whose power falls as 1/frequency**colour, with nothing under `above` Hz."""
    count = round(seconds * RATE)
    frequency = np.fft.rfftfreq(count, 1 / RATE)
    spectrum = np.fft.rfft(np.random.default_rng(seed).normal(size=count))
    spectrum *= np.where(frequency > above, np.maximum(frequency, 1.0) ** (-colour / 2), 0)
    sound = np.fft.irfft(spectrum, count)
    return (sound * 0.02 / np.sqrt((sound**2).mean())).astype("float32")


def hum(seconds: float, seed: int) -> Audio:
    time_ = np.arange(round(seconds * RATE)) / RATE
    mains = 50 + np.random.default_rng(seed).uniform(-0.1, 0.1)
    sound = np.sum([np.sin(2 * np.pi * mains * k * time_ + k) / k for k in range(1, 40)], axis=0)
    return (sound * 0.02 / np.sqrt((sound**2).mean())).astype("float32")


EMPTY = {
    "white": lambda s, seed: coloured(s, 0, seed),
    "pink": lambda s, seed: coloured(s, 1, seed),
    "brown": lambda s, seed: coloured(s, 2, seed),
    "ventilation": lambda s, seed: coloured(s, 5 / 3, seed, above=80),
    "hum": hum,
}
TAPS = (("none", 0, 0), ("one 20 ms", 20, 1), ("one 50 ms", 50, 1), ("five 50 ms", 50, 5))


def tapped(sound: Audio, ms: int, times: int, seed: int) -> Audio:
    out = sound.copy()
    length = RATE * ms // 1000
    rng = np.random.default_rng(seed)
    for n in range(times):
        at = int((n + 0.5) / times * len(out))
        out[at : at + length] += (rng.normal(size=length) * 0.3).astype("float32")
    return np.clip(out, -1, 1)


def empty_rooms() -> list[dict[str, Any]]:
    rows = []
    for minutes in (1, 10):
        for name, make in EMPTY.items():
            for seed in (SEED, SEED + 1):
                sound = make(minutes * 60, seed)
                for tap, ms, times in TAPS:
                    heard = tapped(sound, ms, times, seed) if times else sound
                    pieces, loud = choose(heard)
                    standing, _ = stretches.measure(heard)
                    rows.append(
                        {
                            "noise": name,
                            "minutes": minutes,
                            "tap": tap,
                            "seed": seed,
                            "stretches": len(pieces),
                            "noisy": bool(loud),
                            "highest_standing": float(standing.max()),
                        }
                    )
    return rows


def noise_steps() -> list[dict[str, Any]]:
    """An empty room where a fan starts or stops: nothing is said, so anything heard is waste
    that the model may write lines for."""
    rows = []
    for direction in ("starts", "stops"):
        for step in (8, 16, 22):
            quiet = 0.02 * 10 ** (-step / 20)
            noises = (quiet, 0.02) if direction == "starts" else (0.02, quiet)
            sound = np.concatenate([hiss(150, rms, SEED + n) for n, rms in enumerate(noises)])
            pieces, loud = choose(sound)
            rows.append(
                {
                    "fan": direction,
                    "by_db": step,
                    "seconds_heard": float(sum(b - a for a, b in pieces)),
                    "noisy": loud,
                }
            )
    return rows


def silences() -> list[dict[str, Any]]:
    rng = np.random.default_rng(SEED)
    rows = []
    for name, sound in (
        ("zeros", np.zeros(60 * RATE, dtype="float32")),
        ("dither", (rng.integers(-1, 2, size=60 * RATE) / 32768).astype("float32")),
    ):
        pieces, loud = choose(sound)
        rows.append({"sound": name, "stretches": len(pieces), "noisy": loud})
    return rows


def two_hours() -> float:
    sound = np.concatenate([coloured(6, 0, SEED) * 10, coloured(6, 0, SEED) * 0.25])
    long = np.tile(sound, 600)
    start = time.perf_counter()
    stretches.stretches(long)
    return time.perf_counter() - start


# i: a one-word answer, then a long silence.

QUESTION = "How many of these tablets do you take in a day?"
ANSWERS = ("Two", "Ten", "Six", "No", "Yes", "Yep", "Up", "Bit", "Hot", "Eight")
VOICES = ("Samantha", "Daniel", "Karen", "Moira", "Rishi", "Aman", "Fred")
SPEEDS = (175, 260, 300)  # words a minute: normal and fast


def said(folder: Path, voice: str, speed: int, text: str) -> Audio:
    """`text` in a voice of the Mac, with the silence around it taken off."""
    aiff, wav = folder / "said.aiff", folder / "said.wav"
    subprocess.run(["/usr/bin/say", "-v", voice, "-r", str(speed), "-o", aiff, text], check=True)
    convert(aiff, wav)
    mix_to_mono(wav)
    sound = _read(wav)
    loud = stretches._loudness(sound)
    at = np.flatnonzero(loud > loud.max() / 10)
    return sound[at[0] * 320 : (at[-1] + 1) * 320]


def weak_echo(sound: Audio) -> Audio:
    """An echo that dies in 0.2 s, 10 dB under the voice."""
    count = RATE // 2
    time_ = np.arange(count) / RATE
    tail = np.random.default_rng(SEED).normal(size=count) * np.exp(-6.9 * time_ / 0.2)
    tail *= np.sqrt(0.1 / np.sum(tail**2))
    tail[0] = 1
    size = len(sound) + count
    out = np.fft.irfft(np.fft.rfft(sound, size) * np.fft.rfft(tail, size), size)
    return out[: len(sound)].astype("float32")


def short_answers(sounds: list[Audio], folder: Path) -> list[dict[str, Any]]:
    """A question, a second, one word, then 12 s or more of quiet."""
    base = level(sounds[0])
    before, after = sounds[0][20 * RATE : 35 * RATE], sounds[0][60 * RATE : 70 * RATE]
    question = said(folder, "Samantha", 175, QUESTION)
    question = question * (base / level(question))
    words = []
    for voice in VOICES:
        for text in ANSWERS:
            for speed in SPEEDS:
                word = said(folder, voice, speed, text)
                if 0.12 <= len(word) / RATE <= 0.4:
                    words.append(word * (base / float(np.sqrt(np.mean(word**2)))))
    quiet = np.zeros(RATE, "float32")
    silence = np.zeros(14 * RATE, "float32")
    rows = []
    for under in (20, 30, 40):
        for echo in (False, True):
            for drop in (0, 6):
                lost = 0
                for n, word in enumerate(words):
                    word = word * 10 ** (-drop / 20)
                    sound = np.concatenate([before, quiet, question, quiet, word, silence, after])
                    at = (len(before) + 2 * RATE + len(question)) / RATE
                    if echo:
                        sound = weak_echo(sound)
                    noise = hiss(len(sound) / RATE, base * 10 ** (-under / 20), SEED + n)
                    pieces, _ = choose(sound + noise[: len(sound)])
                    middle = at + len(word) / RATE / 2
                    lost += not any(a <= middle <= b for a, b in pieces)
                rows.append(
                    {
                        "noise_under_db": under,
                        "echo": echo,
                        "answer_quieter_db": drop,
                        "answers": len(words),
                        "lost": lost,
                    }
                )
    return rows


def noise_comes_up(sounds: list[Audio], kind: str) -> list[dict[str, Any]]:
    """j: the voice stays as it was and the noise rises for part of a visit. `hiss` is the
    visits' own noise; `fan` has most of its power under the voices' bands."""
    rows = []
    for over in (-5, 0, 5, 10):
        for seconds in (20, 60, 150):
            for n, sound in enumerate(sounds, 1):
                count = len(sound)
                for where, first in (("middle", (count // RATE - seconds) // 2), ("end", -1)):
                    start = count // RATE - seconds if first < 0 else first
                    if kind == "hiss":
                        risen = hiss(count / RATE, 1.0, SEED + 10 + n)[:count]
                    else:
                        risen = coloured(count / RATE, 5 / 3, SEED + 10 + n)[:count] / 0.02
                    gate = np.zeros(count, "float32")
                    gate[start * RATE : (start + seconds) * RATE] = 1
                    room_noise = hiss(
                        count / RATE, level(sound) / 10 ** (QUIET_ROOM_DB / 20), SEED + n
                    )[:count]
                    mixed = sound + room_noise + risen * level(sound) * 10 ** (over / 20) * gate
                    pieces, loud = choose(mixed.astype("float32"))
                    truth = speech(sound)
                    part = np.zeros_like(truth)
                    part[start * 50 : (start + seconds) * 50] = truth[
                        start * 50 : (start + seconds) * 50
                    ]
                    rows.append(
                        {
                            "noise_over_db": over,
                            "seconds": seconds,
                            "where": where,
                            "visit": n,
                            "speech_given": given(pieces, part),
                            "noisy": loud,
                            "near_talk_in_the_loud_part": near_talk(
                                mixed.astype("float32"), start * 50, (start + seconds) * 50
                            ),
                        }
                    )
    return rows


def next_to_silence(sounds: list[Audio], folder: Path) -> list[dict[str, Any]]:
    """k: a minute of talk, then five minutes of almost digital silence, as a file holds it and
    through AAC."""
    rows = []
    for n, sound in enumerate(sounds, 1):
        rng = np.random.default_rng(SEED + n)
        whole_sound = (rng.normal(size=360 * RATE) * 0.2 / 32768).astype("float32")
        whole_sound[: 60 * RATE] += sound[: 60 * RATE]
        wav = _write(folder / "quiet.wav", whole_sound)
        aac, back = folder / "quiet.m4a", folder / "back.wav"
        subprocess.run(["/usr/bin/afconvert", "-f", "m4af", "-d", "aac", wav, aac], check=True)
        convert(aac, back)
        mix_to_mono(back)
        for form, path in (("wav", wav), ("aac", back)):
            pieces, loud = choose(_read(path))
            rows.append(
                {
                    "visit": n,
                    "form": form,
                    "speech_given": given(pieces, speech(sound[: 60 * RATE])),
                    "silence_seconds_heard": float(sum(max(0, b - max(a, 61)) for a, b in pieces)),
                    "noisy": loud,
                }
            )
    return rows


def two_hour_memory(sounds: list[Audio], folder: Path) -> dict[str, float]:
    """The largest a fresh process gets, reading a two hour recording and choosing its pieces."""
    talk = np.concatenate(sounds)
    count = 2 * 60 * 60 * RATE
    path = _write(folder / "two_hours.wav", np.tile(talk, count // len(talk) + 1)[:count])
    code = (
        "import resource, sys; from pathlib import Path; "
        "from listener import listen, stretches; "
        "peak = lambda: resource.getrusage(resource.RUSAGE_SELF).ru_maxrss; "
        "sound = listen.read_wav(Path(sys.argv[1])); read = peak(); "
        "stretches.stretches(sound); print(read, peak())"
    )
    asked = subprocess.run(
        [sys.executable, "-c", code, str(path)],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    read, chosen = (int(n) / 1024**3 for n in asked.stdout.split())  # bytes on macOS
    return {"gib_after_reading": read, "gib_after_choosing": chosen}


# m: taps and typing while nobody speaks. n: one voice much closer than the rest.

# name: (a second, length of one in ms, loudness, evenly spaced)
KEYS = {
    "a tap every 6 s": (1 / 6, 30, 0.2, True),
    "a tap every 3 s": (1 / 3, 30, 0.2, True),
    "a key every second": (1, 15, 0.1, True),
    "typing, 4 a second": (4, 15, 0.1, False),
    "typing, 5 a second": (5, 15, 0.1, False),
    "typing, 7 a second, soft": (7, 15, 0.03, False),
}


def keys(seconds: float, kind: str, seed: int) -> Audio:
    """Taps or keys: short bursts of noise that die away."""
    a_second, ms, loudness, even = KEYS[kind]
    rng = np.random.default_rng(seed)
    out = np.zeros(int(seconds * RATE), "float32")
    at = 0.5
    while True:
        at += 1 / a_second if even else rng.exponential(1 / a_second)
        first, length = int(at * RATE), RATE * ms // 1000
        key = rng.normal(size=length) * np.exp(-np.arange(length) / (length / 4))
        if first + length >= len(out):
            return out
        out[first : first + length] += (key * loudness * rng.uniform(0.5, 1.2)).astype("float32")


def keys_in_a_silence(sounds: list[Audio], kind: str, seed: int) -> Audio:
    """30 s of talk, 60 s with nobody speaking but the taps or keys, 20 s of talk."""
    sound = sounds[seed % 5]
    silence = keys(60, kind, seed)
    mixed = np.concatenate([sound[20 * RATE : 50 * RATE], silence, sound[60 * RATE : 80 * RATE]])
    under = (25, 20, 30, 40)[seed % 4]
    noise = hiss(len(mixed) / RATE, level(sound) * 10 ** (-under / 20), seed)
    return (mixed + noise[: len(mixed)]).astype("float32")


def seconds_heard_in_the_silence(sounds: list[Audio]) -> list[dict[str, Any]]:
    rows = []
    for kind in KEYS:
        for seed in range(SEED, SEED + 4):
            pieces, loud = choose(keys_in_a_silence(sounds, kind, seed))
            heard = sum(max(0, min(b, 89) - max(a, 31)) for a, b in pieces)
            rows.append({"kind": kind, "seed": seed, "seconds": float(heard), "noisy": loud})
    return rows


def one_close_voice(sounds: list[Audio]) -> list[dict[str, Any]]:
    """One voice 12 or 18 dB closer than the rest for a while, noise 25 dB under the others."""
    rows = []
    for n, sound in enumerate(sounds, 1):
        for closer in (12, 18):
            for seconds in (12, 20, 40):
                mixed = sound * 10 ** (-closer / 20)
                at = len(mixed) // 2
                mixed[at : at + seconds * RATE] = sounds[n % 5][40 * RATE : (40 + seconds) * RATE]
                under = level(sound) * 10 ** (-(closer + QUIET_ROOM_DB) / 20)
                noise = hiss(len(mixed) / RATE, under, SEED + n)[: len(mixed)]
                _, loud = choose((mixed + noise).astype("float32"))
                rows.append({"visit": n, "closer_db": closer, "seconds": seconds, "noisy": loud})
    return rows


# With the model.


def _score(truth: str, heard: Heard) -> dict[str, Any]:
    import jiwer

    got = " ".join(s.text for s in heard.sentences)
    return {
        "word_error_rate": float(jiwer.wer(normalise(truth), normalise(got))),
        "lines": len(heard.sentences),
        "lines_not_heard": sum(not s.heard for s in heard.sentences),
        "noisy": heard.noisy,
    }


def _inside(heard: Heard, spans: Sequence[tuple[float, float]]) -> dict[str, int]:
    """Lines whose middle falls where nobody speaks."""
    mine = [
        s
        for s in heard.sentences
        if any(a + EDGE_ALLOWED < (s.start + s.end) / 2 < b - EDGE_ALLOWED for a, b in spans)
    ]
    return {
        "lines_where_nobody_speaks": len(mine),
        "of_them_marked_heard": sum(s.heard for s in mine),
    }


def with_the_model(sounds: list[Audio], folder: Path) -> dict[str, Any]:
    settings = load_settings(env={"VAULT_STAGING_DIR": str(folder / "staging")})

    def run(sound: Audio) -> tuple[Heard, float]:
        start = time.perf_counter()
        heard = hear(_write(folder / "in.wav", sound), settings=settings)
        return heard, time.perf_counter() - start

    truth = [
        json.loads((VISITS / f"visit_{n}.json").read_text())["transcript"] for n in range(1, 6)
    ]
    out: dict[str, Any] = {"a": [], "b": [], "c": [], "d": [], "g": [], "m": []}
    for kind in KEYS:
        for seed in range(SEED, SEED + 4):
            heard, _ = run(keys_in_a_silence(sounds, kind, seed))
            spoken = [s for s in heard.sentences if not 31 < (s.start + s.end) / 2 < 89]
            out["m"].append(
                {
                    "kind": kind,
                    "seed": seed,
                    **_inside(heard, [(30, 90)]),
                    "lines_of_talk": len(spoken),
                    "of_them_marked": sum(not s.heard for s in spoken),
                    "noisy": heard.noisy,
                }
            )
            print("m", out["m"][-1], flush=True)
    for n, sound in enumerate(sounds, 1):
        first, seconds = run(sound)
        again, _ = run(sound)
        out["a"].append(
            {
                "visit": n,
                "seconds": seconds,
                "same_twice": first == again,
                **_score(truth[n - 1], first),
            }
        )
        print("a", out["a"][-1], flush=True)
    for n, sound in enumerate(sounds, 1):
        mixed = room(sound, SEED + n)
        clean = room_clean(sound)
        heard, _ = run(mixed)
        out["b"].append(
            {"visit": n, **_score(truth[n - 1], heard), **_inside(heard, room_pauses(clean))}
        )
        print("b", out["b"][-1], flush=True)
    quiet = level(sounds[0]) / 10 ** (QUIET_ROOM_DB / 20)
    for name, talk, silence in (("45 s silence", 30, 45), ("5 min left running", 30, 300)):
        voice = np.concatenate([sounds[0][: talk * RATE], np.zeros(silence * RATE, "float32")])
        heard, _ = run(voice + hiss(len(voice) / RATE, quiet, SEED)[: len(voice)])
        out["c"].append(
            {
                "case": name,
                "lines": len(heard.sentences),
                "noisy": heard.noisy,
                **_inside(heard, [(talk, talk + silence)]),
            }
        )
        print("c", out["c"][-1], flush=True)
    for direction, fall, share in (("falls", 12, 0.1), ("falls", 22, 0.05), ("rises", 16, 0.1)):
        sound, _, change = changed_noise(sounds, direction, fall, share, 300, 1)
        heard, _ = run(sound)
        after = [s for s in heard.sentences if s.start >= change / RATE]
        out["d"].append(
            {
                "noise": direction,
                "by_db": fall,
                "share": share,
                "lines_after_the_change": len(after),
                "of_them_marked_heard": sum(s.heard for s in after),
                "noisy": heard.noisy,
            }
        )
        print("d", out["d"][-1], flush=True)
    out["j"] = []
    third, count = sounds[2], len(sounds[2])
    for over in (0, 10):
        gate = np.zeros(count, "float32")
        gate[count - 150 * RATE :] = 1
        risen = hiss(count / RATE, level(third) * 10 ** (over / 20), SEED + 13)[:count] * gate
        heard, _ = run((third + risen).astype("float32"))
        out["j"].append({"noise_over_db": over, **_score(truth[2], heard)})
        print("j", out["j"][-1], flush=True)
    for name in EMPTY:
        heard, seconds = run(tapped(EMPTY[name](60, SEED), 50, 1, SEED))
        out["g"].append(
            {"noise": name, "lines": len(heard.sentences), "noisy": heard.noisy, "seconds": seconds}
        )
        print("g", out["g"][-1], flush=True)
    size = (
        "from listen import model_path; from pathlib import Path; "
        "print(sum(f.stat().st_size for f in Path(model_path()).rglob('*') if f.is_file()))"
    )
    asked = subprocess.run(
        [str(settings.listener_python), "-c", size],
        cwd=ROOT / "listener",
        capture_output=True,
        text=True,
        check=True,
    )
    out["model_gb"] = int(asked.stdout) / 1e9
    # The largest of the listener processes; in bytes on macOS.
    out["peak_resident_mb"] = resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss / 1024**2
    return out


def real_clips(clips: Path, folder: Path) -> list[dict[str, Any]]:
    """Real people saying medicine names, from a folder outside this repo: `clips.json` lists
    each clip's id and the names in it, `clips/` holds the sound. Only counts are kept."""
    settings = load_settings(env={"VAULT_STAGING_DIR": str(folder / "staging")})
    rows = []
    for clip in json.loads((clips / "clips.json").read_text())["clips"]:
        heard = hear(clips / "clips" / f"{clip['id']}.wav", settings=settings)
        names = [normalise(name) for name in clip["names"]]
        named = [
            s
            for s in heard.sentences
            if any(f" {name} " in f" {normalise(s.text)} " for name in names)
        ]
        rows.append(
            {
                "has_a_name": bool(names),
                "lines": len(heard.sentences),
                "marked": sum(not s.heard for s in heard.sentences),
                "lines_with_the_name_written_right": len(named),
                "of_them_marked": sum(not s.heard for s in named),
            }
        )
    return rows


def room_clean(sound: Audio) -> Audio:
    """The visit with its pauses put in and nothing else: where `in_a_room` put them."""
    out = sound.astype("float64")
    for share in (2 / 3, 1 / 3):
        middle, reach, step = int(len(out) * share), 10 * RATE, RATE // 10
        starts = range(middle - reach, middle + reach, step)
        cut = min(starts, key=lambda i: float(np.abs(out[i : i + step]).mean())) + step // 2
        out = np.concatenate([out[:cut], np.zeros(PAUSE_SECONDS * RATE), out[cut:]])
    return out


def summary(body: dict[str, Any]) -> None:
    d = body["d_noise_changes"]
    bad = [
        r
        for r in d
        if min(r["speech_given_first"], r["speech_given_second"]) < 0.98
        and not (r["noisy"] and r["whole"])
    ]
    print("a", [(round(r["speech_given"], 4), r["noisy"]) for r in body["a_as_they_are"]])
    print("b", [(round(r["seconds_heard"]), r["noisy"]) for r in body["b_room"]])
    for gap in (20, 45, 75, 120, 300):
        rows = [r for r in body["c_long_silences"] if r["silence"] == gap]
        least = min(r["speech_given"] for r in rows)
        most = max(r["silence_seconds_heard"] for r in rows)
        flagged = sum(r["noisy"] for r in rows)
        print(f"c {gap}s: speech given >= {least:.4f}, silence heard <= {most} s, noisy {flagged}")
    print("c left running", body["c_left_running"])
    print(f"d: {len(d)} cases, failing {len(bad)}, noisy {sum(r['noisy'] for r in d)}")
    for r in bad:
        print("  ", r)
    for under in (25, 15, 10):
        for drop in (6, 12, 18):
            rows = [
                r
                for r in body["e_quiet_speaker"]
                if (r["quieter_db"], r["noise_under_db"]) == (drop, under)
            ]
            left = [r["quiet_speech_left_out"] for r in rows]
            print(
                f"e {drop} dB quieter, noise {under}: left out mean {np.mean(left):.2%} worst "
                f"{max(left):.2%}, others {max(r['other_speech_left_out'] for r in rows):.2%}, "
                f"noisy {sum(r['noisy'] for r in rows)}"
            )
    for under in (10, 5, 0, -5):
        rows = [r for r in body["f_steady_noise"] if r["noise_under_db"] == under]
        print(
            f"f {under} dB: speech given >= {min(r['speech_given'] for r in rows):.4f}, "
            f"noisy {sum(r['noisy'] for r in rows)}/5"
        )
    g = body["g_empty_rooms"]
    heard = sum(r["stretches"] > 0 for r in g)
    quiet = sum(not r["noisy"] for r in g)
    highest = max(r["highest_standing"] for r in g)
    print(f"g: {len(g)} cases, with stretches {heard}, not noisy {quiet}, highest {highest:.3f}")
    print("h", body["h_silence"])
    i = body["i_short_answers"]
    print(f"i: {sum(r['answers'] for r in i)} answers, lost {sum(r['lost'] for r in i)}")
    for kind in ("j_noise_comes_up", "fan_noise_comes_up"):
        for over in (-5, 0, 5, 10):
            rows = [r for r in body[kind] if r["noise_over_db"] == over]
            print(
                f"{kind} {over:+d} dB: {len(rows)} cases, not noisy "
                f"{sum(not r['noisy'] for r in rows)}, speech given >= "
                f"{min(r['speech_given'] for r in rows):.4f}"
            )
    for form in ("wav", "aac"):
        rows = [r for r in body["k_next_to_silence"] if r["form"] == form]
        print(
            f"k {form}: silence heard <= {max(r['silence_seconds_heard'] for r in rows):.2f} s, "
            f"speech given >= {min(r['speech_given'] for r in rows):.4f}, "
            f"noisy {sum(r['noisy'] for r in rows)}"
        )
    print("l", body["l_covering"])
    for kind in KEYS:
        seconds = [
            r["seconds"] for r in body["m_seconds_heard_in_the_silence"] if r["kind"] == kind
        ]
        print(f"m {kind}: seconds of silence heard {min(seconds):.0f} to {max(seconds):.0f}")
    n = body["n_one_close_voice"]
    print(f"n: {len(n)} cases, called noisy {sum(r['noisy'] for r in n)}")
    j = [r["near_talk_in_the_loud_part"] for r in body["j_noise_comes_up"]]
    quiet_rows = [*body["a_as_they_are"], *body["b_room"]]
    print(
        f"near talk: clear and room <= {max(r['near_talk'] for r in quiet_rows):.3f}, "
        f"loud part >= {min(j):.3f}"
    )
    print("two hours", body["two_hour_memory"])
    print("fan in an empty room", body["noise_steps_in_empty_rooms"])

    def above(rows: list[dict[str, Any]], under: Sequence[int] = ()) -> list[float]:
        return [r["above_noise"] for r in rows if not under or r["noise_under_db"] in under]

    f = body["f_steady_noise"]
    print(
        f"above noise: clean >= {min(above(body['a_as_they_are'])):.2f}, room >= "
        f"{min(above(body['b_room'])):.2f}, 10 dB {min(above(f, (10,))):.2f} to "
        f"{max(above(f, (10,))):.2f}, 5 dB and worse <= {max(above(f, (5, 0, -5))):.2f}"
    )
    print(f"two hours chosen in {body['two_hours_seconds']:.1f} s")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", action="store_true", help="also run the real listener")
    ap.add_argument("--clips", type=Path, help="a folder of real clips, for --model")
    ap.add_argument("--results", type=Path, default=RESULTS)
    args = ap.parse_args()
    meta = run_meta((*DEFAULT_DIRTY_PATHS, "listener"))
    with tempfile.TemporaryDirectory() as made:
        folder = assert_safe_path(Path(made))
        sounds = visits(folder)
        body: dict[str, Any] = {
            "a_as_they_are": as_they_are(sounds),
            "b_room": in_the_room(sounds),
            "c_long_silences": long_silences(sounds),
            "c_left_running": left_running(sounds),
            "d_noise_changes": noise_changes(sounds),
            "e_quiet_speaker": quiet_speaker(sounds),
            "f_steady_noise": steady_noise(sounds),
            "g_empty_rooms": empty_rooms(),
            "h_silence": silences(),
            "noise_steps_in_empty_rooms": noise_steps(),
            "i_short_answers": short_answers(sounds, folder),
            "j_noise_comes_up": noise_comes_up(sounds, "hiss"),
            "fan_noise_comes_up": noise_comes_up(sounds, "fan"),
            "k_next_to_silence": next_to_silence(sounds, folder),
            "two_hours_seconds": two_hours(),
            "two_hour_memory": two_hour_memory(sounds, folder),
            "m_seconds_heard_in_the_silence": seconds_heard_in_the_silence(sounds),
            "n_one_close_voice": one_close_voice(sounds),
        }
        body["l_covering"] = dict(COVERING)
        summary(body)
        if args.model:
            body["model"] = "mlx-community/whisper-large-v3-turbo@a4aaeec0636e"
            body["with_the_model"] = with_the_model(sounds, folder)
            if args.clips:
                rows = real_clips(assert_safe_path(args.clips), folder)
                total = {
                    key: sum(row[key] for row in rows)
                    for key in (
                        "lines",
                        "marked",
                        "lines_with_the_name_written_right",
                        "of_them_marked",
                    )
                }
                named = [row for row in rows if row["has_a_name"]]
                total["clips"] = len(rows)
                total["lines_of_clips_with_a_name"] = sum(row["lines"] for row in named)
                total["of_those_marked"] = sum(row["marked"] for row in named)
                body["real_clips"] = total
                print("real clips", total, flush=True)
    # Not a plain import: the type check would follow it into the model's own environment.
    listen = importlib.import_module("listener.listen")
    rule = {
        "stands_out": stretches._STANDS_OUT,
        "too_close": stretches._TOO_CLOSE,
        "pause_seconds": stretches._PAUSE,
        "edge_seconds": stretches._EDGE,
        "longest_piece_seconds": stretches.LONGEST,
        "noise_window_seconds": stretches._NOISE_WINDOW,
        "noise_near_talk": stretches._NEAR_TALK,
        "noise_even": stretches._EVEN,
        "unsure_under": listen.UNSURE,
        "unsure_words_under": listen.UNSURE_WORDS,
        "shortest_left_out_seconds": stretches.SHORTEST_LEFT_OUT,
        "speech_db_in_the_truth": SPEECH_DB,
    }
    record = {
        "rule": rule,
        "date": meta.date,
        "commit": meta.commit,
        "code_dirty": meta.code_dirty,
        "machine": meta.machine,
        "os": meta.os,
        "python": meta.python,
        "seed": SEED,
        **body,
    }
    name = f"{meta.date}_listener{'' if args.model else '_seconds'}_{meta.commit}.json"
    path = assert_safe_path(args.results) / name
    path.write_text(json.dumps(record, indent=1) + "\n")
    print("->", path)


if __name__ == "__main__":
    main()
