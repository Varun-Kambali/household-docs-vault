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
        """The boxes at its height, without those of a medicine printed beside it."""
        return [
            box
            for box, text in zip(lines, normalised, strict=True)
            if _same_height(line, box) and not others(mine, text)
        ]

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
            wanted = _words(dose or "")
            candidates = [
                line
                for line in candidates
                if wanted.strip() and any(wanted in _words(b.text) for b in row_of(line, mine))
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
