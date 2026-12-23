"""The word-list test in one table, from the committed results. Reads files only.

python -m spikes.transcription.steer_table [--pair MODEL:LIST MODEL:LIST]

"right" is a name written exactly, or close to that one name only, so matching puts it right.
--pair compares two runs name by name: how many more the first got right, with a 95% range from
drawing the clips again 10,000 times.
"""

import argparse
import json
import random
from pathlib import Path
from typing import Any

RESULTS = Path(__file__).parent / "results"
RIGHT = ("exact", "matchable")


def runs() -> dict[str, dict[str, Any]]:
    found = [json.loads(p.read_text()) for p in sorted(RESULTS.glob("*_steer_*.json"))]
    return {r["candidate"]: r for r in found}


def right(row: dict[str, Any]) -> int:
    return sum(o in RIGHT for o in row["outcomes"].values())


def compare(a: list[dict[str, Any]], b: list[dict[str, Any]]) -> tuple[int, int, int]:
    """How many more names `a` got right than `b` on the same clips, and the 95% range."""
    other = {(r["set"], r["id"]): right(r) for r in b}
    gaps = [right(r) - other[(r["set"], r["id"])] for r in a]
    rng = random.Random(1)
    draws = sorted(sum(rng.choices(gaps, k=len(gaps))) for _ in range(10_000))
    return sum(gaps), draws[250], draws[9_749]


def table(which: str) -> list[str]:
    lines = [
        "| Model | List | Exact | Right | Unsure | Swapped | Lost | Made up | WER | Seconds |",
        "|---|---|---|---|---|---|---|---|---|---|",
    ]
    for name, run in runs().items():
        for arm, body in run["arms"].items():
            s = body["summary"][which]
            n = s["names"]
            lines.append(
                f"| {name} | {arm} | {s['exact']} | {s['exact'] + s['matchable']} of {n} "
                f"| {s['unsure']} | {s['swapped']} | {s['lost']} | {s['invented_from_list']} "
                f"| {s['mean_wer']:.1%} | {s['seconds']:.0f} |"
            )
    return lines


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--pair", nargs=2, metavar="MODEL:LIST")
    args = ap.parse_args()
    if args.pair:
        rows = [runs()[m]["arms"][arm]["rows"] for m, arm in (p.split(":") for p in args.pair)]
        gap, low, high = compare(*rows)
        print(
            f"{args.pair[0]} against {args.pair[1]}: {gap:+d} names right ({low:+d} to {high:+d})"
        )
        return
    for which in ("clips", "visits"):
        print(f"\n{which}\n")
        print("\n".join(table(which)))
    print()
    for name, run in runs().items():
        print(f"{name}: peak {run['peak_mlx_mb'] / 1024:.1f} GB, {run['package']}, {run['model']}")


if __name__ == "__main__":
    main()
