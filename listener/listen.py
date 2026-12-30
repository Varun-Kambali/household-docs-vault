"""The listener: a program that writes down what a recording says.

    python listener/listen.py            a request as JSON on standard input, the answer on output
    python listener/listen.py --fetch    fetch the speech model, if it is not on this Mac yet

A request is {"sound": a 16 kHz mono WAV, "names": [...], "between": [[from, to], ...] or null,
"limit": the seconds after which the program ends itself, "app": the process id of the program
that started it}. It also ends when that program does, so that no listener is left running beside
the app's next one. The
answer is {"lines": [{"start", "end", "text", "past", "unsure"}], "noisy": bool,
"left_out": [[from, to]]}, where `past` is there only if the model timed the line after the end of
what it was given (with word timing it keeps its times inside, so this is a safety net),
`unsure` only when the model was unsure of what it wrote, and `left_out` is every part of a second
or more that the model did not hear; or {"error": "not_set_up"} when the model is missing. The
names are a person's medicines, so they come in on standard input and never on the command line,
where any program on the Mac could read them.

mlx and mlx_whisper are imported inside functions, so the rest can be tested without them.
"""

from __future__ import annotations

import json
import math
import os
import signal
import sys
import threading
import time
import wave
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

import numpy as np

if __package__:
    from .stretches import RATE, cut, left_out, stretches
else:  # run as a program: this folder is on the path
    from stretches import RATE, cut, left_out, stretches

MODEL = "mlx-community/whisper-large-v3-turbo"
REVISION = "a4aaeec0636e6fef84abdcbe3544cb2bf7e9f6fb"
_MODEL_FILES = ["config.json", "weights.safetensors"]
SEED = 20261224  # Whisper samples when it is unsure; the same recording must give the same words

# The model was unsure of a line when the average log probability of what it decoded with it, or of
# the line's own words, is under these. Lines written over taps and keys fall under one of them; see
# ADR 0042 for how they were chosen.
UNSURE = -0.85
UNSURE_WORDS = -0.9
# Hears one stretch: (start, end, text) for each line, in seconds from the start of the stretch, and
# from the real model how sure it was: the two figures above.
Write = Callable[[Any], list[tuple[Any, ...]]]


class NotSetUp(Exception):
    """The speech model or its package is not on this Mac."""


def model_path() -> str | None:
    """Where the model is on this Mac, or None. Never downloads."""
    try:
        from huggingface_hub import snapshot_download

        folder = Path(
            snapshot_download(
                MODEL, revision=REVISION, allow_patterns=_MODEL_FILES, local_files_only=True
            )
        )
    except (ImportError, OSError, ValueError):
        return None
    return str(folder) if all((folder / name).is_file() for name in _MODEL_FILES) else None


def fetch() -> None:
    if model_path() is None:
        from huggingface_hub import snapshot_download

        snapshot_download(MODEL, revision=REVISION, allow_patterns=_MODEL_FILES)
    print(f"the speech model is on this Mac: {MODEL}@{REVISION[:8]}")


def word_score(segment: dict[str, Any]) -> float:
    """The mean log probability of a line's words."""
    words = [math.log(max(word["probability"], 1e-4)) for word in segment.get("words", [])]
    return sum(words) / len(words) if words else 0.0


def whisper(names: Sequence[str]) -> Write:
    try:
        import mlx.core as mx
        import mlx_whisper
    except ImportError:
        raise NotSetUp from None
    path = model_path()
    if path is None:
        raise NotSetUp
    prompt = f"A visit to the doctor. Medicines: {', '.join(names)}." if names else None

    def write(piece: Any) -> list[tuple[Any, ...]]:
        mx.random.seed(SEED)
        # The sound goes in as numbers: given a path, mlx-whisper reads it through ffmpeg.
        out = mlx_whisper.transcribe(
            piece,
            path_or_hf_repo=path,
            language="en",
            condition_on_previous_text=False,
            word_timestamps=True,
            initial_prompt=prompt,
        )
        # The model gives one figure to all the lines it decodes together, so each line's words are
        # scored too.
        return [
            (s["start"], s["end"], s["text"], s["avg_logprob"], word_score(s))
            for s in out["segments"]
        ]

    return write


def hear_lines(
    sound: Any, write: Write, between: Sequence[Sequence[float]] | None = None
) -> tuple[list[dict[str, Any]], bool, list[tuple[float, float]]]:
    """Every line the model writes, timed from the start of the recording, whether the room was
    loud, and the parts the model did not hear, so that nothing is lost without a sign. `between`
    asks for those stretches again, all of each, pauses included, unless the recording holds
    nothing to hear; what was not heard is then about those stretches only."""
    pieces, noisy = stretches(sound)
    end = len(sound) / RATE
    spans = [(0.0, end)]
    if between is not None:
        spans = [(max(0.0, a), min(end, b)) for a, b in between]
        if pieces:  # never anything from a recording with nothing to hear
            pieces = [piece for a, b in spans for piece in cut(sound, a, b)]
    unheard = [(round(a, 2), round(b, 2)) for span in spans for a, b in left_out(pieces, *span)]
    lines = []
    for a, b in pieces:  # the model is loaded by the first piece, so none means it never starts
        for start, end, text, *sure in write(sound[round(a * RATE) : round(b * RATE)]):
            if not text.strip():
                continue
            # A line the model ever timed past the end of what it was given must not count.
            line = {
                "start": round(float(min(a + start, b)), 2),
                "end": round(float(min(a + end, b)), 2),
                "text": text.strip(),
            }
            # A line that begins where the piece has already ended was not heard in it. Times are
            # written to a hundredth, so the end is allowed that much.
            if start >= b - a - 0.01:
                line["past"] = True
            if sure and (sure[0] < UNSURE or sure[1] < UNSURE_WORDS):
                line["unsure"] = True
            lines.append(line)
    return lines, noisy, unheard


def read_wav(path: Path) -> Any:
    with wave.open(str(path), "rb") as file:
        if (file.getframerate(), file.getnchannels(), file.getsampwidth()) != (RATE, 1, 2):
            raise ValueError("the sound is not a 16 kHz mono 16-bit WAV")
        raw = file.readframes(file.getnframes())
    sound = np.frombuffer(raw, "<i2").astype("float32")
    sound /= 32768  # in place: two hours is half a gigabyte
    return sound


def answer(
    request: dict[str, Any], load: Callable[[Sequence[str]], Write] = whisper
) -> dict[str, Any]:
    try:
        write = load(request["names"])
    except NotSetUp:
        return {"error": "not_set_up"}
    sound = read_wav(Path(request["sound"]))
    lines, noisy, unheard = hear_lines(sound, write, request["between"])
    return {"lines": lines, "noisy": noisy, "left_out": unheard}


def end_with(parent: int) -> None:
    """End this program when `parent`, the app that started it, is not its parent."""

    def watch() -> None:
        while os.getppid() == parent:
            time.sleep(1)
        os._exit(1)

    threading.Thread(target=watch, daemon=True).start()


def main(argv: Sequence[str]) -> None:
    if list(argv) == ["--fetch"]:
        fetch()
        return
    out = sys.stdout
    sys.stdout = sys.stderr  # whatever a library prints must not end up inside the answer
    try:
        request = json.load(sys.stdin)
        # Both before any work. The app names itself, so one that went while this program was
        # starting is seen: the parent is then no longer it.
        if "app" in request:
            end_with(int(request["app"]))
        if "limit" in request:
            signal.alarm(int(request["limit"]))  # SIGALRM ends the program, whatever it does
        json.dump(answer(request), out)
    finally:
        sys.stdout = out


if __name__ == "__main__":
    main(sys.argv[1:])
