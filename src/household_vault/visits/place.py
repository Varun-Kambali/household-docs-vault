"""Where on the prescription each printed medicine is, so that the page can show that band of its
image beside what was heard (ADR 0045).

The reader often splits one printed row into a box for the name and one for the strength, so a
band takes in the boxes at the same height. A wrong band would show one medicine's row as
another's: where two places are possible there is none.
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache

from household_vault.db import StoredLine
from household_vault.people import normalise_name
from household_vault.search.answer import locate, normalised_lines
from household_vault.visits.evidence import UNIT
from household_vault.visits.words import tokens


@dataclass(frozen=True)
class Place:
    page: int  # from 1
    top: float  # shares of the page's height
    bottom: float
    left: float  # shares of its width: a row cut to its own ends can be read on a phone
    right: float


def _same_height(a: StoredLine, b: StoredLine) -> bool:
    """Each one's middle lies within the other, so a tall box beside a row is not part of it."""
    return a.page == b.page and all(
        y.bbox[1] <= (x.bbox[1] + x.bbox[3]) / 2 <= y.bbox[3] for x, y in ((a, b), (b, a))
    )


def _words(text: str) -> str:
    return " " + " ".join(UNIT.get(t.canon, t.canon) for t in tokens(text)) + " "


def _prints(row: list[StoredLine], line: StoredLine, name: str, dose: str | None) -> bool:
    """The row prints the strength: whole, or as its number alone right after the name."""
    wanted = _words(dose or "")
    if not wanted.strip():
        return False
    if any(wanted in _words(box.text) for box in row):
        return True
    number = next((t.canon for t in tokens(dose or "") if t.number), None)
    if number is None:
        return False
    after = " ".join(_words(box.text).strip() for box in row[row.index(line) :])
    found = f" {after} ".partition(f"{_words(name)}{number} ")
    next_word = found[2].split(" ", 1)[0]
    return bool(found[1]) and next_word not in UNIT.values()


@lru_cache(maxsize=8)
def places(
    medicines: tuple[tuple[str | None, str | None], ...], lines: tuple[StoredLine, ...]
) -> tuple[Place | None, ...]:
    """For each printed (name, strength), in order, the band of the page that prints it."""
    normalised = normalised_lines(lines)
    names = [normalise_name(name or "") for name, _ in medicines]

    def printed_whole(name: str, text: str) -> int:
        return len(name) if f" {name} " in f" {text} " else 0

    def others(mine: str, text: str) -> bool:
        """It prints another row's name better than this one: "Telma H" is no line of "Telma"."""
        return any(
            printed_whole(other, text) > printed_whole(mine, text)
            for other in names
            if other != mine
        )

    def row_of(line: StoredLine, mine: str) -> list[StoredLine]:
        """The name's own box and those of its row, from left to right: to the right up to the
        next medicine's name, to the left those that hold neither a number nor a name."""
        level = sorted(
            (
                (box, text)
                for box, text in zip(lines, normalised, strict=True)
                if box != line and _same_height(line, box)
            ),
            key=lambda pair: pair[0].bbox[0],
        )
        before: list[StoredLine] = []
        for box, text in reversed(level):
            if box.bbox[0] >= line.bbox[0]:
                continue
            if others(mine, text) or any(t.number for t in tokens(box.text)):
                break
            before.insert(0, box)
        after: list[StoredLine] = []
        for box, text in level:
            if box.bbox[0] < line.bbox[0]:
                continue
            if others(mine, text):
                break
            after.append(box)
        return [*before, line, *after]

    found: list[StoredLine | None] = []
    for (name, dose), mine in zip(medicines, names, strict=True):
        spots = (
            {(r.page, r.idx) for r in locate(name, "text", lines, normalised)} if mine else set()
        )
        candidates = [
            line
            for line, text in zip(lines, normalised, strict=True)
            if (line.page, line.idx) in spots and not others(mine, text)
        ]
        # also of a single line: it may be a misreading's neighbour, or another strength's advice
        if dose or len(candidates) > 1 or names.count(mine) > 1:
            candidates = [
                line for line in candidates if _prints(row_of(line, mine), line, name or "", dose)
            ]
        found.append(candidates[0] if len(candidates) == 1 else None)

    out: list[Place | None] = []
    for at, line in enumerate(found):
        # two rows of one name that come to the same line: which of them it is cannot be told
        shared = any(
            n != at and names[n] == names[at] and found[n] == line for n in range(len(found))
        )
        if line is None or shared:
            out.append(None)
            continue
        row = row_of(line, names[at])
        x0, y0, x1, y1 = zip(*(b.bbox for b in row), strict=True)
        out.append(Place(line.page + 1, min(y0), max(y1), min(x0), max(x1)))
    return tuple(out)
