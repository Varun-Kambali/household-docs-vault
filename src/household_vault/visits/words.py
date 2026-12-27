"""Words as they are compared: lower case, no punctuation, and a number is the same number
whether it was said or written ("forty", "40"). Two numbers that are joined are one: "40 by 5" is
"40/5". A "not" is a word of its own: "don't" is "do not".

Each token keeps where it stood, so that what is kept is copied from the sentence itself.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, replace
from decimal import Decimal
from itertools import pairwise

_TOKEN = re.compile(
    r"\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/\d+(?:\.\d+)?|\d+(?:\.\d+)?"
    r"|(?<![\w.])\.\d+|[^\W\d_]+(?:['\u2019][^\W\d_]+)*|%"
)
# "don't", "dont" and "cannot" as two words, so that a rule with "not" is written once
_SHORT_NOT = re.compile(
    r"(can(?=not)|ca|wo|sha|do|does|did|is|are|was|were|has|have|had|could|should|would|must"
    r"|might|need)(not|n['\u2019]?t)",
    re.IGNORECASE,
)
_SHORTENED = {"ca": "can", "wo": "will", "sha": "shall"}
FRACTIONS = {"1/2", "1/4", "3/4", "1/3", "2/3"}
_JOINS = re.compile(r"\s*([-\u2013+/]|by|slash|plus)\s*", re.IGNORECASE)
COUNTED = ("tablet", "capsule", "drop", "spoon", "cup", "dose", "puff", "sachet")
_LENGTH = "minute|hour|day|week|month|year|time"
_LASTS = re.compile(rf"\s*(more )?({_LENGTH})s?\b", re.IGNORECASE)
_ONE = re.compile(rf"\s*({_LENGTH}|{'|'.join(COUNTED)})\b", re.IGNORECASE)
_SEVERAL = re.compile(rf"\s*({_LENGTH})s\b", re.IGNORECASE)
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
        if short := _SHORT_NOT.fullmatch(raw):
            helper, at = short[1].lower(), m.start() + short.end(1)
            out.append(Token(_SHORTENED.get(helper, helper), m.start(), at, False, stop, idx))
            out.append(Token("not", at, m.end(), False, False, idx))
        else:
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


def _one_strength(text: str, first: Token, last: Token) -> bool:
    """Whether two joined numbers are the parts of one strength. "5-7 days" and "2-3 tablets" are
    a range, "one by one" is a way to take them, and the 3 of "D3-60000" is part of a name. A count
    after a dash with a blank beside it is no part either."""
    both = f"{first.canon}/{last.canon}"
    if both.count("/") > 1 or both == "1/1":
        return False
    if text[: first.start][-1:].isalpha() and Decimal(first.canon) <= 12:  # "B12"
        return False
    between = text[first.end : last.start]
    if between.strip().lower() in ("by", "slash", "/"):
        return True
    # "Telma 40 - 1 tablet", "Telma 40 - 30 days". "40 - 5 tablets" can be a strength
    if between.strip() in ("-", "\u2013") and between != between.strip():
        count = _ONE if last.canon == "1" else _SEVERAL
        if count.match(text, last.end):
            return False
    rises = Decimal(first.canon) < Decimal(last.canon)
    return both not in FRACTIONS and not (rises and _LASTS.match(text, last.end))


def _with_parts(text: str, said: list[Token]) -> list[Token]:
    """Two numbers of one strength as one. Of three in a row ("1-0-1") nobody knows."""
    numbers = [at for at, token in enumerate(said) if token.number]
    joined = [
        _JOINS.fullmatch(text, said[a].end, said[b].start) is not None for a, b in pairwise(numbers)
    ]
    out = list(said)
    for n in reversed(range(len(joined))):
        first, last = said[numbers[n]], said[numbers[n + 1]]
        alone = joined[n] and not any(joined[max(n - 1, 0) : n] + joined[n + 1 : n + 2])
        if alone and _one_strength(text, first, last):
            one = replace(first, canon=f"{first.canon}/{last.canon}", end=last.end)
            out[numbers[n] : numbers[n + 1] + 1] = [one]
    return out


def tokens(text: str, idx: int = 0, *, parts: bool = True) -> list[Token]:
    """`parts` takes the two numbers of "40 by 5" for one."""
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
    return _with_parts(text, out) if parts else out
