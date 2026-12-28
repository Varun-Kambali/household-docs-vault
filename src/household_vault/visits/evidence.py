"""What the sentences of a visit bear out of a model's answers. A word is kept only when it
is in the sentences the answer names, and it is copied from them. This has the sentences as one
stream of words, and the answers of the plain fields; the medicines are `visits.strengths`.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from itertools import pairwise
from typing import TYPE_CHECKING

from household_vault.visits.hear import Sentence
from household_vault.visits.words import Token, tokens

if TYPE_CHECKING:
    from household_vault.visits.questions import Words


@dataclass(frozen=True)
class Pick:
    field: str
    sentences: tuple[int, ...]
    words: str


UNIT = {
    **dict.fromkeys(("mg", "milligram", "milligrams"), "mg"),
    **dict.fromkeys(("mcg", "microgram", "micrograms"), "mcg"),
    **dict.fromkeys(("ml", "millilitre", "millilitres", "milliliter", "milliliters"), "ml"),
    **dict.fromkeys(("g", "gram", "grams"), "g"),
    **dict.fromkeys(("%", "percent"), "percent"),
    **dict.fromkeys(("iu", "unit", "units"), "units"),
}
_NOT_AFTER = re.compile(r"not\b|n['\u2019]?t\b", re.IGNORECASE)  # with no blank before it
LOOSE_STRENGTH = {"mg", "mcg", "ml"}  # units that mean a medicine wherever they are said


@dataclass(frozen=True)
class Span:
    start: int  # positions in the stream of tokens, `end` not included
    end: int

    def overlaps(self, other: Span) -> bool:
        return self.start < other.end and other.start < self.end


class Speech:
    """The heard sentences as one stream of tokens."""

    def __init__(self, shown: Sequence[Sentence]) -> None:
        self.text = {s.idx: s.text for s in shown}
        self.stream = [t for s in shown for t in tokens(s.text, s.idx)]

    def canon(self, at: int) -> str:
        if not 0 <= at < len(self.stream):
            return ""
        word = self.stream[at].canon
        return UNIT.get(word, word)

    def find(self, words: str, within: set[int] | None = None) -> list[Span]:
        """Where these words stand, in one sentence or running into the next."""
        wanted = [UNIT.get(t.canon, t.canon) for t in tokens(words)]
        out: list[Span] = []
        for at in range(len(self.stream) - len(wanted) + 1 if wanted else 0):
            if any(self.canon(at + n) != word for n, word in enumerate(wanted)):
                continue
            ids = [t.idx for t in self.stream[at : at + len(wanted)]]
            if within is not None and not within.issuperset(ids):
                continue
            if all(b - a in (0, 1) for a, b in pairwise(ids)):
                out.append(Span(at, at + len(wanted)))
        return out

    def copy(self, span: Span) -> str:
        """The words as they stand. "Don't" is two of them, and is copied whole."""
        first, last = self.stream[span.start], self.stream[span.end - 1]
        start, end = first.start, last.end
        if first.canon == "not":
            start -= len(re.split(r"[\W\d_]", self.text[first.idx][:start])[-1])
        if short := _NOT_AFTER.match(self.text[last.idx], end):
            end = short.end()
        if first.idx == last.idx:
            return self.text[first.idx][start:end]
        head = self.text[first.idx][start:]
        return f"{head.rstrip()} {self.text[last.idx][:end]}"

    def holds(self, pick: Pick, places: list[Span]) -> bool:
        """Whether the words of a pick take in one of these places."""
        return any(
            words.overlaps(place)
            for words in self.find(pick.words, set(pick.sentences))
            for place in places
        )

    def ids(self, span: Span) -> set[int]:
        return {t.idx for t in self.stream[span.start : span.end]}

    def token(self, at: int) -> Token:
        return self.stream[at]

    def glued(self, at: int) -> bool:
        """A figure written onto a word, as the 3 of "D3": part of a name, not a dose. Two of
        them are a strength: "AM80/5"."""
        t = self.stream[at]
        return "/" not in t.canon and self.text[t.idx][: t.start][-1:].isalpha()


def piece(speech: Speech, at: int, ends: Callable[[int], bool]) -> Span:
    """The run of tokens around `at` in its sentence, cut where `ends` says a new one begins."""
    idx = speech.token(at).idx
    start = at
    while start > 0 and speech.token(start - 1).idx == idx and not ends(start):
        start -= 1
    end = at + 1
    while end < len(speech.stream) and speech.token(end).idx == idx and not ends(end):
        end += 1
    return Span(start, end)


def sentence_of(speech: Speech, at: int) -> Span:
    """To the full stop: a line of the listener can hold more than one sentence."""

    def ends(n: int) -> bool:
        before, here = speech.token(n - 1), speech.token(n)
        return bool(re.search(r"[.?!]", speech.text[here.idx][before.end : here.start]))

    return piece(speech, at, ends)


def is_question(speech: Speech, span: Span) -> bool:
    last = speech.token(span.end - 1)
    mark = re.search(r"[.?!]", speech.text[last.idx][last.end :])
    return mark is not None and mark[0] == "?"


def joined(said: Sequence[Token], after: Token | None = None) -> str:
    """The words. A "not" before a mark keeps a point: in "if it doesn't, stop it" it is not of
    the stop. `after` is the token that follows them. Whoever looks for a stop reads this text."""
    return " ".join(
        "not." if t.canon == "not" and follows and follows.stop else UNIT.get(t.canon, t.canon)
        for t, follows in zip(said, [*said[1:], after], strict=False)
    )


def plain(speech: Speech, span: Span) -> str:
    after = speech.token(span.end) if span.end < len(speech.stream) else None
    return joined(speech.stream[span.start : span.end], after)


_WHEN = re.compile(
    r"\b(day|week|month|year|fortnight)s?\b|\btomorrow\b"
    r"|\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b"
    r"|\b(january|february|march|april|may|june|july|august|september|october|november|december)\b"
    r"|\b\d+ ?(st|nd|rd|th)\b"
    # a day said in words: "the fifteenth", "twenty first"
    r"|\b(the|20|30) (first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh"
    r"|twelfth|\w+teenth|twentieth|thirtieth)\b"
)
_NO_PLACE_WORDS = (
    "the a our this that clinic hospital lab laboratory pharmacy desk department radiology "
    "downstairs upstairs ground floor"
)
_NO_PLACE = set(_NO_PLACE_WORDS.split())
_PLACE_WORDS = {"hospital", "hospitals", "clinic", "centre", "center", "institute", "healthcare"}
_SPECIALITY = re.compile(
    r"(ology|iatry|iatrics|paedics|pedics|dentistry|physiotherapy)$|^(ent|dental|ortho)$"
)
_PERSON_WORDS = "is are am be was as it you i we my your he she they me him her"  # talk, no name
_NOT_IN_A_NAME = set(_PERSON_WORDS.split())
_LONGEST = {  # words
    "reason": 20,
    "findings": 20,
    "hospital": 6,
    "department": 4,
    "doctor": 5,
    "tests": 25,  # "lipid profile, TSH, vitamin D and B12": several in one answer
    "next_visit": 25,
}


def _is_answer(speech: Speech, field: str, span: Span) -> bool:
    """Whether the words can be what the field asks for. A small model that has nothing to say
    tends to hand back line after line of talk instead."""
    words = [speech.canon(n) for n in range(span.start, span.end)]
    idx = speech.token(span.start).idx

    def before(n: int) -> str:  # the word n places earlier in the same sentence
        at = span.start - n
        return speech.canon(at) if at >= 0 and speech.token(at).idx == idx else ""

    if len(words) > _LONGEST.get(field, len(words)):
        return False
    if field == "next_visit":
        return _WHEN.search(" ".join(words)) is not None
    if field in ("reason", "findings"):  # a question finds nothing, and a strength is a medicine's
        return not set(words) & LOOSE_STRENGTH and not is_question(speech, span)
    if field == "tests":  # a strength or a remark is no test's name
        return not set(words) & (set(UNIT.values()) | _NOT_IN_A_NAME)
    if field == "hospital":
        named = bool(set(words) & _PLACE_WORDS) and not set(words) <= _NO_PLACE
        capital = speech.copy(span)[:1].isupper()
        return named or (capital and before(1) in ("at", "from", "to"))
    if field == "department":
        after = speech.canon(span.end)
        return "department" in (after, before(1)) or any(_SPECIALITY.search(w) for w in words)
    if field == "doctor":
        if set(words) <= {"doctor", "dr", "sir", "madam"} or words[0] in ("mr", "mrs", "ms"):
            return False
        return (
            words[0] in ("dr", "doctor")
            or before(1) == "dr"
            or (before(1) == "doctor" and not speech.token(span.start).stop)
            or (before(2), before(1)) == ("i", "am")
        )
    return True


def _with_its_word(speech: Speech, span: Span) -> Span:
    """A bare length of time takes in the "in" or "after" said straight before it."""
    at = span.start - 1
    same = at >= 0 and speech.token(at).idx == speech.token(span.start).idx
    if same and speech.canon(at) in ("in", "after") and not speech.token(span.start).stop:
        return Span(at, span.end)
    return span


def picks_from(speech: Speech, field: str, answers: list[Words]) -> list[Pick]:
    out: dict[str, Pick] = {}
    for answer in answers:
        within = set(answer.sentences)
        if not within <= speech.text.keys():
            continue
        for span in speech.find(answer.words, within):
            if field == "next_visit":
                span = _with_its_word(speech, span)
            if _is_answer(speech, field, span):
                words = speech.copy(span)
                key = plain(speech, span)
                out.setdefault(key, Pick(field, tuple(sorted(speech.ids(span))), words))
                break
    return list(out.values())


_VISIT = re.compile(r"\b(come|see|visit|back|review|meet|follow|show)\b")
_OF_A_TEST = re.compile(r"\b(repeat|test|scan|report)\b")


def is_visit(speech: Speech, pick: Pick, tests: list[Pick]) -> bool:
    """A time said for a test alone ("repeat it after three months"), or a time that has passed
    ("ten days since"), is not the next visit."""
    said = " ".join(t.canon for i in pick.sentences for t in tokens(speech.text[i]))
    words = " ".join(t.canon for t in tokens(pick.words))
    if re.search(rf"\b{re.escape(words)} (since|ago)\b", said):
        return False
    if _VISIT.search(said):
        return True
    named = (" ".join(t.canon for t in tokens(test.words)) for test in tests)
    return not _OF_A_TEST.search(said) and not any(name in words for name in named)


_CONDITION = re.compile(r"\b(if|unless|maybe|perhaps|in case|may be)\b")  # anywhere
_JUST_BEFORE = re.compile(r"\b(not|before|by)( \w+){0,2}$")  # only just before the words


def with_its_condition(speech: Speech, pick: Pick) -> Pick:
    """The next visit's words, or the whole sentence when it hangs on a condition or a doubt:
    no date is worked out from it then, and the condition is there to read."""
    for span in speech.find(pick.words, set(pick.sentences)):
        sentence = sentence_of(speech, span.start)
        clause = span.start  # back to the comma or other stop that opens the words' clause
        while clause > sentence.start and not speech.token(clause).stop:
            clause -= 1
        before = plain(speech, Span(clause, span.start))
        if _CONDITION.search(plain(speech, sentence)) or _JUST_BEFORE.search(before):
            return Pick(pick.field, pick.sentences, speech.copy(sentence))
    return pick
