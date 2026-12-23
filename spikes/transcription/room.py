"""Do the two best models hold up in a consulting room, and do they say when each line was spoken?

    python -m spikes.transcription.room --clips <folder> --model whisper|qwen

The five made-up visits are heard three ways: as they are; `room`, with echo, louder noise and two
pauses of 45 seconds in which nobody speaks; and `empty`, one minute of the room's noise alone,
where every word written is made up. Each model runs with its own settings, with settings meant to
stop it repeating itself, and with the quiet parts left out before it hears anything (`spoken`).
No list is given. Nothing is timed, so both models may run at once.
"""

from __future__ import annotations

import argparse
import json
import tempfile
from collections import Counter
from collections.abc import Callable
from pathlib import Path
from typing import Any

from household_vault.results import run_meta
from household_vault.safety import assert_safe_path
from spikes.transcription import steer
from spikes.transcription.names import judge
from spikes.transcription.score import normalise

SEED = 20261224
RATE = 16_000
PAUSE_SECONDS = 45
ECHO_SECONDS = 0.5  # how long the echo takes to die away
NOISE_DB = 10.0  # speech over noise; the visits themselves are at 25

Lines = list[tuple[float, float, str]]


def in_a_room(sound: Any, seed: int) -> Any:
    import numpy as np

    rng = np.random.default_rng(seed)
    for share in (2 / 3, 1 / 3):  # the later one first, so the earlier place does not move
        middle, reach, step = int(len(sound) * share), 10 * RATE, RATE // 10
        starts = range(middle - reach, middle + reach, step)
        cut = min(starts, key=lambda i: float(np.abs(sound[i : i + step]).mean())) + step // 2
        sound = np.concatenate([sound[:cut], np.zeros(PAUSE_SECONDS * RATE), sound[cut:]])
    t = np.arange(int(ECHO_SECONDS * RATE)) / RATE
    echo = rng.normal(size=len(t)) * np.exp(-6.9 * t / ECHO_SECONDS)
    echo *= np.sqrt(0.5 / float((echo**2).sum()))
    echo[0] = 1.0
    size = len(sound) + len(echo)
    wet = np.fft.irfft(np.fft.rfft(sound, size) * np.fft.rfft(echo, size), size)[: len(sound)]
    return noisy(wet, rng)


def noisy(sound: Any, rng: Any, level: float | None = None) -> Any:
    import numpy as np

    noise = np.convolve(rng.normal(size=len(sound)), np.ones(8) / 8, mode="same")
    if level is None:
        spoken = sound[np.abs(sound) > 0.01]
        level = float(np.sqrt((spoken**2).mean())) / 10 ** (NOISE_DB / 20)
    out = sound + noise * level / float(np.sqrt((noise**2).mean()))
    return (out / max(1.0, float(np.abs(out).max()))).astype("float32")


def spoken(sound: Any, longest: float = 15.0) -> list[tuple[float, float]]:
    """The stretches in which somebody speaks, in seconds, cut at pauses. A stretch is a run of
    moments louder than the recording's own quiet; one is only cut mid-speech past `longest`."""
    import numpy as np

    step = RATE // 50
    loud = np.sqrt((sound[: len(sound) // step * step].reshape(-1, step) ** 2).mean(axis=1))
    loud = np.convolve(loud, np.ones(5) / 5, mode="same")
    on = np.flatnonzero(loud > 1.6 * np.percentile(loud, 10))
    if len(on) < 10:
        return []
    runs = [[on[0], on[0]]]
    for i in on[1:]:
        if i - runs[-1][1] <= 15:  # a gap of 0.3 seconds is inside a word or between two
            runs[-1][1] = i
        else:
            runs.append([i, i])
    pieces: list[list[float]] = []
    for a, b in ((x / 50, y / 50) for x, y in runs if y - x >= 10):  # shorter than 0.2 s is a knock
        if pieces and a - pieces[-1][1] < 2.0 and b - pieces[-1][0] <= longest:
            pieces[-1][1] = b
            continue
        while b - a > longest:
            pieces.append([a, a + longest])
            a += longest
        pieces.append([a, b])
    end = len(sound) / RATE
    return [(max(0.0, a - 0.2), min(end, b + 0.2)) for a, b in pieces]


def by_piece(write: Callable[[Any], str]) -> Callable[[Path], Lines]:
    def each(audio: Path) -> Lines:
        import soundfile

        sound = soundfile.read(audio)[0].astype("float32")
        return [(a, b, write(sound[int(a * RATE) : int(b * RATE)])) for a, b in spoken(sound)]

    return each


def whisper_spoken(options: dict[str, Any]) -> Callable[[Path], Lines]:
    model = steer.CANDIDATES["whisper-large-v3-turbo"]()
    model.load()

    def write(piece: Any) -> str:
        import mlx_whisper

        out = mlx_whisper.transcribe(piece, path_or_hf_repo=model.path, language="en", **options)
        return str(out["text"])

    return by_piece(write)


def qwen_spoken(options: dict[str, Any]) -> Callable[[Path], Lines]:
    model = steer.CANDIDATES["qwen3-asr-1.7b-8bit"]()
    model.load()
    return by_piece(lambda piece: model.model.generate(piece, language="English", **options).text)


def whisper(options: dict[str, Any]) -> Callable[[Path], Lines]:
    model = steer.CANDIDATES["whisper-large-v3-turbo"]()
    model.load()

    def write(audio: Path) -> Lines:
        import mlx_whisper

        out = mlx_whisper.transcribe(
            str(audio), path_or_hf_repo=model.path, language="en", **options
        )
        return [(s["start"], s["end"], s["text"]) for s in out["segments"]]

    return write


def qwen(options: dict[str, Any]) -> Callable[[Path], Lines]:
    model = steer.CANDIDATES["qwen3-asr-1.7b-8bit"]()
    model.load()

    def write(audio: Path) -> Lines:
        out = model.model.generate(str(audio), language="English", **options)
        return [(s["start"], s["end"], s["text"]) for s in out.segments]

    return write


VARIANTS: dict[str, dict[str, tuple[Callable[..., Any], dict[str, Any]]]] = {
    "whisper": {
        "as it comes": (whisper, {}),
        "each half minute on its own": (whisper, {"condition_on_previous_text": False}),
        "only what is spoken": (whisper_spoken, {"condition_on_previous_text": False}),
    },
    "qwen": {
        "as it comes": (qwen, {}),
        "pieces of 20 seconds": (qwen, {"chunk_duration": 20.0, "max_tokens": 200}),
        "only what is spoken": (qwen_spoken, {"max_tokens": 200}),
    },
}


def main() -> None:
    import jiwer
    import numpy as np
    import soundfile

    ap = argparse.ArgumentParser()
    ap.add_argument("--clips", type=Path, required=True)
    ap.add_argument("--model", choices=list(VARIANTS), required=True)
    ap.add_argument("--variant", action="append", help="default: all of the model's")
    args = ap.parse_args()
    folder = assert_safe_path(args.clips)
    everything, known = steer.items(folder)
    visits = [i for i in everything if i["set"] == "visits"]
    meta = run_meta()
    body: dict[str, Any] = {}
    with tempfile.TemporaryDirectory() as made:
        rooms = {}
        for n, v in enumerate(visits):
            sound, rate = soundfile.read(v["audio"])
            assert rate == RATE
            rooms[v["id"]] = Path(made) / f"{v['id']}.wav"
            soundfile.write(rooms[v["id"]], in_a_room(sound, SEED + n), RATE)
        empty = Path(made) / "empty.wav"
        soundfile.write(empty, noisy(np.zeros(60 * RATE), np.random.default_rng(SEED), 0.02), RATE)
        for name, (build, options) in VARIANTS[args.model].items():
            if args.variant and name not in args.variant:
                continue
            write = build(options)
            write(steer.VISITS / "audio" / "warmup.flac")
            rows = []
            for how in ("as recorded", "room"):
                for v in visits:
                    lines = write(v["audio"] if how == "as recorded" else rooms[v["id"]])
                    got = " ".join(text.strip() for _, _, text in lines)
                    diff = jiwer.process_words(normalise(v["text"]), normalise(got))
                    rows.append(
                        {
                            "how": how,
                            "id": v["id"],
                            "wer": round(diff.wer, 4),
                            "written_not_said": diff.insertions,
                            "said_not_written": diff.deletions,
                            "outcomes": {n: judge(n, got, known) for n in v["names"]},
                            "lines": len(lines),
                            "longest_line_seconds": round(
                                max((e - s for s, e, _ in lines), default=0), 1
                            ),
                            "transcript": got,
                        }
                    )
            nothing = " ".join(text.strip() for _, _, text in write(empty))
            body[name] = {"options": options, "empty_room": nothing, "rows": rows}
            for how in ("as recorded", "room"):
                mine = [r for r in rows if r["how"] == how]
                print(
                    f"{args.model} | {name} | {how}: "
                    f"WER {sum(r['wer'] for r in mine) / len(mine):.1%}, "
                    f"extra {sum(r['written_not_said'] for r in mine)}, "
                    f"missing {sum(r['said_not_written'] for r in mine)}, "
                    f"{dict(Counter(o for r in mine for o in r['outcomes'].values()))}, "
                    f"longest line {max(r['longest_line_seconds'] for r in mine)} s",
                    flush=True,
                )
            print(f"{args.model} | {name} | empty room: {nothing!r}", flush=True)
    record = {
        "date": meta.date,
        "commit": meta.commit,
        "code_dirty": meta.code_dirty,
        "machine": meta.machine,
        "os": meta.os,
        "model": args.model,
        "room": {"pause": PAUSE_SECONDS, "echo": ECHO_SECONDS, "noise_db": NOISE_DB},
        "variants": body,
    }
    path = assert_safe_path(steer.RESULTS) / f"{meta.date}_room_{args.model}_{meta.commit}.json"
    path.write_text(json.dumps(record, indent=1, ensure_ascii=False) + "\n")
    print("->", path)


if __name__ == "__main__":
    main()
