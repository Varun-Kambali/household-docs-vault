"""Does a word list help a speech model write medicine names? Runs each model on two sets:
the five made-up visits, and clips of Indian speakers from Eka Care's open test set (MIT).

    python -m spikes.transcription.steer --clips <folder> --prepare 160   # once: pick the clips
    python -m spikes.transcription.steer --clips <folder> [--candidate NAME ...]

It needs its own environment (mlx-audio wants newer packages than the app): mlx-audio 0.6.13,
parakeet-mlx, mlx-whisper, jiwer, pyarrow, soundfile, psutil. The clips are real voices, so they
stay outside the repo, and the results hold no transcript of them, only what became of each name.

Lists: `none`; `short`, 12 names with the right ones among them; `absent`, 12 names without the
right ones, to see what a list makes a model invent; `long`, 200 names with the right ones in it.
"""

from __future__ import annotations

import argparse
import io
import json
import random
import subprocess
import sys
import time
from collections import Counter
from pathlib import Path
from typing import Any

from household_vault.results import run_meta
from household_vault.safety import assert_safe_path
from spikes.transcription.names import (
    base_name,
    correct_text,
    invented,
    judge,
    short_list,
    spoken_names,
)
from spikes.transcription.score import score_visit

RESULTS = Path(__file__).parent / "results"
VISITS = Path("evals/datasets/visits-v0")
ARMS = {"none": 0, "short": 12, "absent": 12, "long": 200}
SEED = 20261223
PIECE_SECONDS = 60.0  # Granite asks for two minutes at most, and longer pieces take more memory


# The exact version of each model, so the test can be run again on the same weights.
REVISIONS = {
    "mlx-community/parakeet-tdt-0.6b-v2": "8ae155301e23d820d82aa60d24817c900e69e487",
    "mlx-community/parakeet-tdt-0.6b-v3": "ed2b7e8c15f9aaa0b5772e2efb986255eaef7e15",
    "mlx-community/whisper-large-v3-turbo": "a4aaeec0636e6fef84abdcbe3544cb2bf7e9f6fb",
    "ibm-granite/granite-speech-5.0-2b": "cf467f6cc2698739019113bc71739c4663b81d80",
    "mlx-community/Qwen3-ASR-1.7B-8bit": "a8379a2e2f9e313c9292cdf1af4055ab56d50d55",
}


# Granite is published at full precision (4.6 GB). This is an 8-bit copy (2.9 GB) made on this Mac
# with mlx_audio.convert, group size 64: on a few clips it wrote the same names in half the time.
MADE_HERE = {"ibm-granite/granite-speech-5.0-2b": "granite-speech-5.0-2b-8bit"}
models_folder = Path()


def weights(repo: str) -> str:
    """Where the model is on this Mac. Never downloads: a missing model is an error."""
    from huggingface_hub import snapshot_download

    if repo in MADE_HERE:
        return str((models_folder / MADE_HERE[repo]).resolve(strict=True))
    needed = ["*.json", "*.safetensors", "*.jinja", "*.txt", "*.model"]
    return str(
        snapshot_download(
            repo, revision=REVISIONS[repo], allow_patterns=needed, local_files_only=True
        )
    )


class Parakeet:
    package, takes_list = "parakeet-mlx", False

    def __init__(self, repo: str) -> None:
        self.repo = repo

    def load(self) -> None:
        from parakeet_mlx import from_pretrained

        self.model: Any = from_pretrained(weights(self.repo))

    def write(self, audio: Path, names: list[str]) -> str:
        return str(self.model.transcribe(audio, chunk_duration=120.0, overlap_duration=15.0).text)


class Whisper:
    package, takes_list = "mlx-whisper", True

    def __init__(self, repo: str) -> None:
        self.repo = repo

    def load(self) -> None:
        import importlib

        import mlx.core as mx

        self.path = weights(self.repo)
        importlib.import_module("mlx_whisper.transcribe").ModelHolder.get_model(
            self.path, mx.float16
        )

    def write(self, audio: Path, names: list[str]) -> str:
        import mlx_whisper

        prompt = f"A visit to the doctor. Medicines: {', '.join(names)}." if names else None
        out = mlx_whisper.transcribe(
            str(audio), path_or_hf_repo=self.path, language="en", initial_prompt=prompt
        )
        return str(out["text"])


class MlxAudio:
    package, takes_list = "mlx-audio", True

    def __init__(self, repo: str, *, pieces: bool, options: dict[str, Any]) -> None:
        self.repo, self.pieces, self.options = repo, pieces, options

    def load(self) -> None:
        from mlx_audio.stt import load

        self.model: Any = load(weights(self.repo))

    def write(self, audio: Path, names: list[str]) -> str:
        import soundfile

        sound, rate = soundfile.read(audio, dtype="float32")
        parts = split_at_quiet(sound, rate) if self.pieces else [sound]
        text = [
            str(self.model.generate(p, hotwords=names or None, **self.options).text).strip()
            for p in parts
        ]
        return " ".join(text)


CANDIDATES: dict[str, Any] = {
    "parakeet-tdt-0.6b-v2": lambda: Parakeet("mlx-community/parakeet-tdt-0.6b-v2"),
    "parakeet-tdt-0.6b-v3": lambda: Parakeet("mlx-community/parakeet-tdt-0.6b-v3"),
    "whisper-large-v3-turbo": lambda: Whisper("mlx-community/whisper-large-v3-turbo"),
    "granite-speech-5.0-2b-8bit": lambda: MlxAudio(
        "ibm-granite/granite-speech-5.0-2b", pieces=True, options={"punctuate": True}
    ),
    "qwen3-asr-1.7b-8bit": lambda: MlxAudio(
        "mlx-community/Qwen3-ASR-1.7B-8bit", pieces=False, options={"language": "English"}
    ),
}


def split_at_quiet(sound: Any, rate: int) -> list[Any]:
    """Pieces of about a minute, cut at the quietest tenth of a second near each minute."""
    import numpy as np

    step, out, start = rate // 10, [], 0
    while len(sound) - start > int(PIECE_SECONDS * 1.5 * rate):
        lo, hi = start + int(PIECE_SECONDS * 0.7 * rate), start + int(PIECE_SECONDS * 1.3 * rate)
        loud = [float(np.abs(sound[i : i + step]).mean()) for i in range(lo, hi, step)]
        cut = lo + int(np.argmin(loud)) * step + step // 2
        out.append(sound[start:cut])
        start = cut
    return [*out, sound[start:]]


def prepare(folder: Path, count: int) -> None:
    """Pick the clips: every conversation with a medicine, then read sentences and single names.

    The set's speaker column holds staff email addresses, so it is never read.
    """
    import pyarrow.parquet as pq
    import soundfile

    columns = ["md5_audio", "audio", "duration", "text", "recording_context", "medical_entities"]
    pool: dict[str, list[tuple[Path, int, dict]]] = {}
    known: Counter[str] = Counter()
    taken: set[str] = set()  # the set holds some clips twice
    for path in sorted((folder / "en").glob("*.parquet")):
        table = pq.read_table(path, columns=[c for c in columns if c != "audio"]).to_pylist()
        for i, row in enumerate(table):
            spoken = [e[0] for e in json.loads(row["medical_entities"] or "[]") if e[1] == "drugs"]
            known.update({n for n in map(base_name, spoken) if n})
            names = spoken_names(spoken, row["text"])
            if names and row["duration"] >= 1.5 and row["md5_audio"] not in taken:
                taken.add(row["md5_audio"])
                pool.setdefault(row["recording_context"], []).append(
                    (path, i, {**row, "names": names})
                )
    rng = random.Random(SEED)
    chosen = pool.pop("conversation", [])
    for context in sorted(pool):
        share = (count - len(chosen)) // (len(pool) if context == min(pool) else 1)
        chosen += rng.sample(sorted(pool[context], key=lambda x: x[2]["md5_audio"]), share)
    (folder / "clips").mkdir(exist_ok=True)
    clips = []
    for path, i, row in chosen:
        audio = pq.read_table(path, columns=["audio"]).column("audio")[i].as_py()
        audio = audio if isinstance(audio, bytes) else audio["bytes"]
        sound, rate = soundfile.read(io.BytesIO(audio), dtype="float32")
        soundfile.write(folder / "clips" / f"{row['md5_audio']}.wav", sound, rate)
        clips.append(
            {
                "id": row["md5_audio"],
                "context": row["recording_context"],
                "seconds": round(row["duration"], 2),
                "text": correct_text(row["text"]),
                "names": row["names"],
            }
        )
    (folder / "clips.json").write_text(
        json.dumps({"clips": clips, "known": sorted(known)}, ensure_ascii=False, indent=1)
    )
    print(len(clips), "clips", Counter(c["context"] for c in clips), len(known), "known names")
    minutes = sum(c["seconds"] for c in clips) / 60
    print(f"{minutes:.1f} minutes, {sum(len(c['names']) for c in clips)} names")


def items(folder: Path) -> tuple[list[dict], list[str]]:
    picked = json.loads((folder / "clips.json").read_text())
    out = [
        {**c, "set": "clips", "audio": folder / "clips" / f"{c['id']}.wav"} for c in picked["clips"]
    ]
    known = set(picked["known"])
    for path in sorted(VISITS.glob("visit_*.json")):
        v = json.loads(path.read_text())
        names = [base_name(m) for m in v["medicines"]]
        known.update(names)
        out.append(
            {
                "id": v["visit_id"],
                "set": "visits",
                "context": "visit",
                "text": v["transcript"],
                "names": names,
                "medicines": v["medicines"],
                "audio": VISITS / "audio" / f"{v['visit_id']}.flac",
            }
        )
    return out, sorted(known)


def tally(rows: list[dict]) -> dict[str, Any]:
    outcomes = Counter(o for r in rows for o in r["outcomes"].values())
    total = sum(outcomes.values())
    return {
        "names": total,
        **{k: outcomes[k] for k in ("exact", "matchable", "unsure", "swapped", "lost")},
        "invented_from_list": sum(len(r["invented"]) for r in rows),
        "mean_wer": round(sum(r["wer"] for r in rows) / len(rows), 4),
        "seconds": round(sum(r["seconds"] for r in rows), 1),
    }


def worker(name: str, folder: Path, limit: int | None) -> dict[str, Any]:
    global models_folder
    models_folder = folder.parent / "models"
    from importlib.metadata import version

    import mlx.core as mx
    import psutil

    mx.set_cache_limit(512 * 1024 * 1024)  # give freed memory back: the app's models need it
    model = CANDIDATES[name]()
    everything, known = items(folder)
    if limit:
        everything = everything[:limit] + everything[-1:]
    start = time.perf_counter()
    model.load()
    load_seconds = time.perf_counter() - start
    model.write(everything[0]["audio"], [])  # warm-up, not timed
    arms: dict[str, Any] = {}
    for arm, size in ARMS.items():
        if arm != "none" and not model.takes_list:
            continue
        rows = []
        for item in everything:
            given = short_list(
                item["names"], known, size=size, seed=item["id"], with_right=arm != "absent"
            )
            given = given if size else []
            start = time.perf_counter()
            got = model.write(item["audio"], given)
            seconds = time.perf_counter() - start
            score = score_visit(item["text"], got, item.get("medicines", []))
            row = {
                "id": item["id"],
                "set": item["set"],
                "context": item["context"],
                "outcomes": {n: judge(n, got, known) for n in item["names"]},
                "invented": invented(item["text"], got, given),
                "wer": round(score.wer, 4),
                "seconds": round(seconds, 2),
            }
            if item["set"] == "visits":
                row |= {"with_dose": score.medicines_found, "transcript": got}
            rows.append(row)
        arms[arm] = {
            "summary": {s: tally([r for r in rows if r["set"] == s]) for s in ("clips", "visits")},
            "rows": rows,
        }
        print(name, arm, json.dumps(arms[arm]["summary"]), flush=True)
    return {
        "model": f"{model.repo}@{REVISIONS[model.repo][:12]}",
        "made_here": MADE_HERE.get(model.repo),
        "package": f"{model.package} {version(model.package)}",
        "load_seconds": round(load_seconds, 1),
        "peak_mlx_mb": round(mx.get_peak_memory() / 1024 / 1024),
        "rss_mb": round(psutil.Process().memory_info().rss / 1024 / 1024),
        "arms": arms,
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--clips", type=Path, required=True)
    ap.add_argument("--prepare", type=int)
    ap.add_argument("--candidate", action="append", choices=list(CANDIDATES))
    ap.add_argument("--limit", type=int, help="a few clips and one visit, to try the runner")
    ap.add_argument("--worker", choices=list(CANDIDATES))
    ap.add_argument("--out", type=Path)
    args = ap.parse_args()
    folder = assert_safe_path(args.clips)
    if args.prepare:
        prepare(folder, args.prepare)
        return
    if args.worker:
        body = worker(args.worker, folder, args.limit)
        assert_safe_path(args.out).write_text(json.dumps(body))
        return
    meta = run_meta()
    for name in args.candidate or list(CANDIDATES):
        out = folder / f"out-{name}.json"
        command = [sys.executable, "-m", "spikes.transcription.steer", "--clips", str(folder)]
        command += ["--worker", name, "--out", str(out)]
        command += ["--limit", str(args.limit)] if args.limit else []
        if code := subprocess.run(command).returncode:
            print(f"{name}: failed, exit {code}")
            continue
        record = {
            "date": meta.date,
            "candidate": name,
            "commit": meta.commit,
            "code_dirty": meta.code_dirty,
            "machine": meta.machine,
            "os": meta.os,
            "clips": "ekacare/eka-medical-asr-evaluation-dataset 433e66037c8a (MIT)",
            **json.loads(out.read_text()),
        }
        if not args.limit:
            path = assert_safe_path(RESULTS) / f"{meta.date}_steer_{name}_{meta.commit}.json"
            path.write_text(json.dumps(record, indent=1, ensure_ascii=False) + "\n")
            print("->", path)


if __name__ == "__main__":
    main()
