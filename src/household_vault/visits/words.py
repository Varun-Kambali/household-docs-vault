"""Words as they are compared: lower case, no punctuation, and a number is the same number
whether it was said or written ("forty", "40").

Each token keeps where it stood, so that what is kept is copied from the sentence itself.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, replace
from decimal import Decimal
from itertools import pairwise

_TOKEN = re.compile(
    r"\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+/\d+|\d+(?:\.\d+)?|(?<![\w.])\.\d+"
    r"|[^\W\d_]+(?:['\u2019][^\W\d_]+)*|%"
)
_STOPS = re.compile(r"[.,;:?!]")
_SMALL = (
    "zero one two three four five six seven eight nine ten "
    "eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen"
)
_ROUND = "twenty thirty forty fifty sixty seventy eighty ninety"
_UNITS = {w: n for n, w in enumerate(_SMALL.split())}
_TENS = {w: n * 10 for n, w in enumerate(_ROUND.split(), start=2)}


@dataclass(frozen=True)
class Token:
    canon: str  # what is compared
    start: int
    end: int
    number: bool
    stop: bool  # punctuation stands between this token and the one before it
    idx: int = 0  # the sentence it is in


def _figures(value: Decimal) -> str:
    return format(value.normalize(), "f")


def _plain(text: str, idx: int) -> list[Token]:
    out: list[Token] = []
    last = 0
    for m in _TOKEN.finditer(text):
        raw = m.group()
        number = raw[0].isdigit() or raw[0] == "."
        if number and "/" not in raw:
            canon = _figures(Decimal(raw.replace(",", "")))
        else:
            canon = raw.lower().replace("'", "").replace("\u2019", "")
        stop = bool(_STOPS.search(text[last : m.start()]))
        out.append(Token(canon, m.start(), m.end(), number, stop, idx))
        last = m.end()
    return out


def _word(tokens: list[Token], at: int) -> str:
    """The word at `at` when it may join the one before it: no punctuation between them."""
    if at < len(tokens) and not tokens[at].stop:
        return tokens[at].canon
    return ""


def _below_hundred(tokens: list[Token], at: int, first: str) -> tuple[int, int] | None:
    """(value, tokens used) of a number under a hundred that starts with `first` at `at`."""
    if first in _TENS:
        unit = _UNITS.get(_word(tokens, at + 1), 0)
        return (_TENS[first] + unit, 2) if 0 < unit < 10 else (_TENS[first], 1)
    return (_UNITS[first], 1) if first in _UNITS else None


def _number(tokens: list[Token], at: int) -> tuple[Decimal, int] | None:
    """The number said in words from `at`, and how many tokens it took."""
    first = tokens[at].canon
    if first in ("hundred", "thousand"):  # said alone: "Niftran hundred"
        return Decimal(100 if first == "hundred" else 1000), 1
    if first == "point" and _UNITS.get(_word(tokens, at + 1), 10) < 10:
        whole, used = 0, 0
    else:
        head = _below_hundred(tokens, at, first)
        if head is None:
            return None
        whole, used = head
        for word, size in (("hundred", 100), ("thousand", 1000)):
            if whole > 0 and _word(tokens, at + used) == word:
                whole, used = whole * size, used + 1
                joined = 1 if _word(tokens, at + used) == "and" else 0
                rest = _below_hundred(tokens, at + used + joined, _word(tokens, at + used + joined))
                if rest:
                    whole, used = whole + rest[0], used + joined + rest[1]
                break
        else:
            # "six fifty" is 650, as people say it
            rest = _below_hundred(tokens, at + used, _word(tokens, at + used))
            if 0 < whole < 10 and rest and rest[0] >= 10:
                whole, used = whole * 100 + rest[0], used + rest[1]
    value = Decimal(whole)
    if (used == 0 or _word(tokens, at + used) == "point") and at + used < len(tokens):
        digits, taken = "", used + 1
        while _UNITS.get(_word(tokens, at + taken), 10) < 10:
            digits += str(_UNITS[_word(tokens, at + taken)])
            taken += 1
        if digits:
            return value + Decimal(f"0.{digits}"), taken
    if [_word(tokens, at + used + n) for n in range(3)] == ["and", "a", "half"]:
        return value + Decimal("0.5"), used + 3
    return value, used


def tokens(text: str, idx: int = 0) -> list[Token]:
    plain = _plain(text, idx)
    out: list[Token] = []
    at = 0
    while at < len(plain):
        said = None if plain[at].number else _number(plain, at)
        if said is None:
            out.append(plain[at])
            at += 1
            continue
        value, used = said
        end = plain[at + used - 1].end
        out.append(replace(plain[at], canon=_figures(value), end=end, number=True))
        at += used
    return out


def side_by_side(text: str) -> bool:
    """Whether two numbers stand next to each other that are not one ("twenty one" is): "seven
    ten days" is a range."""

    def numberish(word: str) -> bool:
        return word[0].isdigit() or word in _UNITS or word in _TENS

    return any(
        numberish(a.canon)
        and numberish(b.canon)
        and not b.stop
        and not (a.canon in _TENS and 0 < _UNITS.get(b.canon, 0) < 10)
        for a, b in pairwise(_plain(text, 0))
    )
