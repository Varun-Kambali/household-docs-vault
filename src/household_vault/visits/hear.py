"""A recording becomes numbered sentences with start times.

The speech model runs in a program of its own (`listener/listen.py`, with its own environment), so
its memory is given back when it ends and a crash cannot take the app with it. macOS's `afconvert`
first makes a 16 kHz mono WAV in a private folder under the staging root; the original is only
read. Nothing the program prints is kept: what was said must not reach a log or an error.
"""

from __future__ import annotations

import json
import math
import os
import re
import shutil
import signal
import subprocess
import tempfile
import time
import wave
from collections.abc import Callable, Sequence
from contextlib import suppress
from dataclasses import dataclass
from itertools import groupby
from pathlib import Path
from typing import Any, Literal

import numpy as np

from household_vault.config import Settings, source_root

AFCONVERT = "/usr/bin/afconvert"
LONGEST_SECONDS = 2 * 60 * 60
_CONVERT_SECONDS = 300
_ROOM = 1 << 30  # less free than this after a failed conversion: the disk, not the file
_LOOK_SECONDS = 0.2  # how often a running listener is checked on
# The listener ends itself this long after the app's limit, for when no app is left to end it.
_OWN_LIMIT_SPARE = 30
# A phrase said this often in a row, over this many words or more, is the model going round.
_TIMES, _WORDS = 3, 8
_RECITED = 6  # this many of the given names in their given order is the list read back

# A line as the listener gives it: start, end, text, and whether the listener doubts it: timed past
# what was heard, or unsure.
Line = tuple[float, float, str, bool]
# The lines, whether the room was noisy, and the parts that were not heard.
Answer = tuple[list[Line], bool, tuple[tuple[float, float], ...]]
# `crashed`: the listener ended. `not_made`: the sound could not be made ready this time.
Why = Literal["cannot_open", "not_made", "crashed", "too_long", "not_set_up"]


class HearingFailed(Exception):
    """A recording could not be heard. The message is only the reason, never what was in it."""

    def __init__(self, why: Why) -> None:
        super().__init__(why)
        self.why: Why = why


class Stopped(Exception):
    """The caller no longer wants the recording heard; the listener has been ended."""


@dataclass(frozen=True)
class Sentence:
    idx: int
    start: float
    end: float
    text: str
    heard: bool  # False: a loop, the list read back, past the end, or unsure; not to be used


@dataclass(frozen=True)
class Heard:
    sentences: tuple[Sentence, ...]
    noisy: bool  # the room was too loud to find the pauses: parts may be missing
    left_out: tuple[tuple[float, float], ...]  # not heard by the model, a second or more each
    seconds: float  # the length of the whole recording


def hear(
    sound: Path,
    names: Sequence[str] = (),
    between: Sequence[tuple[float, float]] | None = None,
    *,
    settings: Settings,
    stop: Callable[[], bool] = lambda: False,
) -> Heard:
    """What `sound` says. `names` is a word list for the model, `between` the stretches to hear,
    in seconds and in order.
    `stop` is asked while the listener runs; once it says yes, `Stopped` is raised."""
    script = program()
    python = settings.listener_python
    if script is None or not set_up(settings):
        raise HearingFailed("not_set_up")
    settings.staging_dir.mkdir(parents=True, exist_ok=True)
    # Under staging, so the sweep at start-up removes what a killed app leaves behind.
    folder = Path(tempfile.mkdtemp(prefix=".hear-", dir=settings.staging_dir))
    try:
        wav = folder / "sound.wav"
        convert(sound, wav)
        seconds = _length(wav)
        if seconds > LONGEST_SECONDS:
            raise HearingFailed("too_long")
        mix_to_mono(wav)
        asked = seconds if between is None else min(seconds, sum(b - a for a, b in between))
        limit = time_limit(asked)
        request = {
            "sound": str(wav),
            "names": list(names),
            "between": None if between is None else [list(x) for x in between],
            "limit": math.ceil(limit) + _OWN_LIMIT_SPARE,
            "app": os.getpid(),  # the listener ends itself when this is no longer its parent
        }
        lines, noisy, left_out = _ask(python, script, request, limit, stop)
    finally:
        shutil.rmtree(folder, ignore_errors=True)
    sentences = _sentences(lines, names)
    return Heard(sentences=sentences, noisy=noisy, left_out=left_out, seconds=seconds)


def program() -> Path | None:
    """The listener's program in this checkout. An installed wheel has none."""
    root = source_root()
    return None if root is None else root / "listener" / "listen.py"


def set_up(settings: Settings) -> bool:
    """Whether there is a listener to run."""
    script = program()
    return script is not None and script.is_file() and settings.listener_python.is_file()


def time_limit(seconds: float) -> float:
    """How long hearing may take, so that one stuck recording does not hold the queue."""
    return 120 + seconds / 2


def convert(source: Path, target: Path) -> None:
    """`source` as a 16 kHz 16-bit WAV with the channels it came with."""
    command = [AFCONVERT, "-f", "WAVE", "-d", "LEI16@16000"]
    try:
        code = subprocess.run(
            [*command, str(source.resolve()), str(target)],
            check=False,
            capture_output=True,
            timeout=_CONVERT_SECONDS,
        ).returncode
    except FileNotFoundError:
        raise HearingFailed("not_set_up") from None
    except subprocess.TimeoutExpired:
        raise HearingFailed("not_made") from None  # ran past its time: it may pass
    if code != 0:
        # `afconvert` gives the same code for a file it cannot open and for a full disk.
        full = shutil.disk_usage(target.parent).free < _ROOM
        raise HearingFailed("not_made" if full else "cannot_open")


def mix_to_mono(wav: Path) -> None:
    """Average the channels of `wav`, so a voice that is on one side only is kept.

    `afconvert --mix -c 1` does this too, but it refuses a file that already has one channel.
    """
    with wave.open(str(wav), "rb") as source:
        channels = source.getnchannels()
        if channels == 1:
            return
        mixed = wav.with_name("mixed.wav")
        with wave.open(str(mixed), "wb") as out:
            out.setnchannels(1)
            out.setsampwidth(2)
            out.setframerate(source.getframerate())
            while raw := source.readframes(1 << 20):
                frames = np.frombuffer(raw, "<i2").reshape(-1, channels)
                out.writeframes(frames.mean(axis=1).astype("<i2").tobytes())
    mixed.replace(wav)


def _length(wav: Path) -> float:
    try:
        with wave.open(str(wav), "rb") as file:
            return file.getnframes() / file.getframerate()
    except (OSError, EOFError, wave.Error):
        raise HearingFailed("cannot_open") from None


def _ask(
    python: Path,
    script: Path,
    request: dict[str, Any],
    limit: float,
    stop: Callable[[], bool],
) -> Answer:
    """Run the listener once. Its errors go nowhere, since they may quote the recording."""
    if stop():
        raise Stopped
    try:
        process = subprocess.Popen(
            [str(python), "-E", str(script)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            start_new_session=True,  # a group of its own, so what it starts stops with it
            env={**os.environ, "HF_HUB_OFFLINE": "1", "HF_HUB_DISABLE_TELEMETRY": "1"},
        )
    except OSError:
        raise HearingFailed("not_set_up") from None
    output = b""
    send: bytes | None = json.dumps(request).encode()
    deadline = time.monotonic() + limit
    try:
        while (left := deadline - time.monotonic()) > 0:
            if stop():
                raise Stopped
            try:
                output, _ = process.communicate(send, timeout=min(left, _LOOK_SECONDS))
                break
            except subprocess.TimeoutExpired:
                send = None  # it has the request already
    finally:
        _stop(process)
    answer = _read_answer(output) if process.returncode == 0 else None
    if answer is None:
        raise HearingFailed("crashed")
    if answer == "not_set_up":
        raise HearingFailed("not_set_up")
    return answer


def _stop(process: subprocess.Popen[bytes]) -> None:
    with suppress(ProcessLookupError, PermissionError):
        os.killpg(process.pid, signal.SIGKILL)
    process.wait()
    for pipe in (process.stdin, process.stdout):
        if pipe:
            with suppress(OSError):
                pipe.close()


def _read_answer(output: bytes) -> Answer | Literal["not_set_up"] | None:
    """What the listener answered, or None for an answer that makes no sense. Returning rather
    than raising keeps the parser's error, which holds the whole answer, out of the traceback."""
    try:
        data = json.loads(output)
        if data.get("error") == "not_set_up":
            return "not_set_up"
        lines = [
            (
                float(x["start"]),
                float(x["end"]),
                str(x["text"]),
                bool(x.get("past", False) or x.get("unsure", False)),
            )
            for x in data["lines"]
        ]
        unheard = tuple((float(start), float(end)) for start, end in data["left_out"])
        return lines, bool(data["noisy"]), unheard
    except (ValueError, KeyError, TypeError, AttributeError):
        return None


def repeats(text: str) -> bool:
    """True when a phrase comes three times or more in a row and fills eight words or more.
    "No, no, no, no" is a person talking."""
    words = _words(text)
    for size in range(1, len(words) // _TIMES + 1):
        run = 0  # words in a row that are the same as the word one phrase back
        for i in range(size, len(words)):
            run = run + 1 if words[i] == words[i - size] else 0
            if run + size >= max(_TIMES * size, _WORDS):
                return True
    return False


def _words(text: str) -> list[str]:
    return re.findall(r"\w+", text.lower())


def _recites(text: str, names: Sequence[str]) -> bool:
    """True when six or more of the names come in the order they were given."""
    said = f" {' '.join(_words(text))} "
    places = [said.find(f" {' '.join(_words(name))} ") for name in names if _words(name)]
    # The longest rising run of places: names[i] before names[j] in the text too.
    longest: list[int] = []
    for i, place in enumerate(places):
        before = (longest[j] for j in range(i) if 0 <= places[j] < place)
        longest.append(0 if place < 0 else 1 + max(before, default=0))
    return max(longest, default=0) >= _RECITED


def _sentences(lines: list[Line], names: Sequence[str]) -> tuple[Sentence, ...]:
    ordered = sorted(
        (start, end, text.strip(), doubted) for start, end, text, doubted in lines if text.strip()
    )
    looped: list[bool] = []
    # A loop also shows as the same short line again and again, so equal neighbours count as one.
    for _, same in groupby(ordered, key=lambda line: _words(line[2])):
        texts = [line[2] for line in same]
        looped += [repeats(" ".join(texts))] * len(texts)
    return tuple(
        Sentence(n, start, end, text, not (doubted or loop or _recites(text, names)))
        for n, ((start, end, text, doubted), loop) in enumerate(
            zip(ordered, looped, strict=True), 1
        )
    )
