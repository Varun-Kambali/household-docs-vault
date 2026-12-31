"""The medicines of a visit against the prescription, and whether a person must be asked.

A row goes unasked only when the paper of that day bears out what was heard: the same name, the
same strengths, no doubt and no line left over that could change them. A needless question costs
one tap; a wrong strength that nobody is asked about does harm. So wherever a rule could go
either way, the row is asked. Brand and generic names are two names here.
"""

from __future__ import annotations

import functools
import math
import re
from collections.abc import Collection, Sequence
from dataclasses import dataclass, replace
from decimal import Decimal
from difflib import SequenceMatcher
from typing import Literal

from household_vault.schemas.medical import Medicine
from household_vault.visits.draft import Pick, SpokenMedicine
from household_vault.visits.evidence import UNIT
from household_vault.visits.hear import Sentence
from household_vault.visits.strengths import CHANGED, speaks_of_a_stop
from household_vault.visits.words import Token, tokens

NEAR = 0.75  # how alike two names must be to be shown as one, and asked
LEAD = 0.08  # how far the closest known name must be ahead of the next one to be offered
# Before a printed name of up to six letters counts as said, so that "come" is not Omez. Only
# where a match makes a row less like "not heard"; a search that asks more keeps NEAR.
SHORT_NEAR = math.nextafter(0.81, 1)

State = Literal["same", "close", "only_heard", "only_paper", "no_paper"]
Why = Literal[
    "not_all_read",  # the model left part of the visit unanswered
    "no_paper",  # no prescription is filed
    "not_on_paper",
    "not_listed",  # printed, and a line seems to name it, but the draft does not list it
    "no_name",  # a printed row without a name
    "name",  # the two names are alike and not the same
    "no_dose",
    "doses",  # several strengths, or one name heard twice, and the paper does not have just those
    "strength",
    "doubt",
    "change",  # stopped, or only mentioned
    "other_line",  # a line says another number after the name, or stops or changes it
    "unplaced",  # a line that was heard and not placed may be about it
    "another_day",  # the prescription is not of the day of the visit
    "other_name",  # only heard or only printed, and the other is there in the same strength
]

_FORM_WORDS = (
    "tab tablet tablets cap capsule capsules syrup syp injection inj drop drops cream gel "
    "ointment oint suspension susp spray inhaler solution lotion powder sachet"
)
_FORMS = frozenset(_FORM_WORDS.split())
# The plain words that may follow a name or its strength. Any other may be the rest of another
# medicine's name ("MV", "Gold"), so this is the list of what is harmless, not of what is not: a
# word missing from it costs one question.
_ORDINARY_WORDS = (
    # pronouns, joining words and answers
    "i a an the you your he she its his her him they them their we us our my this that "
    "these those one and but so because cause if when while then than like since "
    "right okay ok no not please doctor sir madam "
    # questions
    "what which who whom whose where why how whether whenever wherever whatever however "
    # being, taking and helping
    "is was were been being has have had do does did will would can could may "
    "might should must shall continue continues take takes taken taking start started starts "
    "stop stopped give gives given use used using apply put get gets keep keeps help helps "
    "work works need needs swallow chew shake finish avoid skip change feel "
    "come comes go goes stay stays suits prevent causes "
    # where
    "in on at with without for from to of by into over under about around near off up down "
    "out between along through per "
    # when and how often
    "after before during until till once twice thrice daily weekly monthly morning afternoon "
    "evening night nights noon midnight bedtime day days week weeks month months year years "
    "hour hours minute minutes today tomorrow tonight yesterday monday tuesday wednesday "
    "thursday friday saturday sunday now later soon onwards ago next last first every "
    "alternate empty stomach food meal meals breakfast lunch dinner water milk "
    # body places
    "eye eyes ear ears nose mouth throat skin face arm arms leg legs knee knees back chest "
    "tongue scalp head hand hands foot feet neck elbow elbows cheek cheeks lips gums teeth "
    "joint joints area patch both "
    # how much and how
    "also too only just again still already always never sometimes usually instead actually "
    "completely same new old full little more half quarter whole fine good safe "
    "enough alone together any some all longer anymore lubricating "
    # what a dose is counted in
    "puff puffs spoon spoons teaspoon teaspoons tablespoon tablespoons cup cups sachet sachets "
    "dose doses"
)
_ORDINARY = frozenset(_ORDINARY_WORDS.split())
# may end a name when said after one ("Telma AM"), and are still everyday words elsewhere
_EVERYDAY_WORDS = "am me it mix regular see be are as or less yes each control controls complete"
_EVERYDAY = _ORDINARY | frozenset(_EVERYDAY_WORDS.split())
# "a" and "at" end real names ("Telma AT"), so what follows them decides
_AFTER_AT_WORDS = (
    "morning afternoon evening night nights noon midnight bedtime breakfast lunch dinner meal "
    "meals food the your this that any same first least home"
)
_AFTER_AT = frozenset(_AFTER_AT_WORDS.split())
_AFTER_A_WORDS = (
    "day week month year hour fortnight few little half quarter full small tablet tab capsule "
    "cap spoon teaspoon tablespoon puff dose cup glass drop sachet"
)
_AFTER_A = frozenset(_AFTER_A_WORDS.split())
_CLOCK = (["am"], ["pm"], ["oclock"], ["a", "m"], ["p", "m"])
# written with a capital in the middle of a line, and still no part of a name
_PLAIN_CAPITALS_WORDS = (
    "i ok okay doctor sir madam monday tuesday wednesday thursday friday saturday sunday"
)
_PLAIN_CAPITALS = frozenset(_PLAIN_CAPITALS_WORDS.split())
_SOLID_WORDS = "tab tablet cap capsule"  # may follow a strength over 10; a plural is a count
_SOLIDS = frozenset(_SOLID_WORDS.split())
_UNITS = {**UNIT, "gm": "g", "\u00b5g": "mcg", "\u03bcg": "mcg"}
_IN_MG = {"g": Decimal(1000), "mcg": Decimal("0.001")}


@dataclass(frozen=True)
class Compared:
    state: State
    heard: SpokenMedicine | None
    paper: Medicine | None
    ask: bool
    sentences: tuple[int, ...]  # the lines to play
    why: tuple[Why, ...]  # empty when the row is not asked
    # with "other_name": what the medicine may be called on the other side, with the strength
    other_names: tuple[str, ...] = ()
    # those of the lines that "name", "other_line" and "not_listed" come from
    raised: frozenset[int] = frozenset()


def number_said(words: str) -> Decimal | None:
    """The one number the words say, or None when they say none or could say two."""
    said = tokens(words)
    if len(said) != 1 or not said[0].number or "/" in said[0].canon:
        return None
    # "one forty" is 140, or one of the 40
    if re.match(r"\s*one[\s-]+(?!and\b|point\b|hundred\b|thousand\b)[a-z]", words.lower()):
        return None
    return Decimal(said[0].canon)


# a number as printed with its unit, or ""
_Strength = tuple[tuple[Decimal, str], ...]


def read_strength(text: str, *, joined: bool = False) -> _Strength | None:
    """The numbers of a strength, or None when the text holds anything but numbers, units and a
    last "tablet" or "capsule" after a number over 10. `joined` reads "one twenty" as 120, for
    the paper to settle."""
    out: list[tuple[Decimal, str]] = []
    said = tokens(text)
    for token in said:
        if token.number:
            raw = text[token.start : token.end]
            figure = joined or raw[0] in "0123456789."
            if "/" in token.canon and figure:
                out += [(Decimal(n), "") for n in token.canon.split("/")]
                continue
            value = Decimal(token.canon) if figure else number_said(raw)
            if value is None:
                return None
            out.append((value, ""))
        elif token.canon in _UNITS and out and not out[-1][1]:
            out[-1] = (out[-1][0], _UNITS[token.canon])
        elif token.canon in _SOLIDS and out and out[-1][0] > 10 and token is said[-1]:
            continue
        else:
            return None
    return tuple(out) or None


def _figure(said: list[Token], at: int) -> _Strength | None:
    """The number at `at` with the unit said after it."""
    unit = said[at + 1].canon if at + 1 < len(said) else ""
    return read_strength(f"{said[at].canon} {unit if unit in _UNITS else ''}", joined=True)


def same_strength(a: _Strength | None, b: _Strength | None) -> bool:
    """A unit missing on one side is no difference; the numbers are then taken as written."""
    if a is None or b is None or len(a) != len(b):
        return False
    for (x, unit), (y, other) in zip(a, b, strict=True):
        if unit and other:
            x, y = x * _IN_MG.get(unit, 1), y * _IN_MG.get(other, 1)
            unit, other = ("mg" if u in _IN_MG else u for u in (unit, other))
            if unit != other:
                return False
        if x != y:
            return False
    return True


def name_words(name: str) -> list[str]:
    every = [t.canon for t in tokens(name.replace("+", " plus "))]
    return [w for w in every if w not in _FORMS] or every


def name_key(name: str) -> str:
    return "".join(name_words(name))


def _leading(name: str) -> list[str]:
    """The leading words of a name, three letters or more: what is said when the rest is not."""
    words = name_words(name)
    starts = ("".join(words[:end]) for end in range(len(words) - 1, 0, -1))
    return [start for start in starts if len(start) >= 3]


def _alike(a: str, b: str) -> float:
    return SequenceMatcher(None, a, b, autojunk=False).ratio()


def _as_alike_as(a: str, b: str, bar: float) -> bool:
    # no more letters can match than the shorter has, or than b holds of a's: most stretches
    # fail on that, and comparing is what takes the time
    need = bar * (len(a) + len(b))
    return (
        2 * min(len(a), len(b)) >= need
        and 2 * sum(map(a.__contains__, b)) >= need
        and _alike(a, b) >= bar
    )


def _likeness(a: str, b: str) -> float:
    """How alike two names are. A name that only goes on further is always alike enough."""
    ratio = _alike(name_key(a), name_key(b))
    return max(ratio, NEAR) if name_key(a) in _leading(b) or name_key(b) in _leading(a) else ratio


def offer(name: str, known: Sequence[str]) -> str | None:
    """The one known name that `name` is clearly closest to. It is only ever a question."""
    closest = {name_key(k): (_alike(name_key(name), name_key(k)), k) for k in reversed(known)}
    ranked = sorted(closest.values(), reverse=True)
    if not ranked or ranked[0][0] < NEAR:
        return None
    if len(ranked) > 1 and ranked[0][0] - ranked[1][0] < LEAD:
        return None
    return ranked[0][1]


def most_alike_whole(one: str, other: str, least: float) -> bool:
    """Whether two names are `least` alike, and less alike with any last words taken off either:
    "Augmentin Duo" is not most alike "Augmentin", nor "Pan" most alike "Pan D"."""
    a, b = name_words(one), name_words(other)
    whole = _alike("".join(a), "".join(b))
    return whole >= least and all(
        _alike("".join(a[:i]), "".join(b[:j])) < whole
        for i in range(1, len(a) + 1)
        for j in range(1, len(b) + 1)
        if (i, j) != (len(a), len(b))
    )


def _places_of(name: str, said: list[Token]) -> list[range]:
    """Where the name is there as whole words that follow each other. Nothing near counts."""
    key, out = name_key(name), []
    for start in range(len(said)):
        joined, end = "", start
        while end < len(said) and len(joined) < len(key):  # no longer run can be the name
            joined += said[end].canon
            end += 1
        if key and joined == key:
            out.append(range(start, end))
    return out


def _goes_into_capitals(place: range, said: list[Token], line: str) -> bool:
    """A few capitals with no mark before them: "Pan D", "Telma AM"."""
    if place.stop == len(said):
        return False
    after = said[place.stop]
    word = line[after.start : after.end]
    return (
        not line[said[place.stop - 1].end : after.start].strip(" -")
        and len(word) <= 3
        and word.isalpha()
        and word.isupper()
        and after.canon not in _PLAIN_CAPITALS
        and word.lower() not in _UNITS
    )


def stands_alone(name: str, text: str, own: Collection[str]) -> bool:
    """Whether the name is there somewhere as itself, and not as the beginning of a longer one:
    of one that goes on in capitals, or of another of the person's own names."""
    line = _spoken(text)
    said, length = tokens(line), len(name_key(name))
    longer = [other for other in own if len(name_key(other)) > length]
    taken = {(p.start, p.stop) for other in longer for p in _places_of(other, said)}
    return any(
        not _goes_into_capitals(place, said, line)
        and not any(start == place.start and stop > place.stop for start, stop in taken)
        for place in _places_of(name, said)
    )


def stands_in(name: str, text: str) -> bool:
    return bool(_places_of(name, tokens(_spoken(text))))


def sentences_round(
    name: str, sentences: Sequence[Sentence], among: Collection[int] | None = None
) -> list[list[Token]]:
    """Of each place where the name is, the words from the full stop before it to the one after
    it. With `among`, only of places in those lines."""
    said = word_stream(sentences)
    lines = {s.idx: _spoken(s.text) for s in sentences}
    return [
        _sentence_around(place, said, lines)
        for place in _places_of(name, said)
        if among is None or all(said[n].idx in among for n in place)
    ]


def _spoken(text: str) -> str:
    return text.replace("+", " plus ")


def word_stream(sentences: Sequence[Sentence]) -> list[Token]:
    """All the words as one row. A line that ends without a mark runs on into the next."""
    out: list[Token] = []
    ended = False
    for s in sorted(sentences, key=lambda s: s.idx):
        words = tokens(_spoken(s.text), s.idx)
        if words:
            words[0] = replace(words[0], stop=ended)
            ended = s.text.rstrip().endswith((".", ",", ";", ":", "?", "!"))
        out += words
    return out


def _sentence_around(place: range, said: list[Token], lines: dict[int, str]) -> list[Token]:
    """The words from the full stop before a place to the one after it, over line ends too."""

    def ends(n: int) -> bool:  # whether a sentence ends between word n - 1 and word n
        before, here = said[n - 1], said[n]
        gap = lines[before.idx][before.end :]
        if before.idx == here.idx:
            gap = gap[: here.start - before.end]
        return re.search(r"[.?!]", gap) is not None

    start, end = place.start, place.stop
    while start and not ends(start):
        start -= 1
    while end < len(said) and not ends(end):
        end += 1
    return said[start:end]


def _clock_time(said: list[Token], at: int) -> bool:
    """Whether a time of day stands at `at`. A bare number there may be the strength."""
    if at >= len(said) or not said[at].number:
        return False
    if "/" in said[at].canon or Decimal(said[at].canon) > 12:  # "at 200/6" is a strength
        return False
    return any([t.canon for t in said[at + 1 : at + 1 + len(end)]] == end for end in _CLOCK)


def _goes_on(place: range, said: list[Token], lines: dict[int, str]) -> bool:
    """Whether the name, or its strength, is followed with no mark by a word that may be more of
    the name."""
    at = place.stop
    if at < len(said) and said[at].number:
        at += 1
        if at < len(said) and said[at].canon in _UNITS:  # after a number, a unit is a unit
            at += 1
    if at >= len(said) or said[at].stop:
        return False
    token = said[at]
    word = token.canon
    line = lines[token.idx]
    if (
        line[token.start].isupper()
        and line[: token.start].strip()  # a line starts with a capital whatever the word
        and not (word in _PLAIN_CAPITALS or word in _UNITS or word in _FORMS)
    ):
        return True
    after = said[at + 1] if at + 1 < len(said) and not said[at + 1].stop else None
    then = after.canon if after else ""
    if word == "a":
        return then not in _AFTER_A
    if word == "at":
        return then not in _AFTER_AT and not _clock_time(said, at + 1)
    if word in ("by", "per") and after and after.number:  # "40 by 5 by 12.5" is one strength
        return True
    if len(word) == 1 and word.isalpha():
        return word != "i"
    return not (said[at].number or word in _UNITS or word in _FORMS or word in _ORDINARY)


def _just_talk(place: range, said: list[Token]) -> bool:
    """Whether a place near a name is everyday words ("an" is near "Pan"). A letter said straight
    after them may be the end of a name."""
    after = said[place.stop] if place.stop < len(said) else None
    letter = (
        after is not None
        and not after.stop
        and len(after.canon) == 1
        and after.canon.isalpha()
        and after.canon not in "ai"
    )
    return not letter and all(said[n].canon in _EVERYDAY for n in place)


def name_places(
    name: str,
    said: list[Token],
    least: float,
    short: float | None = None,
    *,
    leading: bool = True,
) -> list[range]:
    """The stretches of words that are at least `least` like the name, or `short` for a name of
    up to six letters."""
    out: list[range] = []
    used: set[int] = set()
    longest = len(name_words(name)) + 1
    for key in (name_key(name), *(_leading(name) if leading and least < 1 else ())):
        near = short if short and len(key) <= 6 else least
        for bar in dict.fromkeys((1.0, near)):  # the name itself before what is like it
            for size in range(1, longest + 1):
                for at in range(len(said) - size + 1):
                    here = range(at, at + size)
                    # a longer stretch around a match adds only its neighbours
                    if used.intersection(here):
                        continue
                    if _as_alike_as(key, "".join(said[n].canon for n in here), bar):
                        used.update(here)
                        out.append(here)
    return out


def sentences_naming(
    name: str, said: list[Token], least: float, short: float | None = None
) -> set[int]:
    """The sentences that hold a stretch at least `least` like the name (see `name_places`)."""
    return {said[n].idx for here in name_places(name, said, least, short) for n in here}


def _split(
    heard: Sequence[SpokenMedicine], paper: Sequence[Medicine]
) -> list[tuple[SpokenMedicine, Medicine]] | None:
    """One pair for each strength, when the strengths heard for a name are exactly the strengths
    of the paper's rows of that name."""
    if len(heard) != 1 or len(heard[0].doses) != len(paper):
        return None
    left = list(paper)
    pairs = []
    for dose in heard[0].doses:
        said = read_strength(dose.words, joined=True)
        row = next((p for p in left if same_strength(said, read_strength(p.dose or ""))), None)
        if row is None:
            return None
        left.remove(row)
        pairs.append((replace(heard[0], doses=(dose,)), row))
    return pairs


def _printed_strengths(dose: str) -> list[_Strength]:
    """The one strength printed, as it can be read: with all that stands there, and without the
    form or timing behind its unit. "5 mg 1-0-1" is 5 mg, and "80 mg-5" is 80/5 or 80 mg. Only for
    a question: elsewhere a strength that holds more is not taken as read."""
    units = [t.end for t in tokens(dose) if t.canon in _UNITS]
    ways = [dose]
    if len(units) == 1 and not dose[units[0] :].lstrip().startswith(("/", "+", "&")):
        ways.append(dose[: units[0]])  # "40 mg/12.5" has a second part
    return [read for way in ways if (read := read_strength(way)) is not None]


def _on_one_side(row: Compared) -> tuple[str, list[_Strength]] | None:
    """Of a medicine that was only heard, or is only printed, the name and one strength as they
    stand there, and the ways to read that strength."""
    if row.heard is not None and row.paper is None and len(row.heard.doses) == 1:
        name, dose = row.heard.name, row.heard.doses[0].words
        said = read_strength(dose, joined=True)
        ways = [] if said is None else [said]
    elif row.heard is None and row.paper is not None and name_key(row.paper.name or ""):
        name, dose = row.paper.name or "", row.paper.dose or ""
        ways = _printed_strengths(dose)
    else:
        return None
    return (f"{name} {dose}", ways) if ways else None


def may_be_one(a: Compared, b: Compared) -> bool:
    """Whether one was only heard and the other is only printed, in the same strength: "amlodipine
    5 mg" and "Amlong 5 mg". Nothing here says that they are one medicine."""
    one, other = _on_one_side(a), _on_one_side(b)
    if one is None or other is None or (a.heard is None) == (b.heard is None):
        return False
    return any(same_strength(x, y) for x in one[1] for y in other[1])


def _with_other_names(rows: Sequence[Compared]) -> list[Compared]:
    """Both rows of such a pair are asked, whatever else they are asked for. Otherwise the note
    could hold one medicine twice, and somebody could take both."""
    out = []
    for row in rows:
        others = [_on_one_side(other) for other in rows if may_be_one(row, other)]
        if names := tuple(dict.fromkeys(other[0] for other in others if other)):
            why: tuple[Why, ...] = (*row.why, "other_name")
            row = replace(row, ask=True, why=why, other_names=names)
        out.append(row)
    return out


def compare(
    heard: Sequence[SpokenMedicine],
    paper: Sequence[Medicine] | None,
    *,
    sentences: Sequence[Sentence],
    unplaced: Sequence[Pick],
    same_day: bool,
    complete: bool,
) -> list[Compared]:
    """The rows as heard, then the paper's own that were not heard, in its order. Every printed
    medicine and every heard strength is in exactly one row. `sentences` are all of them, the
    marked ones too. `complete` is False when "medicines" or "names" is in `Draft.failed`."""
    said = word_stream(sentences)
    texts = {s.idx: _spoken(s.text) for s in sentences}
    printed = list(paper or ())
    keys = [name_key(m.name) for m in heard]
    # a long visit is searched once for each way a name is looked for
    places = functools.cache(
        lambda name, least, short=None, leading=True: name_places(
            name, said, least, short, leading=leading
        )
    )

    def naming(name: str, least: float, short: float | None = None) -> set[int]:
        """The sentences that hold such a stretch."""
        return {said[n].idx for here in places(name, least, short) for n in here}

    line_words: dict[int, list[str]] = {}
    for token in said:
        line_words.setdefault(token.idx, []).append(token.canon)
    own_places = {name_key(m.name): places(m.name, 1.0) for m in heard}
    exact = {key: {said[n].idx for here in ps for n in here} for key, ps in own_places.items()}

    def open_lines(medicine: SpokenMedicine) -> set[int]:
        """Unplaced lines that name it, or follow one of its own before another is named."""
        key = name_key(medicine.name)
        named = naming(medicine.name, NEAR)
        own = named | set(medicine.sentences)
        others = {i for k, ids in exact.items() if k != key for i in ids}
        return {
            u
            for u in (i for pick in unplaced for i in pick.sentences)
            if any(s <= u and not any(s < o < u for o in others) for s in own)
        }

    def cut_short(medicine: SpokenMedicine) -> set[int]:
        """Lines where the name goes on: the model may have left the end of it off."""
        key = name_key(medicine.name)
        others = [here for k, ps in own_places.items() if k != key for here in ps]
        return {
            said[here.stop - 1].idx
            for here in places(medicine.name, NEAR, leading=False)
            if not any(o.start <= here.start and here.stop <= o.stop for o in others)
            and not _just_talk(here, said)
            and _goes_on(here, said, texts)
        }

    def words_of(idx: int) -> str:
        return " ".join(line_words.get(idx, ()))

    def speaks_of_change(some: Sequence[Token]) -> bool:
        return speaks_of_a_stop(some) or bool(CHANGED.search(" ".join(t.canon for t in some)))

    def other_lines(medicine: SpokenMedicine) -> set[int]:
        """Lines with a number straight after the name that is none of its strengths; lines that
        name it, are not its own, and hold a stop or a word of change; and any sentence that
        holds one beside a name near this one and spelled otherwise."""
        words = [tokens(d.words) for d in medicine.doses]
        mine = [_figure(w, at) for w in words for at, t in enumerate(w) if t.number]
        numbered = {
            said[here.stop].idx
            for here in places(medicine.name, NEAR)
            if here.stop < len(said)
            and said[here.stop].number
            and not any(same_strength(_figure(said, here.stop), one) for one in mine)
        }
        key = name_key(medicine.name)
        otherwise = {
            said[here.start].idx
            for here in places(medicine.name, NEAR)
            if "".join(said[n].canon for n in here) != key
            and speaks_of_change(_sentence_around(here, said, texts))
        }
        return (
            numbered
            | otherwise
            | {
                idx
                for idx in naming(medicine.name, NEAR) - set(medicine.sentences)
                if speaks_of_change([t for t in said if t.idx == idx])
            }
        )

    def changed(medicine: SpokenMedicine) -> set[int]:
        """With two strengths, one may be the old one: the lines that hold a word of change, from
        the medicine's first line to the one after its last."""
        if len(medicine.doses) < 2:
            return set()
        span = range(min(medicine.sentences), max(medicine.sentences) + 2)
        return {idx for idx in span if CHANGED.search(words_of(idx))}

    def row(
        medicine: SpokenMedicine,
        on_paper: Medicine | None,
        why: list[Why],
        shown: SpokenMedicine | None = None,
    ) -> Compared:
        """`medicine` is all that was heard under this name; `shown`, the part in this row."""
        shown = shown or medicine
        if not complete:
            why.append("not_all_read")
        lines = open_lines(medicine)
        words = changed(medicine)
        if words and "doses" not in why:
            why.append("doses")
        if any(d.doubt for d in medicine.doses):
            why.append("doubt")
        if medicine.change not in ("new", "continued"):
            why.append("change")
        if lines:
            why.append("unplaced")
        lines |= words  # played with the row, and no line left unplaced
        if longer := cut_short(medicine):
            why += [] if "name" in why else ["name"]
            lines |= longer
        if others := other_lines(medicine):
            why.append("other_line")
            lines |= others
        if on_paper and not same_day:
            why.append("another_day")
        state: State = "close" if why else "same"
        if on_paper is None:
            state = "no_paper" if paper is None else "only_heard"
        lines |= set(shown.sentences)
        raised = frozenset(longer | others)
        return Compared(
            state, shown, on_paper, bool(why), tuple(sorted(lines)), tuple(why), raised=raised
        )

    named = [name_key(p.name or "") for p in printed]
    # names whose strengths agree on both sides first: their rows are spoken for
    split = {}
    for key in keys:
        group = [p for p, other in zip(printed, named, strict=True) if other == key]
        same = [m for m, other in zip(heard, keys, strict=True) if other == key]
        if group and (pairs := _split(same, group)):
            split[key] = pairs
    taken = {n for n, key in enumerate(named) if key in split}

    def strength_at(medicine: SpokenMedicine, n: int) -> float:
        """Where one name is printed several times: which of the strengths heard this row has,
        counted as they were said. None of them comes last."""
        if named.count(named[n]) > 1:
            on_paper = read_strength(printed[n].dose or "")
            for at, dose in enumerate(medicine.doses):
                if same_strength(read_strength(dose.words, joined=True), on_paper):
                    return at
        return math.inf

    # then which of the others goes with which row: the same name first, then the closest, and of
    # one name the row of the same strength, whatever the order on the paper
    partner: dict[int, int] = {}  # heard -> printed
    closest = sorted(
        (named[n] != keys[h], -_likeness(m.name, p.name), strength_at(m, n), h, n)
        for h, m in enumerate(heard)
        for n, p in enumerate(printed)
        if p.name and named[n] and keys[h] not in split
    )
    for _, unlikeness, _, h, n in closest:
        if -unlikeness >= NEAR and h not in partner and n not in taken:
            partner[h] = n
            taken.add(n)

    out: list[Compared] = []
    for h, medicine in enumerate(heard):
        if keys[h] in split:
            out += [row(medicine, on_paper, [], one) for one, on_paper in split[keys[h]]]
            continue
        at = partner.get(h)
        on_paper = None if at is None else printed[at]
        same_name = at is not None and named[at] == keys[h]
        why: list[Why] = []
        if on_paper is None:
            why.append("no_paper" if paper is None else "not_on_paper")
        elif not same_name:
            why.append("name")
        if not medicine.doses:
            why.append("no_dose")
        elif len(medicine.doses) > 1 or keys.count(keys[h]) > 1:
            why.append("doses")
        # under the same name the strengths were already found not to agree
        if on_paper and medicine.doses and (same_name or not _split([medicine], [on_paper])):
            why.append("strength")
        out.append(row(medicine, on_paper, why))

    for n, on_paper in enumerate(printed):
        if n in taken:
            continue
        state: State = "only_paper"
        why = []
        lines: set[int] = set()
        raised: frozenset[int] = frozenset()
        if not name_key(on_paper.name or ""):
            why.append("no_name")
        else:
            lines = naming(on_paper.name or "", NEAR, SHORT_NEAR)
            # a line the draft already took for a medicine is no everyday talk
            lines |= naming(on_paper.name or "", NEAR) & {
                i for pick in unplaced for i in pick.sentences
            }
            if named[n] in keys:  # another strength of a name that was heard
                state = "close"
                why.append("strength")
                lines |= {i for m in heard if name_key(m.name) == named[n] for i in m.sentences}
            elif lines:
                state = "close"
                why.append("not_listed")
                raised = frozenset(lines)
        if not same_day:
            why.append("another_day")
        if not complete:
            why.append("not_all_read")
        out.append(
            Compared(
                state, None, on_paper, bool(why), tuple(sorted(lines)), tuple(why), raised=raised
            )
        )
    return _with_other_names(out)
