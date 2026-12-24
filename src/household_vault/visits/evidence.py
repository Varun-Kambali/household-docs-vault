"""What the sentences of a visit bear out of a model's answers. A word is kept only when it
is in the sentences the answer names, and it is copied from them. Where they do not bear an answer
out, the doubt goes to a person: a strength is listed or marked doubtful, a change is shown
beside what the model claimed, and nothing is settled here.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from decimal import Decimal
from itertools import pairwise
from typing import TYPE_CHECKING, Literal

from household_vault.visits.hear import Sentence
from household_vault.visits.words import Token, tokens

if TYPE_CHECKING:
    from household_vault.visits.questions import Medicine, Words

Change = Literal["new", "continued", "stopped", "mentioned"]


@dataclass(frozen=True)
class Pick:
    field: str
    sentences: tuple[int, ...]
    words: str


@dataclass(frozen=True)
class Dose:
    words: str
    sentence: int  # where the number stands, so that it can be played
    doubt: bool  # False only when the model gave it, a named sentence says it, and order agrees


@dataclass(frozen=True)
class SpokenMedicine:
    name: str
    doses: tuple[Dose, ...]  # in the order said; more than one is for a person to settle
    timing: str | None
    duration: str | None
    change: Change
    claimed: Change  # the model's word for it
    sentences: tuple[int, ...]


_UNIT = {
    **dict.fromkeys(("mg", "milligram", "milligrams"), "mg"),
    **dict.fromkeys(("mcg", "microgram", "micrograms"), "mcg"),
    **dict.fromkeys(("ml", "millilitre", "millilitres", "milliliter", "milliliters"), "ml"),
    **dict.fromkeys(("g", "gram", "grams"), "g"),
    **dict.fromkeys(("%", "percent"), "percent"),
    **dict.fromkeys(("iu", "unit", "units"), "units"),
}
_LOOSE_STRENGTH = {"mg", "mcg", "ml"}  # units that mean a medicine wherever they are said
_TIME = {f"{w}{s}" for w in ("day", "week", "month", "year", "hour", "minute") for s in ("", "s")}
_TIME |= {"times"}
_COUNTED = {
    f"{w}{s}"
    for w in ("tablet", "capsule", "drop", "spoon", "cup", "dose", "puff", "sachet")
    for s in ("", "s")
}
_BETWEEN = {"a", "an", "small", "big", "full", "more", "whole"}  # "one small cup"
_ARTICLES = {"a", "an", "the", "your", "my", "this", "that"}
_NOT_A_STRENGTH = {  # what follows a number that is a count, a day, a time or another measure
    *("litre", "litres", "liter", "liters", "kilo", "kilos", "kg"),
    *("st", "nd", "rd", "th", "am", "pm", "oclock"),
    *("january", "february", "march", "april", "may", "june", "july"),
    *("august", "september", "october", "november", "december"),
    *_COUNTED,
}
_GENERIC_WORDS = (
    "the a an your my this that these those new old small big one two other same second third "
    "tablet tablets capsule capsules pill pills medicine medicines medication medications syrup "
    "drop drops injection ointment cream antibiotic antibiotics painkiller pain cholesterol "
    "pressure bp sugar diabetes thyroid blood fever cough eye lubricating morning night"
)
_GENERIC = set(_GENERIC_WORDS.split())
_CLAUSE_WORDS = {"and", "but", "then"}
_STOP = re.compile(
    r"(?<!not )(?<!dont )(?<!never )(?<!not to )\b(stop|stopped|stopping|discontinue|"
    r"discontinued|hold)\b|\bno longer\b|\bnot any ?more\b|\b(dont|do not) (take|continue)\b"
    r"|\b(not|cannot|cant|wont|no need to|need not)( to)? continue\b"
)
_COURSE_END = re.compile(  # a stop after a length of time ends a course
    r"\b((for|after) (\d+|a) (day|week|month|fortnight)s?|until|till)\b.*\bstop\b"
)
# past the name's own clause, a stop is the medicine's only when nothing else is its object:
# "now stop it" is, "stop smoking" is not
_ITS_OBJECT = re.compile(
    r"$| (it|that|this|them|now|today|from|for|taking|using|completely"
    r"|the (tablet|tablets|capsule|capsules|medicine|syrup|drops))\b"
)
_UNDER_WAY = re.compile(r"\bnow\b|\b(been|had)\b")  # a course already run: "stop" means now
_RELATIVE = r"(wife|husband|son|daughter|mother|father|brother|sister|mum|mom|dad)"
_NOT_NOW = re.compile(
    # in the past
    r"\bused to\b|\b(years?|months?) ago\b|\blast year\b|\bpreviously\b|\bin the past\b"
    # not to be taken
    r"|\bavoid\b|\bnever take\b|\ballergic\b"
    # someone else's
    rf"|\b(your|his|her|my) {_RELATIVE}\b.*\b(takes|taking|is on|was on)\b"
    # perhaps later
    r"|\bif\b.*\b(will|would|may|might)\b|\b(will|would|may|might)\b.*\bif\b"
)
_CHANGED = re.compile(  # after these, a number is a new strength
    r"\b(sorry|no|i mean|actually)\b"
    r"|\b(increase|increasing|increased|reduce|reducing|reduced|go up|goes up|going up|go down|"
    r"goes down)\b.*\bto\b"
)


@dataclass(frozen=True)
class _Span:
    start: int  # positions in the stream of tokens, `end` not included
    end: int

    def overlaps(self, other: _Span) -> bool:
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
        return _UNIT.get(word, word)

    def find(self, words: str, within: set[int] | None = None) -> list[_Span]:
        """Where these words stand, in one sentence or running into the next."""
        wanted = [_UNIT.get(t.canon, t.canon) for t in tokens(words)]
        out: list[_Span] = []
        for at in range(len(self.stream) - len(wanted) + 1 if wanted else 0):
            if any(self.canon(at + n) != word for n, word in enumerate(wanted)):
                continue
            ids = [t.idx for t in self.stream[at : at + len(wanted)]]
            if within is not None and not within.issuperset(ids):
                continue
            if all(b - a in (0, 1) for a, b in pairwise(ids)):
                out.append(_Span(at, at + len(wanted)))
        return out

    def copy(self, span: _Span) -> str:
        first, last = self.stream[span.start], self.stream[span.end - 1]
        if first.idx == last.idx:
            return self.text[first.idx][first.start : last.end]
        head = self.text[first.idx][first.start :]
        return f"{head.rstrip()} {self.text[last.idx][: last.end]}"

    def holds(self, pick: Pick, places: list[_Span]) -> bool:
        """Whether the words of a pick take in one of these places."""
        return any(
            words.overlaps(place)
            for words in self.find(pick.words, set(pick.sentences))
            for place in places
        )

    def ids(self, span: _Span) -> set[int]:
        return {t.idx for t in self.stream[span.start : span.end]}

    def token(self, at: int) -> Token:
        return self.stream[at]

    def glued(self, at: int) -> bool:
        """A figure written onto a word, as the 3 of "D3": part of a name, not a dose."""
        t = self.stream[at]
        return t.start > 0 and self.text[t.idx][t.start - 1].isalpha()


def _next_word(speech: Speech, at: int) -> str:
    """The word after `at` that says what the number counts."""
    after = at + 1
    while speech.canon(after) in _BETWEEN:
        after += 1
    return speech.canon(after)


def _is_rate(speech: Speech, at: int) -> bool:
    """ "40 a day": a strength, or a count of something taken that often. It is doubted."""
    return speech.canon(at + 1) in ("a", "an") and _next_word(speech, at) in _TIME


def _strength(speech: Speech, at: int) -> _Span | None:
    """The number at `at` with its unit, unless it counts days, tablets or the like."""
    word = speech.canon(at)
    if not (speech.token(at).number or word in ("half", "quarter")) or speech.glued(at):
        return None
    counted = _next_word(speech, at)
    small = word in ("1", "0.5", "half", "quarter") or "/" in word  # a fraction
    if small and counted in _COUNTED:
        return None
    if counted in _TIME and (small or (Decimal(word) < 100 and not _is_rate(speech, at))):
        return None
    unit = speech.canon(at + 1)
    return _Span(at, at + 2 if unit in _UNIT.values() or unit in _COUNTED else at + 1)


def _goes_to(speech: Speech, span: _Span, names: list[tuple[_Span, str]]) -> str | None:
    """Whose strength the order of words says this is. "Of" and a name straight after it say
    what follows; otherwise the last name before it, or else the first after."""
    at, idx = span.end, speech.token(span.start).idx
    starts = {hit.start: key for hit, key in sorted(names, key=lambda n: n[0].end)}
    if at < len(speech.stream) and speech.token(at).idx == idx:
        if speech.canon(at) == "of":
            at += 1
            while speech.canon(at) in _ARTICLES:
                at += 1
            return starts.get(at)
        if at in starts and not speech.token(at).stop:
            return starts[at]
    near = [n for n in names if abs(speech.token(n[0].start).idx - idx) <= 2]
    before = [n for n in near if n[0].start <= span.start]
    if before:
        return max(before, key=lambda n: (n[0].start, n[0].end))[1]
    return min(near, key=lambda n: n[0].start)[1] if near else None


def _said_after(speech: Speech, own: list[_Span], others: list[_Span]) -> list[_Span]:
    """Strengths code itself finds after a medicine's name, to the end of the next sentence: one
    straight after the name, one with a unit in the name's own clause or opening the next
    sentence, and one that corrects ("make it eighty")."""
    starts = {hit.start for hit in others}
    found: list[_Span] = []
    for hit in own:
        last = speech.token(hit.end - 1).idx + 1
        for at in range(hit.end, len(speech.stream)):
            if speech.token(at).idx > last or at in starts:
                break
            if (span := _strength(speech, at)) is None or speech.canon(at + 1) in _COUNTED:
                continue
            with_unit = span.end - span.start == 2
            straight = at == hit.end and not speech.token(at).stop
            before = f"{speech.canon(at - 2)} {speech.canon(at - 1)}"
            corrects = before in ("make it", "make that") or speech.canon(at + 1) == "instead"
            beside = with_unit and (
                at == hit.end
                or not any(speech.token(n).stop for n in range(hit.end, at + 1))
                or speech.token(at - 1).idx != speech.token(at).idx
            )
            if beside or corrects or straight:
                found.append(span)
    return found


def _near(speech: Speech, own: list[_Span], others: list[_Span]) -> set[int]:
    """What is said after a medicine's name: to the end of the second sentence after it, or
    until another medicine is named."""
    starts = {hit.start for hit in others}
    out: set[int] = set()
    for hit in own:
        last = speech.token(hit.end - 1).idx + 2
        for at in range(hit.end, len(speech.stream)):
            if speech.token(at).idx > last or at in starts:
                break
            out.add(at)
    return out


def _is_loose(speech: Speech, at: int) -> bool:
    """A number that could be a strength: not a count, a day or a time."""
    span = _strength(speech, at)
    if span is None or (speech.canon(at) == "1" and not _unit_of(speech, span)):
        return False  # a bare "one" is "that one", or one tablet
    after = {speech.canon(at + 1), _next_word(speech, at)}
    return not after & _NOT_A_STRENGTH


def _for_now(speech: Speech, at: int) -> bool:
    """Whether the sentence at `at` says something about this patient now."""
    sentence = _sentence_of(speech, at)
    return not (_is_question(speech, sentence) or _NOT_NOW.search(_plain(speech, sentence)))


def _ends_course(said: str) -> bool:
    return bool(_COURSE_END.search(said)) and not _UNDER_WAY.search(said)


def _stops_near(speech: Speech, own: list[_Span], others: list[_Span]) -> set[int]:
    """The sentences that stop a medicine after naming it."""
    out: set[int] = set()
    for hit in own:
        near = sorted(_near(speech, [hit], others))
        for at in near:
            sentence = _sentence_of(speech, at)
            here = [n for n in near if sentence.start <= n < sentence.end]
            said = _plain(speech, _Span(here[0], here[-1] + 1))
            since = _plain(speech, _Span(hit.start, here[-1] + 1))
            its = any(_ITS_OBJECT.match(said, m.end()) for m in _STOP.finditer(said))
            if its and _for_now(speech, at) and not _ends_course(since):
                out.add(speech.token(at).idx)
    return out


def _numbers(given: list[str]) -> list[tuple[str, str]]:
    """The strengths in what the model gave: each number, with its unit or "". Numbers of days,
    and "one tablet", are how long and how often."""
    out: dict[tuple[str, str], None] = {}
    for words in given:
        speech = Speech([Sentence(0, 0, 0, words, True)])
        for at in range(len(speech.stream)):
            if _strength(speech, at) is None:
                continue
            unit = speech.canon(at + 1)
            out[speech.canon(at), unit if unit in _UNIT.values() else ""] = None
    return list(out)


def _unit_of(speech: Speech, span: _Span) -> str:
    return next(
        (w for n in range(span.start, span.end) if (w := speech.canon(n)) in _UNIT.values()), ""
    )


def _each_dose_once(speech: Speech, spans: list[tuple[_Span, bool]]) -> tuple[Dose, ...]:
    """In the order first said. The same number said again is the same dose, kept where it is
    not doubted and in its fullest words, unless it is said with another unit."""
    kept: list[tuple[_Span, bool]] = []
    for span, doubt in sorted(spans, key=lambda s: (s[0].start, s[0].end)):
        for at, (other, doubted) in enumerate(kept):
            units = {_unit_of(speech, span), _unit_of(speech, other)} - {""}
            if speech.canon(span.start) == speech.canon(other.start) and len(units) < 2:
                better = (not doubt, span.end - span.start)
                if better > (not doubted, other.end - other.start):
                    kept[at] = (span, doubt)
                break
        else:
            kept.append((span, doubt))
    return tuple(
        Dose(speech.copy(span), speech.token(span.start).idx, doubt) for span, doubt in kept
    )


def _owned(speech: Speech, span: _Span, own: list[_Span], others: list[_Span]) -> bool:
    """Whether a timing belongs to the medicine at `own`: the last medicine named before it,
    or, when none was, the first named after."""
    names = [(hit, "own") for hit in own] + [(hit, "other") for hit in others]
    return _goes_to(speech, span, names) == "own"


def _piece(speech: Speech, at: int, ends: Callable[[int], bool]) -> _Span:
    """The run of tokens around `at` in its sentence, cut where `ends` says a new one begins."""
    idx = speech.token(at).idx
    start = at
    while start > 0 and speech.token(start - 1).idx == idx and not ends(start):
        start -= 1
    end = at + 1
    while end < len(speech.stream) and speech.token(end).idx == idx and not ends(end):
        end += 1
    return _Span(start, end)


def _clause(speech: Speech, at: int) -> _Span:
    return _piece(speech, at, lambda n: speech.token(n).stop or speech.canon(n) in _CLAUSE_WORDS)


def _sentence_of(speech: Speech, at: int) -> _Span:
    """To the full stop: a line of the listener can hold more than one sentence."""

    def ends(n: int) -> bool:
        before, here = speech.token(n - 1), speech.token(n)
        return bool(re.search(r"[.?!]", speech.text[here.idx][before.end : here.start]))

    return _piece(speech, at, ends)


def _is_question(speech: Speech, span: _Span) -> bool:
    last = speech.token(span.end - 1)
    mark = re.search(r"[.?!]", speech.text[last.idx][last.end :])
    return mark is not None and mark[0] == "?"


def _plain(speech: Speech, span: _Span) -> str:
    return " ".join(speech.canon(n) for n in range(span.start, span.end))


def _borne_out(speech: Speech, claimed: Change, own: list[_Span], stopped: bool) -> Change:
    """What the words say beside what the model claims. A claimed stop stays: a person is asked
    about every stop. "New" or "continued" becomes "stopped" where the medicine's own clause or
    the words near it say so, and "mentioned" only where no place that names it is about this
    patient now."""
    if claimed in ("stopped", "mentioned"):
        return claimed
    now = False
    for hit in own:
        if not _for_now(speech, hit.start):
            continue
        now = True
        if _STOP.search(_plain(speech, _clause(speech, hit.start))):
            said = _plain(speech, _sentence_of(speech, hit.start))
            stopped = stopped or not _ends_course(said)
    if stopped:
        return "stopped"
    return claimed if now else "mentioned"


def _name(words: str) -> tuple[str, list[str]]:
    """The model's name without the words around it, and a strength it wrote into the name."""
    parts = tokens(words)
    end = len(parts)
    start = 0
    while end > start:
        last = parts[end - 1]
        glued = last.start > 0 and words[last.start - 1].isalpha()
        if not (
            last.canon in _GENERIC
            or _UNIT.get(last.canon)
            or (last.number and not glued and end - 1 > start)
        ):
            break
        end -= 1
    while start < end and parts[start].canon in _GENERIC:
        start += 1
    if start == end:
        return "", []
    name = words[parts[start].start : parts[end - 1].end]
    rest = words[parts[end - 1].end :].strip()
    return name, [rest] if any(t.number for t in parts[end:]) else []


_MOST_LINES = 3  # listed for one name
_PRECEDENCE: tuple[Change, ...] = ("stopped", "new", "continued", "mentioned")


@dataclass
class _Found:
    """One medicine, gathered from every entry the model gave for its name."""

    own: list[_Span]
    within: set[int]
    given: list[str]  # the strengths, as the model wrote them
    claimed: set[Change]
    timing: list[str]
    duration: list[str]


def _strengths(
    speech: Speech, key: str, one: _Found, names: list[tuple[_Span, str]], given_to: set[str]
) -> tuple[list[tuple[_Span, bool]], list[_Span], set[int], set[int] | None]:
    """A medicine's strengths, each with its doubt; every place one of them was said; the
    sentences to list because a strength the model gave is said for no medicine or another; and,
    when one could not be kept, the sentences that say it (None when all were). `given_to` holds
    the numbers the model gave to other medicines."""
    out: list[tuple[_Span, bool]] = []
    places: list[_Span] = []
    listed: set[int] = set()
    dropped: set[int] | None = None
    named_at = {i for hit in one.own for i in speech.ids(hit)}
    everywhere = [s for at in range(len(speech.stream)) if (s := _strength(speech, at))]
    for number, unit in _numbers(one.given):
        same = [s for s in everywhere if speech.canon(s.start) == number]
        hits = [s for s in same if not unit or _unit_of(speech, s) in ("", unit)]
        mine = [s for s in hits if _goes_to(speech, s, names) == key]
        in_named = [s for s in mine if speech.token(s.start).idx in one.within]
        out += [(s, False) for s in in_named] or [(s, True) for s in mine]
        places += mine
        if not mine:
            dropped = (dropped or set()) | {
                t.idx
                for at, t in enumerate(speech.stream)
                if speech.canon(at) == number and t.idx in named_at | one.within
            }
            listed |= {speech.token(s.start).idx for s in same}
            unsaid = all(speech.canon(at) != number for at in range(len(speech.stream)))
            if unsaid or (same and not hits):  # made up, or said with another unit
                listed |= named_at
    held = {speech.canon(s.start) for s, _ in out}
    for span in _said_after(speech, one.own, [hit for hit, other in names if other != key]):
        number = speech.canon(span.start)
        if _goes_to(speech, span, names) == key and (number in held or number not in given_to):
            out.append((span, True))
            places.append(span)
    for at, (span, doubt) in enumerate(out):
        number = speech.canon(span.start)
        said = [s.start for s in places if speech.canon(s.start) == number]
        for_now = any(_for_now(speech, start) for start in said)
        out[at] = (span, doubt or not for_now or any(_is_rate(speech, start) for start in said))
    return out, places, listed, dropped


# when, how often or how long: a number, a part of the day, a meal, or one of these words
_SAYS_WHEN = re.compile(
    r"\d|\b(morning|afternoon|evening|night|nightly|tonight|noon|bedtime|sleep)\b"
    r"|\b(breakfast|lunch|dinner|supper|meal|meals|food|tea|stomach)\b"
    r"|\b(daily|weekly|monthly|hourly|alternate|needed|required|sos|when|before|after|once|twice"
    r"|thrice|every|day|week|month|fortnight|hour)s?\b"
)


def _beside(
    speech: Speech,
    wanted: list[str],
    within: set[int],
    strengths: set[str],
    own: list[_Span],
    others: list[_Span],
) -> str | None:
    """The model's timing or duration where it was said for this medicine. It never holds a
    strength: a number with a unit, or one that is some medicine's dose."""
    for words in wanted:
        for span in speech.find(words, within):
            parts = range(span.start, span.end)
            said = {speech.canon(n) for n in parts}
            numbers = {speech.canon(n) for n in parts if _strength(speech, n)}
            if not _SAYS_WHEN.search(_plain(speech, span)):
                continue
            if said & set(_UNIT.values()) or numbers & strengths:
                continue
            if _owned(speech, span, own, others):
                return speech.copy(span)
    return None


def medicines_from(
    speech: Speech, entries: list[Medicine]
) -> tuple[list[SpokenMedicine], list[Pick]]:
    read = []
    for entry in entries:
        name, extra = _name(entry.name)
        if name:  # a word for any medicine is not one
            key = " ".join(t.canon for t in tokens(name))
            read.append((entry, key, name, entry.doses + extra, speech.find(name)))
    names = [(hit, key) for _, key, _, _, hits in read for hit in hits]
    found: dict[str, _Found] = {}
    refused: set[int] = set()
    for entry, key, name, given, hits in read:
        named = set(entry.sentences)
        if not hits:  # a name nobody said, as the model spells it: where it says it heard it
            refused |= set(sorted(named & speech.text.keys())[:_MOST_LINES])
            continue
        if not (named <= speech.text.keys() and speech.find(name, named)):
            numbers = {number for number, _ in _numbers(given)}
            refused |= {t.idx for t in speech.stream if t.idx in named and t.canon in numbers}
            refused |= {i for hit in hits for i in speech.ids(hit)}
            continue
        one = found.setdefault(key, _Found(hits, set(), [], set(), [], []))
        one.within |= named
        one.given += given
        one.claimed.add(entry.change)
        one.timing += [entry.timing] if entry.timing else []
        one.duration += [entry.duration] if entry.duration else []

    used: set[int] = set()  # positions of the numbers a medicine holds
    spans: dict[str, list[tuple[_Span, bool]]] = {}
    unkept: dict[str, set[int] | None] = {}
    for key, one in found.items():
        given_to = {
            number
            for other, its in found.items()
            if other != key
            for number, _ in _numbers(its.given)
        }
        spans[key], places, listed, unkept[key] = _strengths(speech, key, one, names, given_to)
        used |= {at for span in places for at in range(span.start, span.end)}
        refused |= listed
    strengths = {speech.canon(span.start) for some in spans.values() for span, _ in some}
    strengths |= {number for one in found.values() for number, _ in _numbers(one.given)}
    out: list[tuple[int, SpokenMedicine]] = []
    attributed: set[int] = set()  # numbers no medicine holds that stand near one
    for key, one in found.items():
        within = one.within | {speech.token(span.start).idx for span, _ in spans[key]}
        others = [hit for hit, other in names if other != key]
        claimed = next(c for c in _PRECEDENCE if c in one.claimed)
        first = min((h for h in one.own if speech.ids(h) & within), key=lambda h: h.start)
        # doubt goes onto the medicine, and the lines that raise it go with it
        near = _near(speech, one.own, others)
        loose = {at for at in near - used if _is_loose(speech, at)}
        attributed |= {at for at in loose if speech.canon(at + 1) not in _LOOSE_STRENGTH}
        stops = _stops_near(speech, one.own, others)
        doubted = bool(loose) or unkept[key] is not None
        kept = [(span, doubt or doubted) for span, doubt in spans[key]]
        raised = {speech.token(at).idx for at in loose} | stops | (unkept[key] or set())
        medicine = SpokenMedicine(
            speech.copy(first),
            _each_dose_once(speech, kept),
            _beside(speech, one.timing, within, strengths, one.own, others),
            _beside(speech, one.duration, within, strengths, one.own, others),
            _borne_out(speech, claimed, one.own, bool(stops)),
            claimed,
            tuple(sorted(within | raised)),
        )
        out.append((first.start, medicine))
    medicines = [m for _, m in sorted(out, key=lambda pair: pair[0])]
    # a strength that no medicine holds is not lost: one with a unit, or one that corrects
    for at, token in enumerate(speech.stream):
        if at in used | attributed or _strength(speech, at) is None:
            continue
        before = " ".join(speech.canon(n) for n in range(at) if speech.token(n).idx == token.idx)
        if speech.canon(at + 1) in _LOOSE_STRENGTH or _CHANGED.search(before):
            refused.add(token.idx)
    return medicines, [Pick("medicines", (i,), speech.text[i]) for i in sorted(refused)]


_WHEN = re.compile(
    r"\b(day|week|month|year|fortnight)s?\b|\btomorrow\b"
    r"|\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b"
    r"|\b(january|february|march|april|may|june|july|august|september|october|november|december)\b"
    r"|\b\d+ ?(st|nd|rd|th)\b"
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


def _is_answer(speech: Speech, field: str, span: _Span) -> bool:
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
        return not set(words) & _LOOSE_STRENGTH and not _is_question(speech, span)
    if field == "tests":  # a strength or a remark is no test's name
        return not set(words) & (set(_UNIT.values()) | _NOT_IN_A_NAME)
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


def _with_its_word(speech: Speech, span: _Span) -> _Span:
    """A bare length of time takes in the "in" or "after" said straight before it."""
    at = span.start - 1
    same = at >= 0 and speech.token(at).idx == speech.token(span.start).idx
    if same and speech.canon(at) in ("in", "after") and not speech.token(span.start).stop:
        return _Span(at, span.end)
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
                key = _plain(speech, span)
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


_CONDITION = re.compile(r"\b(if|unless|maybe|perhaps|in case|may be)\b")


def with_its_condition(speech: Speech, pick: Pick) -> Pick:
    """The next visit's words, or the whole sentence when it hangs on a condition or a doubt:
    no date is worked out from it then, and the condition is there to read."""
    for span in speech.find(pick.words, set(pick.sentences)):
        sentence = _sentence_of(speech, span.start)
        if _CONDITION.search(_plain(speech, sentence)):
            return Pick(pick.field, pick.sentences, speech.copy(sentence))
    return pick


def left_out(speech: Speech, names: list[str], medicines: list[SpokenMedicine]) -> set[int]:
    """The sentences that name a medicine the list does not have. Each place is judged by
    itself: "Telma" is listed where it stands in "Telma H", and nowhere else by that."""
    listed = [hit for m in medicines for hit in speech.find(m.name)]
    out: set[int] = set()
    for given in names:
        name, _ = _name(given)
        missing = {
            i
            for hit in (speech.find(name) if name else [])
            if not any(hit.overlaps(mine) for mine in listed)
            for i in speech.ids(hit)
        }
        out |= set(sorted(missing)[:_MOST_LINES])
    return out
