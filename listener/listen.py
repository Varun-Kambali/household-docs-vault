"""The listener: a program that writes down what a recording says.

    python listener/listen.py            a request as JSON on standard input, the answer on output
    python listener/listen.py --fetch    fetch the speech model, if it is not on this Mac yet

A request is {"sound": a 16 kHz mono WAV, "names": [...], "between": [from, to] or null}. The
answer is {"lines": [{"start", "end", "text", "past"}], "noisy": bool}, where `past` is there
only when the model timed the line after the end of what it was given; or
{"error": "not_set_up"} when the model is missing. The names are a person's medicines, so they
come in on standard input and
never on the command line, where any program on the Mac could read them.

mlx and mlx_whisper are imported inside functions, so the rest can be tested without them.
"""

from __future__ import annotations

import json
import sys
import wave
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

import numpy as np

if __package__:
    from .stretches import RATE, cut, stretches
else:  # run as a program: this folder is on the path
    from stretches import RATE, cut, stretches

MODEL = "mlx-community/whisper-large-v3-turbo"
REVISION = "a4aaeec0636e6fef84abdcbe3544cb2bf7e9f6fb"
_MODEL_FILES = ["config.json", "weights.safetensors"]
SEED = 20261224  # Whisper samples when it is unsure; the same recording must give the same words

# Hears one stretch: (start, end, text) for each line, in seconds from the start of the stretch.
Write = Callable[[Any], list[tuple[float, float, str]]]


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

    def write(piece: Any) -> list[tuple[float, float, str]]:
        mx.random.seed(SEED)
        # The sound goes in as numbers: given a path, mlx-whisper reads it through ffmpeg.
        out = mlx_whisper.transcribe(
            piece,
            path_or_hf_repo=path,
            language="en",
            condition_on_previous_text=False,
            initial_prompt=prompt,
        )
        return [(s["start"], s["end"], s["text"]) for s in out["segments"]]

    return write


def hear_lines(
    sound: Any, write: Write, between: Sequence[float] | None = None
) -> tuple[list[dict[str, Any]], bool]:
    """Every line the model writes, timed from the start of the recording, and whether the room
    was loud. `between` asks for those seconds again, all of them, pauses included, unless the
    recording holds nothing to hear."""
    pieces, noisy = stretches(sound)
    if between is not None and pieces:  # never anything from a recording with nothing to hear
        start, end = max(0.0, between[0]), min(len(sound) / RATE, between[1])
        pieces = cut(sound, start, end)
    lines = []
    for a, b in pieces:  # the model is loaded by the first piece, so none means it never starts
        for start, end, text in write(sound[round(a * RATE) : round(b * RATE)]):
            if not text.strip():
                continue
            # Whisper sometimes times a line past the end of what it was given.
            line = {
                "start": round(float(min(a + start, b)), 2),
                "end": round(float(min(a + end, b)), 2),
                "text": text.strip(),
            }
            # A line that begins where the piece has already ended was not heard in it.
            if start >= b - a:
                line["past"] = True
            lines.append(line)
    return lines, noisy


def read_wav(path: Path) -> Any:
    with wave.open(str(path), "rb") as file:
        if (file.getframerate(), file.getnchannels(), file.getsampwidth()) != (RATE, 1, 2):
            raise ValueError("the sound is not a 16 kHz mono 16-bit WAV")
        raw = file.readframes(file.getnframes())
    return np.frombuffer(raw, "<i2").astype("float32") / 32768


def answer(
    request: dict[str, Any], load: Callable[[Sequence[str]], Write] = whisper
) -> dict[str, Any]:
    try:
        write = load(request["names"])
    except NotSetUp:
        return {"error": "not_set_up"}
    lines, noisy = hear_lines(read_wav(Path(request["sound"])), write, request["between"])
    return {"lines": lines, "noisy": noisy}


def main(argv: Sequence[str]) -> None:
    if list(argv) == ["--fetch"]:
        fetch()
        return
    out = sys.stdout
    sys.stdout = sys.stderr  # whatever a library prints must not end up inside the answer
    try:
        json.dump(answer(json.load(sys.stdin)), out)
    finally:
        sys.stdout = out


if __name__ == "__main__":
    main(sys.argv[1:])
