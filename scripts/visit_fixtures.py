"""The made-up visits of the browser tests, as the server itself answers for them.

    uv run python scripts/visit_fixtures.py

builds them in a throwaway vault, asks the API and writes web/fixtures/visits.json.
tests/unit/api/test_visit_fixtures.py fails when that file is no longer what the server says, so
the page is never tested against shapes written by hand. Nothing here is a real person's."""

import json
import os
import subprocess
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from household_vault.reading.lines import Line, PageText
from household_vault.visits.draft import Dose, Draft, Pick, SpokenMedicine
from household_vault.visits.hear import Sentence

ROOT = Path(__file__).resolve().parents[1]
TARGET = ROOT / "web" / "fixtures" / "visits.json"
WRITE = "WRITE_VISIT_FIXTURES"

# Where each printed row stands on web/fixtures/doc-rx-page-0.png: top, left, right.
ROWS = [
    (0.1789, 0.07, 0.7911),
    (0.2065, 0.07, 0.7911),
    (0.2341, 0.07, 0.7911),
    (0.2617, 0.07, 0.788),
    (0.2893, 0.07, 0.7911),
]
PRINTED = [
    ("Telma", "40 mg", "1-0-0", "30 days"),
    ("Ecosprin", "75 mg", "0-1-0", "30 days"),
    ("Glycomet", "500 mg", "1-0-1", "30 days"),
    ("Pan", "40 mg", "1-0-0", "15 days"),
    ("Rosuvas", "10 mg", "0-0-1", "30 days"),
]


def sentences(*said: str | tuple[str, bool]) -> list[Sentence]:
    out = []
    for at, line in enumerate(said, start=1):
        words, heard = (line, True) if isinstance(line, str) else line
        out.append(Sentence(at, at * 4.0, at * 4.0 + 3.0, words, heard))
    return out


def medicine(name: str, strength: str | None, at: int, change: str = "continued") -> SpokenMedicine:
    doses = () if strength is None else (Dose(strength, at, False),)
    return SpokenMedicine(name, doses, None, None, change, change, (at,))  # type: ignore[arg-type]


def prescription(world: Any, doc_id: str, day: date, rows: list[tuple[str | None, ...]]) -> None:
    lines = [
        Line(text=" ".join(filter(None, row[:2])), bbox=(left, top, right, top + 0.012))
        for row, (top, left, right) in zip(rows, ROWS, strict=False)
    ]
    pages = [PageText(page=0, width=1, height=1, lines=lines)]
    world.prescription(doc_id, *rows, day=day, pages=pages)  # type: ignore[arg-type]


def dose_visit(world: Any) -> None:
    """A dose changed in the talk with its stop, a row only on the paper, two only heard."""
    said = sentences(
        "I came for my routine BP check.",
        "Your BP here is 154 over 94, and your pulse is 78.",
        "Stop the Telma 40 from today.",
        "Take Telma 80 in the morning.",
        "Continue Ecosprin 75.",
        "Glycomet we can stop for now.",
        "Continue Rosuvas 10.",
        "And Methylcobalamin with Alpha Lipoic Acid 1500 at night.",
        ("Shelcal you can carry on.", False),
        "Get a KFT and a fasting lipid profile before you come.",
        "Come back after six weeks.",
    )
    draft = Draft(
        [
            Pick("reason", (1,), "I came for my routine BP check"),
            Pick("findings", (2,), "Your BP here is 154 over 94, and your pulse is 78"),
            Pick("tests", (10,), "KFT and a fasting lipid profile"),
            Pick("next_visit", (11,), "after six weeks"),
        ],
        [
            medicine("Telma", "40", 3, "stopped"),
            medicine("Telma", "80", 4, "new"),
            medicine("Ecosprin", "75", 5),
            medicine("Glycomet", None, 6, "stopped"),
            medicine("Rosuvas", "10", 7),
            medicine("Methylcobalamin with Alpha Lipoic Acid", "1500", 8, "new"),
            medicine("Shelcal", None, 9),
        ],
        [],
    )
    prescription(world, "doc-rx", date(2026, 11, 18), PRINTED)
    world.drafted(draft, said)


def plain_visit(world: Any) -> None:
    """No prescription is filed for it, and nobody has confirmed its day."""
    said = sentences("Take Dolo six fifty three times a day.")
    draft = Draft([], [medicine("Dolo", "650", 1, "new")], [])
    world.drafted(draft, said)


def failed_visit(world: Any) -> None:
    """A part that failed, lines in doubt and two next visits."""
    said = sentences(
        "That white one, leave it after Sunday.",
        ("Stop the tablet tonight.", False),
        ("Mm, yes.", False),
        "See me on the fourth of January.",
        "Or sooner if it gets worse.",
    )
    draft = Draft(
        [
            Pick("next_visit", (4,), "on the fourth of January"),
            Pick("next_visit", (5,), "if it gets worse"),
        ],
        [],
        [Pick("medicines", (1,), "That white one, leave it after Sunday.")],
        ("medicines", "tests"),
    )
    world.drafted(draft, said)


def odd_rows_visit(world: Any) -> None:
    """A printed row without a name, names that differ, and then confirmed by a person."""
    said = sentences("Atorvas ten carries on.", "Stop the Quorvan.")
    draft = Draft([], [medicine("Atorvas", "10", 1), medicine("Quorvan", None, 2, "stopped")], [])
    prescription(
        world,
        "doc-rx-odd",
        date(2026, 11, 17),
        [("Atorva", "10 mg"), (None, "5 mg"), ("Pan", "40 mg")],
    )
    world.drafted(draft, said)


def answered_again_visit(world: Any) -> None:
    """A stop answered before the prescription was filed, so that the row is asked again, and two
    next visits of which one is kept."""
    said = sentences(
        "Stop the Telma 80.",
        "Come back on the fourth of January.",
        "Or on the fifth of February.",
    )
    draft = Draft(
        [
            Pick("next_visit", (2,), "on the fourth of January"),
            Pick("next_visit", (3,), "on the fifth of February"),
        ],
        [medicine("Telma", "80", 1, "stopped")],
        [],
    )
    world.drafted(draft, said)
    lines = world.get()["lines"]
    for part, choice in (("medicine", "stopped"), ("next_visit", "keep")):
        key = next(line["key"] for line in lines if line["part"] == part)
        assert world.answer(key, choice).status_code == 200
    prescription(world, "doc-rx-again", date(2026, 11, 15), [("Telma", "40 mg")])


def long_visit(world: Any) -> None:
    """Six medicines, one of them talked about in ten lines, checked and saved: a note as long as
    a real visit makes it."""
    said = sentences(
        "Continue Telma 40 in the morning.",
        "The Telma you take after breakfast.",
        "Telma is for the pressure.",
        "Do not miss the Telma.",
        "Telma, yes, the same one.",
        "I take the Telma with water.",
        "Keep the Telma strip in the box.",
        "If you are dizzy after Telma, call me.",
        "Telma can stay as it is.",
        "So Telma goes on.",
        "Continue Ecosprin 75.",
        "Continue Glycomet 500.",
        "Continue Pan 40.",
        "Continue Rosuvas 10.",
        "And Shelcal 500 at night.",
        "Get a KFT before you come.",
        "Come back after six weeks.",
    )
    telma = SpokenMedicine(
        "Telma",
        (Dose("40", 1, False),),
        None,
        None,
        "continued",
        "continued",
        tuple(range(1, 11)),
    )
    others = [("Ecosprin", "75"), ("Glycomet", "500"), ("Pan", "40"), ("Rosuvas", "10")]
    draft = Draft(
        [Pick("tests", (16,), "KFT"), Pick("next_visit", (17,), "after six weeks")],
        [
            telma,
            *(medicine(name, dose, at) for at, (name, dose) in enumerate(others, start=11)),
            medicine("Shelcal", "500", 15, "new"),
        ],
        [],
    )
    prescription(world, "doc-rx-long", date(2026, 11, 14), PRINTED)
    world.drafted(draft, said)
    assert world.confirm(world.settle()["seen"]).status_code == 200


def twice_printed_visit(world: Any) -> None:
    """The forty was heard, and the paper prints the medicine as forty and as eighty."""
    said = sentences("Continue Telma 40 in the morning.")
    prescription(
        world, "doc-rx-twice", date(2026, 11, 13), [("Telma", "40 mg"), ("Telma", "80 mg")]
    )
    world.drafted(Draft([], [medicine("Telma", "40", 1)], []), said)


def kept_visit(world: Any) -> None:
    """A stop answered on a printed row, and the prescription removed since: the answer keeps a
    line of its own, called by its medicine."""
    said = sentences("Stop the Ecosprin.")
    world.drafted(Draft([], [], []), said)
    prescription(world, "doc-rx-kept", date(2026, 11, 12), [("Ecosprin", "75 mg")])
    line = next(x for x in world.get()["lines"] if x["choices"])
    assert world.answer(line["key"], "stopped").status_code == 200
    world.state.store.remove_document("doc-rx-kept")


def renamed_visit(world: Any) -> None:
    """An answer about the name heard, and the row now printed with another strength."""
    said = sentences("Stop the Atorvas.")
    world.drafted(Draft([], [medicine("Atorvas", None, 1, "stopped")], []), said)
    prescription(world, "doc-rx-first", date(2026, 11, 11), [("Atorva", "10 mg")])
    line, _ = world.get()["lines"]  # and the last question
    assert world.answer(line["key"], "stopped", text="Atorvas").status_code == 200
    world.state.store.remove_document("doc-rx-first")
    prescription(world, "doc-rx-second", date(2026, 11, 11), [("Atorva", "20 mg")])


def many_lines_visit(world: Any) -> None:
    """A medicine talked about in ten lines, of which three matter for its question, and a doubt
    that may come from another."""
    said = sentences(
        "Continue Telma 40 in the morning.",
        "You take it after breakfast.",
        "It is for the pressure.",
        ("Maybe sixty.", False),
        "Do not miss a day.",
        "With a glass of water.",
        "Keep the strip in the box.",
        "Telma 40, yes, the same one.",
        "If you are dizzy, call me.",
        "So it goes on.",
        "Continue Ecosprin 75.",
        "In the afternoon.",
        "After food only.",
    )
    telma = SpokenMedicine(
        "Telma",
        (Dose("40", 1, True),),
        None,
        None,
        "continued",
        "continued",
        tuple(range(1, 11)),
    )
    ecosprin = SpokenMedicine(
        "Ecosprin", (Dose("75", 11, True),), None, None, "continued", "continued", (11, 12, 13)
    )
    prescription(
        world, "doc-rx-lines", date(2026, 11, 10), [("Telma", "40 mg"), ("Ecosprin", "75 mg")]
    )
    world.drafted(Draft([], [telma, ecosprin], []), said)


def two_names_visit(world: Any) -> None:
    """One medicine by the name of what is in it and by the name on the box."""
    said = sentences("Continue Telma 40 in the morning.", "And amlodipine 5 at night.")
    prescription(world, "doc-rx-pair", date(2026, 11, 9), [("Telma", "40 mg"), ("Amlong", "5 mg")])
    draft = Draft([], [medicine("Telma", "40", 1), medicine("amlodipine", "5 mg", 2)], [])
    world.drafted(draft, said)


def asked_last_visit(world: Any) -> None:
    """Sixteen lines that can be about a medicine and name none."""
    said = sentences(
        "Continue Telma 40 in the morning.",
        "This one you take after food.",
        "That one is for the sugar.",
        "The white one is for the pain.",
        "The other one is for sleep.",
        "This tablet is a small one.",
        "Take that tablet with water.",
        "The yellow one is a vitamin.",
        "Keep the tablets away from the children.",
        "The same tablet as last month.",
        "That capsule is for the stomach.",
        "This syrup is sweet.",
        "The night tablet is a small one.",
        "The red one is for the blood.",
        "Those tablets are after dinner.",
        "One tablet is enough for the pain.",
        "The drops are for the eyes.",
    )
    prescription(world, "doc-rx-asked", date(2026, 11, 8), [("Telma", "40 mg")])
    world.drafted(Draft([], [medicine("Telma", "40", 1)], []), said)


VISITS = [
    ("doc-visit", dose_visit, date(2026, 11, 18)),
    ("doc-visit-plain", plain_visit, None),
    ("doc-visit-failed", failed_visit, date(2026, 11, 16)),
    ("doc-visit-again", answered_again_visit, date(2026, 11, 15)),
    ("doc-visit-long", long_visit, date(2026, 11, 14)),
    ("doc-visit-twice", twice_printed_visit, date(2026, 11, 13)),
    ("doc-visit-kept", kept_visit, date(2026, 11, 12)),
    ("doc-visit-renamed", renamed_visit, date(2026, 11, 11)),
    ("doc-visit-lines", many_lines_visit, date(2026, 11, 10)),
    ("doc-visit-pair", two_names_visit, date(2026, 11, 9)),
    ("doc-visit-sixteen", asked_last_visit, date(2026, 11, 8)),
    ("doc-visit-odd", odd_rows_visit, date(2026, 11, 17)),
]
PREFIX = {
    "missing": "c",
    "unplaced": "c",
    "doubted": "c",
    "test": "t",
    "next_visit": "n",
    "reason": "r",
    "finding": "r",
    "last": "l",
}


# The offset written in the committed fixture, whatever zone the machine is in.
ZONE = timezone(timedelta(hours=5, minutes=30))


def steady(shown: dict[str, Any], doc_id: str) -> dict[str, Any]:
    """The answer with names the browser tests can read in place of the server's hashes."""
    count: dict[str, int] = {}
    names: dict[str, str] = {}
    for line in shown["lines"]:
        prefix = PREFIX.get(line["part"], "a")
        count[prefix] = count.get(prefix, 0) + 1
        names[line["key"]] = f"{prefix}{count[prefix]}"
    for line in shown["lines"]:
        line["key"] = names[line["key"]]
        line["beside"] = names.get(line["beside"]) if line["beside"] else None
    # The mark of an answer is made from the time it was given, as the machine's zone writes it.
    marks: dict[str, str] = {}
    for line in shown["lines"]:
        for given in (line["answer"], line["before"]):
            if given and given["mark"]:
                given["mark"] = marks.setdefault(given["mark"], f"mark{len(marks) + 1}")
    # The browser tests have one prescription page to show.
    used = shown["prescription"]
    if used is not None:
        used = {**used, "id": "doc-rx"}
    # The server writes the wall time with the machine's own offset: keep the one, fix the other.
    at = shown["confirmed_at"]
    if at is not None:
        at = datetime.fromisoformat(at).replace(tzinfo=ZONE).isoformat()
    shown = {**shown, "confirmed_at": at}
    return {**shown, "id": doc_id, "seen": f"seen-{doc_id}", "prescription": used}


if __name__ == "__main__":
    command = [sys.executable, "-m", "pytest", "-q", "tests/unit/api/test_visit_fixtures.py"]
    done = subprocess.run(command, cwd=ROOT, env={**os.environ, WRITE: "1"}, check=False)
    if done.returncode == 0:
        print(f"wrote {TARGET.relative_to(ROOT)}: {len(json.loads(TARGET.read_text()))} visits")
    sys.exit(done.returncode)
