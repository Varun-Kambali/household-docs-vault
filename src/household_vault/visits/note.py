"""The lines of a visit that a person checks before there is a note: what each one shows, what may
be answered, and which must be (ADR 0045). Nothing here reads the database, and nothing is marked
as the likely answer.

A line's key is a hash of what it shows, so an answer belongs to exactly that: a row that comes to
show something else has a new key and is open again. Only the key of the last question is a hash of
all sentences of the recording instead. Its answer holds the lines that stood beside it, and is open
again when another one does.

Nothing a person answered may be out of sight, whatever happens to the papers. An answer is the
`answer` of the line with its own key, unless a later one was given about the same medicine on a
row that is not there any more. Otherwise it is shown, never applied, as the `before` of the one
open row that shows the same medicine and strength, and where there is not exactly one such row, on
a line of its own. Lines that are there never reopen each other, so a visit can be finished. An
answer holds those it ended, and taking it back puts them back.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections import Counter
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import asdict, dataclass, replace
from datetime import date
from decimal import Decimal
from fractions import Fraction
from functools import lru_cache
from itertools import pairwise
from typing import Any, Literal

from household_vault.db import StoredLine
from household_vault.schemas.medical import Medicine
from household_vault.schemas.parse import mask_card_numbers
from household_vault.visits.draft import VERSION, Dose, Draft, Pick, SpokenMedicine
from household_vault.visits.evidence import LOOSE_STRENGTH, UNIT, Speech
from household_vault.visits.hear import Sentence

# The same reading of a name and a strength as the comparison, so the two cannot disagree.
from household_vault.visits.medicines import (
    NEAR,
    SHORT_NEAR,
    Compared,
    Why,
    compare,
    may_be_one,
    most_alike_whole,
    name_key,
    name_places,
    name_words,
    offer,
    read_strength,
    same_strength,
    sentences_naming,
    sentences_round,
    stands_alone,
    stands_in,
    word_stream,
)
from household_vault.visits.place import Place, places
from household_vault.visits.strengths import (
    CHANGED,
    Change,
    is_loose,
    lines_of_one_of_several,
    lines_that_may_end,
    may_be_of_several,
    points_at_a_medicine,
    says_replaced,
    speaks_of_a_stop,
)
from household_vault.visits.when import day_said
from household_vault.visits.words import Token, tokens

Part = Literal[
    "medicine",
    "added",
    "missing",
    "unplaced",
    "doubted",
    "test",
    "next_visit",
    "reason",
    "finding",
    "last",  # whether a medicine was stopped or changed that is not listed
]
ChoiceId = Literal[
    "paper",
    "heard",
    "stopped",
    "mentioned",
    "typed",
    "not_medicine",
    "ask",
    "keep",
    "drop",
    "nothing",
    "not_heard",  # never offered: a settled medicine that is only on the paper
]

# a next visit that is in the note: on the day that was heard, or on another one
_KEPT_VISIT: frozenset[ChoiceId] = frozenset({"keep", "typed"})

_AFTER_END = 0.5  # seconds played past a line's end, which falls a little early
_GAP, _GAP_AFTER_QUESTION = 2.0, 1.0
_SHORT_KEY = 4  # letters. So short a name is like short words: "Pan" and "pain"
# they say that a line not heard well is about a medicine, whatever became of its name
_FORMS_SAID = {
    *("tablet", "tablets", "tab", "tabs", "pill", "pills", "capsule", "capsules"),
    *("syrup", "syrups", "injection", "injections", "insulin", "drops"),
    *LOOSE_STRENGTH,
}
_DROPPED_INTO = {"eye", "eyes", "ear", "ears", "nose"}
_JOINED = re.compile(r"\b[^\W\d_]-?$")  # before a number that is part of a name: "B12", "D-3"
_POSSESSIVE = re.compile(r"(?<=\w)['\u2019]s\b", re.IGNORECASE)  # "Telma's over"
_PICKS: tuple[tuple[str, Part], ...] = (
    ("tests", "test"),
    ("next_visit", "next_visit"),
    ("reason", "reason"),
    ("findings", "finding"),
)


class NotAChoice(Exception):
    """This line cannot be answered like that. The message holds no word of the visit."""


@dataclass(frozen=True)
class Clip:
    number: int
    start: float
    end: float
    words: str
    heard: bool
    # False for a line of a medicine row that says nothing about the medicine itself. Not part of
    # the key, and not in the lines of a visit that was confirmed before it was there.
    main: bool = True


@dataclass(frozen=True)
class Choice:
    choice: ChoiceId
    name: str | None = None  # for "paper" and "heard": what the answer puts in the note
    dose: str | None = None


@dataclass(frozen=True)
class Answer:
    choice: ChoiceId
    text: str | None = None  # a name, a test, or a day as 2026-12-18
    dose: str | None = None


@dataclass(frozen=True)
class About:
    """The medicine an answer is about. The strength is part of which medicine it is."""

    name: str
    strengths: tuple[str, ...]

    @property
    def one_strength(self) -> str | None:
        return self.strengths[0] if len(self.strengths) == 1 else None


@dataclass(frozen=True)
class Before:
    """An answer given earlier, to a line that showed something else."""

    choice: ChoiceId
    text: str | None
    dose: str | None  # the answer's own, or the one strength an answer without words was about
    name: str | None  # of the medicine the answer was about


@dataclass(frozen=True)
class Line:
    key: str
    part: Part
    clips: tuple[Clip, ...]
    choices: tuple[Choice, ...]
    needs: bool  # it must be answered before the visit is confirmed
    words: str | None = None  # of the lines that are no medicine row
    compared: Compared | None = None
    day: date | None = None  # the next visit the words give
    beside: str | None = None  # the key of the row this one belongs to
    answer: Answer | None = None
    place: Place | None = None  # of the printed medicine; not part of the key
    about: About | None = None  # of a medicine row, and of a line kept for an answer to one
    before: Before | None = None
    from_key: str | None = None  # of the stored answer, or its mark, that answering here ends
    kept_for: str | None = None  # of a line that is there only to keep an answer

    @property
    def kept_about(self) -> str | None:
        """The medicine such a line is about, with its strengths: "Telma 40 mg / 80 mg". Its
        sentence may name another one too, or the same one in another strength."""
        if self.kept_for is None or self.about is None:
            return None
        return f"{self.about.name} {' / '.join(self.about.strengths)}".strip()


@dataclass(frozen=True)
class Said:
    """A medicine as it was heard."""

    name: str
    doses: tuple[str, ...]
    timing: str | None
    duration: str | None
    change: Change


@dataclass(frozen=True)
class Printed:
    """A medicine as the prescription prints it."""

    name: str | None
    dose: str | None
    timing: str | None
    duration: str | None


@dataclass(frozen=True)
class Settled:
    """One line of a confirmed visit, as it stood when the visit was confirmed. The note is
    written from these and from nothing that is worked out later."""

    part: Part
    choice: ChoiceId
    name: str | None  # a medicine's, or the test that was typed
    dose: str | None  # the strength the answer puts in the note
    about: str | None  # the medicine and strengths of a line that only kept an answer
    words: str | None  # of the lines that are no medicine row
    day: date | None  # of a next visit
    timing: str | None  # of the record the choice names
    duration: str | None
    heard: Said | None  # both records whole, as they were shown
    paper: Printed | None
    why: tuple[Why, ...]  # why the medicine row was asked; empty for other lines
    by_person: bool  # False when the answer followed by itself
    order: int | None  # a later answer has a higher one; None when no person gave it
    clips: tuple[Clip, ...]


@dataclass(frozen=True)
class Gap:
    kind: Literal["nobody", "nothing_written"]
    start: float
    end: float


def read_draft(data: Mapping[str, Any]) -> Draft:
    """The stored form of a draft (see `visits.draft.to_data`)."""
    if data["version"] != VERSION:
        raise ValueError("a draft of another version")
    medicines = [
        SpokenMedicine(
            **{
                **m,
                "doses": tuple(Dose(**d) for d in m["doses"]),
                "sentences": tuple(m["sentences"]),
            }
        )
        for m in data["medicines"]
    ]
    picks, unplaced = (
        [Pick(p["field"], tuple(p["sentences"]), p["words"]) for p in data[name]]
        for name in ("picks", "unplaced")
    )
    return Draft(picks, medicines, unplaced, tuple(data["failed"]))


@lru_cache(maxsize=8)
def _compared(
    heard: tuple[SpokenMedicine, ...],
    paper: tuple[tuple[str | None, ...], ...] | None,
    sentences: tuple[Sentence, ...],
    unplaced: tuple[Pick, ...],
    same_day: bool,
    complete: bool,
) -> tuple[Compared, ...]:
    """Kept in memory: two hours of talk take several seconds."""
    rows = None
    if paper is not None:
        rows = [Medicine(name=n, dose=d, timing=t, duration=u) for n, d, t, u in paper]
    return tuple(
        compare(
            heard,
            rows,
            sentences=sentences,
            unplaced=unplaced,
            same_day=same_day,
            complete=complete,
        )
    )


def _clips(sentences: Mapping[int, Sentence], numbers: Sequence[int]) -> tuple[Clip, ...]:
    found = (sentences[i] for i in sorted(set(numbers)) if i in sentences)
    return tuple(Clip(s.idx, s.start, s.end + _AFTER_END, s.text, s.heard) for s in found)


def _key_of(part: Part, shown: Any, clips: tuple[Clip, ...]) -> str:
    content = [part, shown, [(c.number, c.words, c.heard) for c in clips]]
    return hashlib.sha256(json.dumps(content, sort_keys=True).encode()).hexdigest()[:32]


# -- medicines -------------------------------------------------------------------------------------


def _same_fact(name: str, dose: str, paper: Medicine) -> bool:
    return name_key(name) == name_key(paper.name or "") and same_strength(
        read_strength(dose, joined=True), read_strength(paper.dose or "")
    )


def _is_fact(answer: Answer, paper: Medicine) -> bool:
    """The answer puts in the note what this row of the paper prints."""
    if answer.choice not in ("paper", "heard", "typed"):
        return False
    if answer.text is None or answer.dose is None:
        return False
    return _same_fact(answer.text, answer.dose, paper)


def _has_no_question(row: Compared) -> bool:
    """A medicine that is only on the paper has none, unless it may be one that was heard."""
    return row.state == "only_paper" and not row.other_names


def _medicine_choices(row: Compared) -> tuple[Choice, ...]:
    heard, paper = row.heard, row.paper
    if _has_no_question(row):
        return ()
    printed = [] if paper is None else [Choice("paper", paper.name, paper.dose)]
    as_heard: list[Choice] = []
    if heard is not None:
        doses: list[str | None] = [d.words for d in heard.doses]
        for dose in doses or [None]:
            if paper is None or (dose is not None and not _same_fact(heard.name, dose, paper)):
                as_heard.append(Choice("heard", heard.name, dose))
    said = [Choice("stopped"), Choice("mentioned")]
    if heard is not None and heard.change in ("stopped", "mentioned"):
        if heard.change == "mentioned":
            said.reverse()
        out = [*said, *printed, *as_heard, Choice("typed")]
    else:
        out = [*printed, *as_heard, *said, Choice("typed")]
    if paper is None:
        out.append(Choice("not_medicine"))
    return (*out, Choice("ask"))


def _names(row: Compared) -> set[str]:
    heard = "" if row.heard is None else name_key(row.heard.name)
    paper = "" if row.paper is None else name_key(row.paper.name or "")
    return {heard, paper} - {""}


def _replaces(old: Compared, new: Compared) -> bool:
    """A stopped medicine and a new one said in the same line or the next."""
    if old.heard is None or new.heard is None:
        return False
    return (old.heard.change, new.heard.change) == ("stopped", "new") and any(
        abs(a - b) <= 1 for a in old.heard.sentences for b in new.heard.sentences
    )


def _groups(rows: Sequence[Compared]) -> list[list[int]]:
    """The rows that belong together: one name's, a stop with what replaces it, and those that may
    be one medicine under two names."""
    groups: list[list[int]] = []
    for at, row in enumerate(rows):
        joined = [
            g
            for g in groups
            if any(
                _names(rows[n]) & _names(row)
                or _replaces(rows[n], row)
                or _replaces(row, rows[n])
                or (row.other_names and may_be_one(rows[n], row))
                for n in g
            )
        ]
        merged = sorted([at, *(n for g in joined for n in g)])
        groups = [g for g in groups if g not in joined] + [merged]
    return sorted(groups)


def _about(row: Compared) -> About:
    if row.heard is not None:
        return About(row.heard.name, tuple(d.words for d in row.heard.doses))
    assert row.paper is not None
    return About(row.paper.name or "", tuple(filter(None, [row.paper.dose])))


def _same_strength(a: str, b: str) -> bool:
    read = read_strength(a, joined=True)
    return a.casefold() == b.casefold() or (
        read is not None and same_strength(read, read_strength(b, joined=True))
    )


def _same_medicine(a: About, b: About) -> bool:
    """The same name and the same strengths: the row an earlier answer can be shown on."""
    return (
        name_key(a.name) == name_key(b.name)
        and len(a.strengths) == len(b.strengths)
        and all(any(_same_strength(x, y) for y in b.strengths) for x in a.strengths)
    )


def _overlaps(a: About, b: About) -> bool:
    """Answers about these two may be about one thing."""
    if name_key(a.name) != name_key(b.name):
        return False
    if not a.strengths or not b.strengths:
        return True
    return any(_same_strength(x, y) for x in a.strengths for y in b.strengths)


@dataclass(frozen=True)
class _SpokenOf:
    """What decides which of a medicine row's sentences are main."""

    sentences: tuple[int, ...]
    names: tuple[str, ...]  # heard and printed
    doses: tuple[Dose, ...]
    why: tuple[Why, ...]
    raised: frozenset[int]


def _spoken_of(row: Compared) -> _SpokenOf:
    names = [x.name for x in (row.heard, row.paper) if x is not None and x.name]
    doses = row.heard.doses if row.heard else ()
    return _SpokenOf(row.sentences, tuple(filter(name_key, names)), doses, row.why, row.raised)


def _telling(
    sentences: Mapping[int, Sentence],
    row: _SpokenOf,
    held: frozenset[str],
    may_end: frozenset[int],
) -> frozenset[int]:
    """Those of a row's sentences that name its medicine, or hold one of its strengths as heard, a
    stop, a word of change or "instead of that", those that raised a question in the comparison,
    and those of `may_end`, which would be asked about if they were not here. Where a strength is
    doubted, also those with a number that is not among `held`, the strengths heard of all
    medicines: it may be the new one. Where a change is asked for that no sentence says, all of
    them: something in them was taken for it."""
    beside = {n + step for n in row.sentences for step in (-1, 0, 1)}  # a name can run on
    said = word_stream([sentences[n] for n in sorted(beside & sentences.keys())])
    out = {dose.sentence for dose in row.doses} | row.raised | may_end
    for name in row.names:
        out |= sentences_naming(name, said, _least(name))
    own = _numbers_of(dose.words for dose in row.doses)
    changes: set[int] = set()
    for n in sentences.keys() & set(row.sentences):
        speech = Speech([sentences[n]])
        words = " ".join(t.canon for t in speech.stream)
        if speaks_of_a_stop(speech.stream) or CHANGED.search(words):
            changes.add(n)
        if says_replaced(speech):
            out.add(n)
        loose = {t.canon for at, t in enumerate(speech.stream) if is_loose(speech, at, held)}
        if loose & own or ("doubt" in row.why and loose - held):
            out.add(n)
    if "change" in row.why and not changes:
        return frozenset(row.sentences)
    return frozenset((out | changes).intersection(row.sentences))


@lru_cache(maxsize=8)
def _main_lines(
    sentences: tuple[Sentence, ...], rows: tuple[_SpokenOf, ...], may_end: frozenset[int]
) -> tuple[frozenset[int], ...]:
    """Of each medicine row the sentences to show first. The others stay in the row, since a doubt
    that comes from one must be playable. Kept in memory like the comparison."""
    by_number = {s.idx: s for s in sentences}
    held = _numbers_of(dose.words for row in rows for dose in row.doses)
    return tuple(_telling(by_number, row, held, may_end) for row in rows)


def _asks_about_a_change(row: Compared) -> bool:
    return row.ask and not _has_no_question(row) and bool(_ASKS_ABOUT_A_CHANGE & set(row.why))


def _pointing(row: Compared, sentences: Mapping[int, Sentence]) -> frozenset[int]:
    """The lines of a row that can be about a medicine without its name, when it asks about a stop
    or a change. They have their question there and are not beside the last one, so they must be
    seen there: "you have had enough of it" is a stop that no list knows."""
    if not _asks_about_a_change(row):
        return frozenset()
    here = sentences.keys() & set(row.sentences)
    return frozenset(n for n in here if points_at_a_medicine(sentences[n]))


def _medicine_lines(
    rows: Sequence[Compared], sentences: Mapping[int, Sentence], may_end: frozenset[int]
) -> list[Line]:
    main = _main_lines(tuple(sentences.values()), tuple(map(_spoken_of, rows)), may_end)
    out: list[Line] = []
    for group in _groups(rows):
        first: str | None = None
        for at in group:
            row = rows[at]
            heard, paper = row.heard, row.paper
            shown: list[Any] = [
                row.state,
                row.why,
                row.other_names,
                None
                if heard is None
                else [
                    heard.name,
                    [d.words for d in heard.doses],
                    heard.timing,
                    heard.duration,
                    heard.change,
                ],
                None if paper is None else [paper.name, paper.dose, paper.timing, paper.duration],
            ]
            first_shown = main[at] | _pointing(row, sentences)
            clips = _clips(sentences, row.sentences)
            clips = tuple(
                replace(c, main=len(clips) == 1 or c.number in first_shown) for c in clips
            )
            line = Line(
                _key_of("medicine", shown, clips),
                "medicine",
                clips,
                _medicine_choices(row),
                needs=row.ask and not _has_no_question(row),
                compared=row,
                beside=first,
                about=_about(row),
            )
            first = first or line.key
            out.append(line)
    return out


# -- lines that are no medicine row ----------------------------------------------------------------

# "stopped" takes the medicine's name on a line that shows none
_UNSETTLED = (Choice("nothing"), Choice("stopped"), Choice("typed"), Choice("ask"))
_MISSING = (Choice("nothing"), Choice("ask"))  # "I listened, nothing is missing"
_UNREAD = {"medicines", "names"}  # the questions that find the medicines
_ADDED = (Choice("typed"), Choice("stopped"))  # a medicine a person adds, on no line
_PICKED = (Choice("keep"), Choice("typed"), Choice("drop"))
# "no other medicine was stopped or changed". One that was is answered on the medicine's own row, or
# added, so there is no other answer here
_LAST = (Choice("nothing"),)
# The reasons for which a row asks whether something ends or changes. A row that asks for any other
# speaks for its own medicine only: "We leave it for now. Telma forty at night."
_ASKS_ABOUT_A_CHANGE: frozenset[Why] = frozenset({"change", "doubt", "other_line"})


def _least(name: str) -> float:
    """How alike a name must be to count: a short one must stand there as it is."""
    return 1.0 if len(name_key(name)) <= _SHORT_KEY else NEAR


def _with_mixes(text: str) -> str:
    """The halves of a mixed insulin as they are printed: "thirty seventy" is "30/70"."""
    out, done = "", 0
    for one, two in pairwise(tokens(text)):
        if one.start < done or two.stop or not (one.number and two.number):
            continue
        if _is_mix(mix := f"{one.canon}/{two.canon}"):
            out, done = f"{out}{text[done : one.start]}{mix}", two.end
    return out + text[done:]


def _is_mix(number: str) -> bool:
    """Whether this is the two halves of a mixed insulin, which make 100."""
    halves = number.split("/")
    return len(halves) == 2 and sum(map(Decimal, halves)) == 100


def _bare(text: str) -> str:
    """The text as names are compared in it. A strength is no part of a name, nor is "'s":
    "Foracort 200" is Foracort. The number of "B12" is, and so is a mix: "Mixtard 30/70"."""
    text = _with_mixes(_POSSESSIVE.sub(" ", text))
    words = tokens(text)
    for at in range(len(words) - 1, 0, -1):
        number, after = words[at], words[at + 1 : at + 3]
        if not number.number or _is_mix(number.canon) or _JOINED.search(text[: number.start]):
            continue
        end = number.end
        if after and after[0].canon == "k" and after[0].start == end:  # "60k"
            end = after.pop(0).end
        if after and after[0].canon in UNIT:
            end = after[0].end
        text = f"{text[: number.start]} {text[end:]}"
    return text


def _words_of(sentence: Sentence) -> list[Token]:
    """Its words as names are looked for in them."""
    return word_stream([replace(sentence, text=_bare(sentence.text))])


def _row_names(rows: Sequence[Compared], number: int | None = None) -> list[str]:
    """The names, heard and printed, of the rows, or of those that hold this sentence."""
    names = [
        _bare(one.name)
        for row in rows
        if number is None or number in row.sentences
        for one in (row.heard, row.paper)
        if one is not None and one.name
    ]
    return [name for name in names if name_key(name)]


def _numbers_of(strengths: Iterable[str]) -> frozenset[str]:
    return frozenset(t.canon for words in strengths for t in tokens(words) if t.number)


def _held(rows: Sequence[Compared]) -> frozenset[str]:
    """The numbers of every strength of the visit's medicines, heard and printed."""
    heard = [dose.words for row in rows if row.heard for dose in row.heard.doses]
    return _numbers_of(heard + [row.paper.dose or "" for row in rows if row.paper])


def _is_another(name: str, sentence: Sentence, rows: Sequence[str], here: Sequence[str]) -> bool:
    """Whether this line speaks of a medicine that has no row, whose name it holds as it is or
    nearly. `rows` are the names that have a row, `here` those of them whose row holds the line.

    A name that stands there as it is counts, unless it is only a part of a longer one with a row:
    "Telma" in "Telma H". One that only comes near may be a row's own name heard wrong."""
    said = _words_of(sentence)
    if places := [set(place) for place in name_places(name, said, 1.0)]:
        longer = [set(place) for row in rows for place in name_places(row, said, 1.0)]
        return any(not any(place < other for other in longer) for place in places)
    mine = name_words(name)
    goes_on = any(mine[: len(row)] == row[: len(mine)] for row in map(name_words, rows))
    return not (goes_on or offer(name, here))


def _says_a_form(sentence: Sentence) -> bool:
    speech = Speech([sentence])
    return not _FORMS_SAID.isdisjoint(map(speech.canon, range(len(speech.stream))))


def _holds_medicine(sentence: Sentence, names: Sequence[str], held: frozenset[str]) -> bool:
    """A dose, a stop, a word for a form of medicine, or a name close to one of `names`."""
    if speaks_of_a_stop(word_stream([sentence])):
        return True
    if _says_a_form(sentence):
        return True
    speech = Speech([sentence])
    words = [speech.canon(at) for at in range(len(speech.stream))]
    # "one drop" and "a drop in the eye", but not "a drop in the pressure"
    drops = [at for at, word in enumerate(words) if word == "drop"]
    if any(at and speech.token(at - 1).number for at in drops):
        return True
    if drops and not _DROPPED_INTO.isdisjoint(words):
        return True
    if any(is_loose(speech, at, held) for at in range(len(speech.stream))):
        return True
    said = _words_of(sentence)
    return any(name_key(name) and sentences_naming(name, said, _least(name)) for name in names)


def _named_in(sentence: Sentence, names: Sequence[str]) -> tuple[str, ...]:
    """Those of them it names, as closely as the comparison asks of a printed name."""
    said = _words_of(sentence)
    return tuple(
        name
        for name in names
        if name_key(name)
        and sentences_naming(name, said, _least(name), None if _least(name) == 1.0 else SHORT_NEAR)
    )


def own_names(medicines: Iterable[Medicine]) -> list[str]:
    """The names of a person's medicines, as `lines` takes them. A short one comes with each
    number of its strength, which is kept apart from the name: it is looked for with that too."""
    out: list[str] = []
    for m in medicines:
        if m.name:
            short = _least(m.name) == 1.0
            numbers = [t.canon for t in tokens(m.dose or "") if t.number] if short else []
            out += [f"{m.name} {number}" for number in numbers] or [m.name]
    return out


def _short_with_strength(own: Sequence[str], rows: Collection[str]) -> tuple[tuple[str, str], ...]:
    """The names that must stand in a line exactly, and have no row, each with a strength it was
    printed with. `rows` are the keys of the names that have one."""
    out: dict[tuple[str, str], None] = {}
    for name in own:
        bare = _bare(name).strip()
        if _least(bare) == 1.0 and name_key(bare) and name_key(bare) not in rows:
            out |= {(bare, t.canon): None for t in tokens(name) if t.number}
    return tuple(out)


def _nearly(sentence: Sentence, short: Sequence[tuple[str, str]], rows: Sequence[str]) -> bool:
    """Whether it holds such a name nearly, with its strength: "Dollo 650". Not where the name
    stands as it is, or one that has a row: the line is judged by those."""
    said = word_stream([sentence])
    for name, strength in short:
        near = name_places(f"{name} {strength}", said, NEAR, SHORT_NEAR, leading=False)
        if near:
            exact = [place for x in (name, *rows) for place in name_places(x, said, 1.0)]
            if any(all(set(here).isdisjoint(place) for place in exact) for here in near):
                return True
    return False


@lru_cache(maxsize=8)
def _searched(
    sentences: tuple[Sentence, ...],
    names: tuple[str, ...],
    rowless: tuple[str, ...],
    short: tuple[tuple[str, str], ...],
    rows: tuple[str, ...],
    held: frozenset[str],
) -> tuple[frozenset[int], tuple[tuple[int, tuple[str, ...]], ...], frozenset[int]]:
    """The doubted lines that must be asked, of the clear lines the names they hold of medicines
    with no row, and the clear lines that hold a short one nearly. Kept in memory like the
    comparison: with a long visit and many names it takes over a second."""
    clear = [s for s in sentences if s.heard]
    known = (*names, *rows)
    doubted = frozenset(s.idx for s in sentences if not s.heard and _holds_medicine(s, known, held))
    named = tuple((s.idx, found) for s in clear if (found := _named_in(s, rowless)))
    return doubted, named, frozenset(s.idx for s in clear if _nearly(s, short, rows))


@lru_cache(maxsize=8)
def _may_end(sentences: tuple[Sentence, ...], names: tuple[str, ...]) -> frozenset[int]:
    """The clear lines that can end, change or replace a medicine, in words that name none of them
    or that no rule for a medicine's own row knows. Kept in memory like the comparison."""
    return frozenset(lines_that_may_end(Speech([s for s in sentences if s.heard]), names))


@lru_cache(maxsize=8)
def _of_one_of_several(sentences: tuple[Sentence, ...], names: tuple[str, ...]) -> frozenset[int]:
    """The clear lines that can stop one of the medicines heard, which are `names`, and do not say
    which. The draft put them on no medicine's row."""
    return frozenset(lines_of_one_of_several(Speech([s for s in sentences if s.heard]), names))


@lru_cache(maxsize=8)
def _first_form(sentences: tuple[Sentence, ...]) -> int | None:
    """The first clear line that says a form of medicine. Kept in memory like the comparison."""
    return next((s.idx for s in sentences if s.heard and _says_a_form(s)), None)


def forget() -> None:
    """Drop what is kept in memory of what was said."""
    _compared.cache_clear()
    _main_lines.cache_clear()
    _searched.cache_clear()
    _may_end.cache_clear()
    _of_one_of_several.cache_clear()
    _first_form.cache_clear()


def _answered_numbers(entries: Sequence[Mapping[str, Any]], part: Part) -> frozenset[int]:
    """The sentences of the answered lines of one part that are a sentence each."""
    return frozenset(
        entry["at"][0] for entry in entries if entry.get("part") == part and len(entry["at"]) == 1
    )


def _own_key(key: str, entry: Mapping[str, Any]) -> str:
    """The key of the line that keeps the answer stored under `key`. It holds the medicine, so two
    medicines of one sentence have a line each."""
    if entry["own"]:  # answered on that very line
        return key
    content = [key, entry["order"], entry["about"]]
    return hashlib.sha256(json.dumps(["kept", content]).encode()).hexdigest()[:32]


def _kept_lines(stored: Mapping[str, Any], sentences: Mapping[int, Sentence]) -> list[Line]:
    """A line for every stored answer about a medicine, in the order of what was said and never of
    when it was stored. `answered` keeps those that are needed."""
    kept = sorted(
        (
            entry["at"],
            entry["about"]["name"],
            entry["about"]["strengths"],
            _own_key(key, entry),
            key,
        )
        for key, entry in stored.items()
        if isinstance(entry, dict) and "about" in entry
    )
    return [
        replace(
            _unsettled(_clips(sentences, at)),
            key=own_key,
            about=About(name, tuple(strengths)),
            kept_for=key,
        )
        for at, name, strengths, own_key, key in kept
    ]


def _unsettled(clips: tuple[Clip, ...]) -> Line:
    words = " ".join(c.words for c in clips)
    key = _key_of("unplaced", words, clips)
    return Line(key, "unplaced", clips, _UNSETTLED, needs=True, words=words)


def _pick_line(part: Part, pick: Pick, sentences: Mapping[int, Sentence], day: date) -> Line:
    clips = _clips(sentences, pick.sentences)
    when = day_said(pick.words, day) if part == "next_visit" else None
    # the day of the visit is in the key of a next visit: another day, another answer
    shown = [pick.words, str(day), str(when)] if part == "next_visit" else [pick.words]
    notes = part in ("reason", "finding")  # not answered means left out
    return Line(
        _key_of(part, shown, clips),
        part,
        clips,
        (Choice("keep"),) if notes else _PICKED,
        needs=not notes,
        words=pick.words,
        day=when,
    )


def _beside_last(draft: Draft, sentences: Sequence[Sentence], asked: Collection[int]) -> list[int]:
    """The clear lines, from the first medicine on, that can be about one without its name. Not
    those of `asked`, which have their question, unless they can be about more than one.

    `asked` must not come from any answer: if answering a row could bring a line up here, and so
    open the last question, a visit might never be finished."""
    named = (i for medicine in draft.medicines for i in medicine.sentences)
    start = min(named, default=_first_form(tuple(sentences)))
    return [
        s.idx
        for s in sentences
        if start is not None
        and s.idx >= start
        and s.heard
        and points_at_a_medicine(s)
        and (s.idx not in asked or may_be_of_several(s))
    ]


def _last_line(sentences: Sequence[Sentence], beside: tuple[Clip, ...]) -> Line:
    """The question that is asked once, after all others: no list knows every way to end a
    medicine. It is the one line whose key is not made of what it shows, but of the whole hearing,
    so that an answer stands when a line beside it goes. `_was_in_sight` opens it again when one
    comes up. Heard again it has another key: a number can be another sentence then."""
    heard = [(s.idx, s.text, s.heard) for s in sentences]
    return Line(_key_of("last", heard, ()), "last", beside, _LAST, needs=True)


def lines(
    draft: Draft,
    paper: Sequence[Medicine] | None,
    *,
    sentences: Sequence[Sentence],
    same_day: bool,
    day: date,
    own: Sequence[str] = (),
    printed: Sequence[StoredLine] = (),
    stored: Mapping[str, Any] | None = None,
) -> list[Line]:
    """The lines of a visit in the order of the note. `paper` holds the medicines of the
    prescription in use, None when there is none; `own`, those of `own_names`;
    `printed`, the stored lines of that prescription; `stored`, the answers given so far: a line
    that was answered stays, whatever the papers say now."""
    by_number = {s.idx: s for s in sentences}
    rows = _compared(
        tuple(draft.medicines),
        None if paper is None else tuple((m.name, m.dose, m.timing, m.duration) for m in paper),
        tuple(sentences),
        tuple(draft.unplaced),
        same_day,
        not _UNREAD & set(draft.failed),
    )
    bands = places(tuple((m.name, m.dose) for m in paper or ()), tuple(printed))
    where = {(m.name, m.dose): band for m, band in zip(paper or (), bands, strict=True)}
    have = _row_names(rows)
    may_end = _may_end(tuple(sentences), tuple(have))
    out = _medicine_lines(rows, by_number, may_end)
    for at, line in enumerate(out):
        if line.compared is not None and (on_paper := line.compared.paper) is not None:
            out[at] = replace(line, place=where[on_paper.name, on_paper.dose])
    if unread := sorted(_UNREAD & set(draft.failed)):
        out.append(Line(_key_of("missing", unread, ()), "missing", (), _MISSING, needs=True))
    every = [_bare(name) for name in (*(m.name for m in paper or ()), *own) if name]
    names = tuple({name.strip().casefold(): name.strip() for name in reversed(every)}.values())
    keys = set(map(name_key, have))
    rowless = tuple(name for name in names if name_key(name) not in keys)
    short = _short_with_strength(own, keys)
    doubted, named, nearly = _searched(
        tuple(sentences), names, rowless, short, tuple(have), _held(rows)
    )
    out += [_unsettled(_clips(by_number, pick.sentences)) for pick in draft.unplaced]
    # A clear line that names a medicine with no row, and is on no unplaced line, is asked
    # whatever else it says: there are too many ways to say a stop.
    picked = {i for pick in draft.unplaced for i in pick.sentences}
    asked_for = nearly | {
        number
        for number, found in named
        if any(
            _is_another(name, by_number[number], have, _row_names(rows, number)) for name in found
        )
    }
    entries = [entry for entry in (stored or {}).values() if isinstance(entry, dict)]
    clear = _answered_numbers(entries, "unplaced")
    # The net: so is a clear line that can end or change a medicine and is on no row that asks, or
    # asked. Before the first medicine there is nothing to end; where none is named, a word such as
    # "tablet" must say that it is about one.
    known = {i for row in rows for i in row.sentences} | picked | asked_for | doubted
    if known:
        may_end = frozenset(i for i in may_end if i >= min(known))
    else:
        may_end = frozenset(i for i in may_end if _says_a_form(by_number[i]))
    seen_on_rows = {c.number for x in out if x.part == "medicine" and x.needs for c in x.clips}
    # "Stop the old one" too, whatever a row asks with that line: a row speaks for its own medicine
    heard = tuple(dict.fromkeys(row.heard.name for row in rows if row.heard is not None))
    asked_for |= _of_one_of_several(tuple(sentences), heard)
    # the lines that have a question about a stop or a change before anything is answered
    has_question = picked | asked_for | (may_end - seen_on_rows)
    has_question |= {
        c.number
        for x in out
        if x.compared is not None and _asks_about_a_change(x.compared)
        for c in x.clips
    }
    seen_on_rows |= {i for entry in entries if "about" in entry for i in entry["at"]}
    asked_for |= may_end - seen_on_rows
    out += [
        _unsettled(_clips(by_number, [s.idx]))
        for s in sentences
        if s.idx not in picked and (s.idx in clear or s.idx in asked_for)
    ]
    out += _kept_lines(stored or {}, by_number)
    doubted |= _answered_numbers(entries, "doubted")
    for s in sentences:
        if s.heard:
            continue
        clips = _clips(by_number, [s.idx])
        asked = s.idx in doubted
        out.append(
            Line(
                _key_of("doubted", s.text, clips),
                "doubted",
                clips,
                _UNSETTLED if asked else (),
                needs=asked,
                words=s.text,
            )
        )
    for field, part in _PICKS:
        out += [_pick_line(part, p, by_number, day) for p in draft.picks if p.field == field]
    # answered or taken back it stays, like every line that is there because of the papers
    if (
        rows
        or _first_form(tuple(sentences)) is not None
        or any(entry.get("part") == "last" for entry in entries)
    ):
        beside = _clips(by_number, _beside_last(draft, sentences, has_question))
        out.append(_last_line(sentences, beside))
    seen: Counter[str] = Counter()
    for at, line in enumerate(out):  # lines that show the same still have a key each
        seen[line.key] += 1
        if seen[line.key] > 1:
            out[at] = replace(line, key=f"{line.key}-{seen[line.key]}")
    return out


# -- answers ---------------------------------------------------------------------------------------


def answer_for(
    line: Line, choice: str, text: str | None, dose: str | None, visit_day: date
) -> Answer:
    """The answer to keep for this line. `NotAChoice` when the line does not offer it."""
    offered = [c for c in line.choices if c.choice == choice]
    if not offered:
        raise NotAChoice("That is not one of the answers for this line.")
    text = mask_card_numbers((text or "").strip()) or None
    dose = mask_card_numbers((dose or "").strip()) or None
    if dose is not None and line.part not in ("medicine", "unplaced", "doubted", "added"):
        raise NotAChoice("Only a medicine has a strength.")
    if choice == "typed":
        if text is None:
            raise NotAChoice("Type what it should say.")
        if line.part == "next_visit":
            try:
                typed_day = date.fromisoformat(text)
            except ValueError:
                raise NotAChoice("Type the next visit as a date.") from None
            if typed_day < visit_day:
                raise NotAChoice("The next visit cannot be before this one.")
            text = typed_day.isoformat()
        return Answer("typed", text, dose)
    if choice in ("paper", "heard"):
        if dose is not None:
            offered = [c for c in offered if c.dose == dose]
        if len(offered) != 1 or text not in (None, offered[0].name):
            raise NotAChoice("Choose one of the strengths shown.")
        return Answer(offered[0].choice, offered[0].name, offered[0].dose)
    row = line.compared
    if choice == "stopped" and row is None:
        if text is None:
            raise NotAChoice("Type the name of the medicine that was stopped.")
        if dose is None and line.about and name_key(text) == name_key(line.about.name):
            dose = line.about.one_strength
        return Answer("stopped", text, dose)
    if choice == "stopped" and row is not None and dose is None:
        heard, paper = row.heard, row.paper
        two = heard and paper and paper.name and name_key(heard.name) != name_key(paper.name)
        if two and text is None:
            raise NotAChoice("Say which medicine was stopped.")
        return Answer("stopped", text, _one_strength(row, text))  # a name, when heard wrong
    if text is not None or dose is not None:
        raise NotAChoice("That answer takes no words.")
    return Answer(offered[0].choice)


def _one_strength(row: Compared, name: str | None) -> str | None:
    """The strength a medicine row shows, as it is printed. With a name only what was printed or
    heard under that very name counts: another medicine's strength is not its own. None when the
    row shows none, or two that are not the same: nobody knows then which of them was stopped."""
    known: list[str] = []
    if row.paper and row.paper.dose and _is_name(name, row.paper.name):
        known.append(row.paper.dose)
    if row.heard and _is_name(name, row.heard.name):
        known += [d.words for d in row.heard.doses]
    return known[0] if known and all(_same_strength(known[0], x) for x in known) else None


def _is_name(typed: str | None, name: str | None) -> bool:
    return typed is None or name_key(typed) == name_key(name or "")


def _next_order(stored: Mapping[str, Any]) -> int:
    orders = (entry["order"] for entry in stored.values() if isinstance(entry, dict))
    return max(orders, default=0) + 1


def _kept_as(line: Line, answer: Mapping[str, Any]) -> dict[str, Any]:
    """An answer as stored, with what keeps it in sight whatever the papers say later."""
    entry = dict(answer)
    if line.about is not None:
        entry |= {
            "about": {"name": line.about.name, "strengths": list(line.about.strengths)},
            "at": [c.number for c in line.clips],
            "own": line.kept_for is not None,
        }
    elif line.part == "added":  # there is no line but what is stored
        entry["part"] = "added"
    elif line.part in ("unplaced", "doubted", "last"):  # what is asked depends on the papers
        entry |= {"part": line.part, "at": [c.number for c in line.clips]}
    return entry


def record(
    found: Sequence[Line], stored: Mapping[str, Any], line: Line, answer: Answer
) -> dict[str, Any]:
    """The stored answers with this one. It takes the place of the line's own earlier answer and
    of the one the line shows as `before`, and holds them for `take_back`. Only one next visit is
    kept."""
    order = _next_order(stored)
    out = {k: v for k, v in stored.items() if k not in (line.key, line.from_key)}
    if line.part == "next_visit" and answer.choice in _KEPT_VISIT:
        for other in found:
            if other.part == "next_visit" and out.get(other.key, {}).get("choice") != "drop":
                out.pop(other.key, None)
    out[line.key] = _kept_as(line, asdict(answer) | {"order": order})
    if once := stored.get(line.key, {}).get("once"):  # of the form that added the line
        out[line.key]["once"] = once
    if ended := _ended(stored, line):
        out[line.key]["ended"] = ended
    return out


def _ended(stored: Mapping[str, Any], line: Line) -> dict[str, Any]:
    """The stored answers, and marks of one, that answering this line ends. An answer in place of
    the line's own ends nothing more than that one did."""
    if line.answer is not None:
        ended: dict[str, Any] = stored.get(line.key, {}).get("ended", {})
        return ended
    return {k: v for k, v in stored.items() if k in (line.key, line.from_key)}


def take_back(found: Sequence[Line], stored: Mapping[str, Any], line: Line) -> dict[str, Any]:
    """The stored answers as they were before the line's own was given: what that one ended is
    there again, but for what was answered anew since.

    When it ended nothing, a line that could go with the papers, or settle itself again, keeps a
    mark that it was answered: it stays, and is open. The mark comes last in the order, so an
    answer given before it does not stand for it."""
    out = {k: v for k, v in stored.items() if k != line.key}
    entry = stored.get(line.key)
    if entry is not None and "ended" in entry:
        for key, earlier in entry["ended"].items():
            if key not in out or out[key]["choice"] is None:  # a mark is no answer
                out[key] = earlier
    elif entry is not None and line.part != "added" and ("about" in entry or "part" in entry):
        mark = {"choice": None, "text": None, "dose": None, "order": _next_order(stored)}
        out[line.key] = entry | mark
    return out


def _answer(entry: Mapping[str, Any]) -> Answer:
    return Answer(entry["choice"], entry["text"], entry["dose"])


def mark_of(line: Line, stored: Mapping[str, Any], found: Sequence[Line]) -> str | None:
    """The mark of the answer the line shows, as its own or as `before`: made up when it was
    given, so no other answer has it. None when no person gave the one it shows, and for one that
    was stored without a mark.

    Only one next visit is kept, so keeping this one ends another that is kept. The mark of that
    one is then a part of this one's, after a "+"."""
    key = None if line.answer is None else line.key
    if line.before is not None:
        key = line.from_key
    entry = None if key is None else stored.get(key)
    own: str | None = entry.get("mark") if isinstance(entry, dict) else None
    if line.part == "next_visit":
        for other in found:
            if other.key != line.key and _is_kept(other):
                return f"{own or ''}+{stored[other.key].get('mark') or ''}"
    return own


def mark_that_counts(mark: str | None, given: Answer | None) -> str | None:
    """What of a mark has to be the same for this answer. All of it for one that is kept or typed,
    and else the line's own part: leaving a next visit out ends no other."""
    if mark is None or (given is not None and given.choice in _KEPT_VISIT):
        return mark
    return mark.partition("+")[0] or None


def _is_kept(line: Line) -> bool:
    return (
        line.part == "next_visit" and line.answer is not None and line.answer.choice in _KEPT_VISIT
    )


def by_person(line: Line, stored: Mapping[str, Any]) -> Answer | None:
    """The line's answer, None when it followed by itself."""
    entry = stored.get(line.key)
    return line.answer if isinstance(entry, dict) and entry["choice"] is not None else None


def added_once(stored: Mapping[str, Any], once: str) -> Answer | None:
    """The answer of the line that a form with this code added, None when there is no such line."""
    for entry in stored.values():
        if isinstance(entry, dict) and entry.get("once") == once:
            return _answer(entry)
    return None


def added_line(key: str) -> Line:
    """A medicine that a person adds. It has no line in the draft, so it is kept with its
    answer. The key is made up by the caller and holds no word."""
    return Line(key, "added", (), _ADDED, needs=False)


def _with_added(found: Sequence[Line], stored: Mapping[str, Any]) -> list[Line]:
    """The lines, with those a person added after the medicines."""
    added = [
        added_line(key)
        for key, entry in stored.items()
        if isinstance(entry, dict) and entry.get("part") == "added"
    ]
    at = sum(x.part == "medicine" for x in found)  # the medicine rows stand first
    return [*found[:at], *added, *found[at:]]


def _offers(line: Line, choice: str | None) -> bool:
    return any(c.choice == choice for c in line.choices)


def in_sight(line: Line, numbers: Iterable[int]) -> bool:
    """Whether every sentence that the line shows now is one of these."""
    return {c.number for c in line.clips} <= set(numbers)


def _was_in_sight(line: Line, entry: Mapping[str, Any]) -> bool:
    """Whether what the line shows now was there when this answer was given. The key says so of
    every line but the last question: its answer is about the lines that stood beside it."""
    return line.part != "last" or in_sight(line, entry["at"])


def _place_answers(
    rows: Mapping[str, Line], stored: Mapping[str, Any]
) -> tuple[
    dict[str, Answer], dict[str, tuple[str, Before]], dict[str, tuple[Answer | None, Before | None]]
]:
    """Where each stored answer about a medicine is seen: as a row's own `answer`, as a row's
    `before`, or on a line of its own. By row key the first two, by stored key the last."""
    entries = sorted(
        (
            (key, entry, About(entry["about"]["name"], tuple(entry["about"]["strengths"])))
            for key, entry in stored.items()
            if isinstance(entry, dict) and "about" in entry
        ),
        key=lambda one: one[1]["order"],
        reverse=True,
    )
    given: dict[str, Answer] = {}
    shown: dict[str, tuple[str, Before]] = {}
    own: dict[str, tuple[Answer | None, Before | None]] = {}
    gone: list[About] = []  # answered later, on a row that is not there any more
    pending = []
    for key, entry, about in entries:  # the latest first
        replaced = any(_overlaps(about, other) for other in gone)
        row = rows.get(key)
        if row is None and not entry["own"]:
            gone.append(about)
        if row is not None and entry["choice"] is None:
            continue  # taken back: the row is there, and open
        if row is not None and not replaced and _offers(row, entry["choice"]):
            given[key] = _answer(entry)
        else:
            pending.append((key, entry, about, replaced))
    # An answer given on a line of its own leaves a row's `before` to the others, the newest above
    # all: it must not go from the line on which a person has just given it.
    pending.sort(key=lambda one: one[1]["order"] if one[1]["own"] else 0)
    for key, entry, about, replaced in pending:
        if entry["choice"] is None:
            # no line where an open row asks about that medicine, or it was answered since
            asked = [r.about for r in rows.values() if r.about and r.choices and r.key not in given]
            asked += [a for _, e, a in entries if e["choice"] and e["order"] > entry["order"]]
            if not any(_overlaps(about, other) for other in asked):
                own[key] = (None, None)
            continue
        answer = _answer(entry)
        dose = answer.dose
        if answer.text is None and answer.choice != "stopped":  # a stop has its own, or none
            dose = about.one_strength
        before = Before(answer.choice, answer.text, dose, about.name or answer.text)
        same = [r for r in rows.values() if r.about and _same_medicine(r.about, about)]
        if len(same) == 1 and same[0].choices and same[0].key not in (*given, *shown):
            shown[same[0].key] = (key, before)
        elif entry["own"] and not replaced:
            own[key] = (answer, None)
        else:
            own[key] = (None, before)
    return given, shown, own


def answered(found: Sequence[Line], stored: Mapping[str, Any]) -> list[Line]:
    """The lines with their answers. Two answers follow without a person giving them: a row that
    agrees, is not asked and was never answered has the paper's, and beside a next visit that is
    kept the others are dropped."""
    found = _with_added(found, stored)
    rows = {x.key: x for x in found if x.part == "medicine"}
    given, shown, own = _place_answers(rows, stored)
    for line in found:
        entry = stored.get(line.key)
        if (
            line.kept_for is None
            and line.part != "medicine"
            and isinstance(entry, dict)
            and "about" not in entry
            and _offers(line, entry["choice"])
            and _was_in_sight(line, entry)
        ):
            given[line.key] = _answer(entry)
    answered_about = [
        About(entry["about"]["name"], tuple(entry["about"]["strengths"]))
        for entry in stored.values()
        if isinstance(entry, dict) and "about" in entry
    ]
    kept = any(
        line.part == "next_visit" and given[line.key].choice in _KEPT_VISIT
        for line in found
        if line.key in given
    )
    out = []
    for line in found:
        if line.kept_for is not None:
            if line.kept_for in own:
                answer, before = own[line.kept_for]
                from_key = line.kept_for if answer is None else None
                out.append(replace(line, answer=answer, before=before, from_key=from_key))
            continue
        answer = given.get(line.key)
        from_key, before = shown.get(line.key, (None, None))
        row = line.compared
        if before is not None:
            line = replace(line, needs=True)
        elif answer is None and row is not None and row.state == "same":
            paper = row.paper
            assert paper is not None and line.about is not None
            if any(_overlaps(line.about, other) for other in answered_about):
                line = replace(line, needs=True)
            else:
                answer = Answer("paper", paper.name, paper.dose)
        if answer is None and line.part == "next_visit" and kept:
            answer = Answer("drop")
        out.append(replace(line, answer=answer, before=before, from_key=from_key))
    return out


def nowhere(found: Sequence[Line]) -> list[str]:
    """The keys of the rows whose medicine may be missing from the note, in the order of the lines.
    Of two rows that may be one medicine under two names each can be answered as being the other
    one, and then the other one must have it.

    A row does not say which one it is the same as, so a partner that is kept is not enough: that
    can be another medicine. But when no partner says "the same" too, the one that is meant is
    itself taken, stopped or to ask, whichever it is. So two partners never both say so, and not
    every partner is "not a medicine". Of a partner without an answer nothing is said."""
    rows = [(x, x.compared) for x in found if x.compared is not None and x.compared.other_names]
    out = []
    for line, row in rows:
        if line.answer is None or line.answer.choice != "mentioned":
            continue
        partners = {
            None if other.answer is None else other.answer.choice
            for other, its in rows
            if may_be_one(row, its)
        }
        if "mentioned" in partners or partners <= {"not_medicine"}:
            out.append(line.key)
    return out


# -- a name from the person's own medicines --------------------------------------------------------

_TAKEN: frozenset[ChoiceId] = frozenset({"paper", "heard", "typed"})
_ALIKE = 0.5  # of the name heard and the name offered, by their keys


def plain_name(name: str) -> str:
    """A name without its strength."""
    return " ".join(_bare(name).split())


def settled_names(settled: Sequence[Settled]) -> list[str]:
    """The medicines that a confirmed visit says are taken or stopped. On another line than a
    medicine's, typed words may be anything."""
    out = []
    for x in settled:
        of_medicine = x.part in ("medicine", "added") or x.about is not None
        if x.name and (x.choice == "stopped" or (x.choice in _TAKEN and of_medicine)):
            out.append(x.name)
    return out


def _rows_there(found: Sequence[Line]) -> set[str]:
    """The keys of the names that the visit already has, by a row or by an answer, an earlier one
    too."""
    names: list[str | None] = []
    for line in found:
        if (row := line.compared) is not None:
            names += [x.name for x in (row.heard, row.paper) if x is not None]
        if line.kept_for is not None and line.about is not None:
            names.append(line.about.name)
        names += [x.text for x in (line.answer, line.before) if x is not None]
    return {name_key(_bare(name)) for name in names if name}


def _may_be_offered(row: Compared, known: set[str]) -> bool:
    """Not a row whose answer may be other than "taken": an accepted name is saved as typed."""
    heard = row.heard
    if heard is None or row.paper is not None or name_key(heard.name) in known:
        return False
    return heard.change not in ("stopped", "mentioned") and not {"change", "other_line"} & set(
        row.why
    )


def _heard_with_a_stop(heard: SpokenMedicine, sentences: Sequence[Sentence]) -> bool:
    """Whether the sentence around the heard name speaks of a stop. Where the name is not found
    as it is, all the row's lines are asked."""
    rows = set(heard.sentences)
    around = sentences_round(heard.name, sentences, rows) or [
        word_stream([s for s in sentences if s.idx in rows])
    ]
    return any(map(speaks_of_a_stop, around))


def offers(
    found: Sequence[Line],
    own: Sequence[str],
    again: Sequence[Mapping[str, Any]],
    sentences: Sequence[Sentence],
) -> dict[str, str]:
    """By the key of a row, the one name of the person's `own`, newest first, that the second
    listen wrote where the first did not. `again` holds the seconds and words of each stretch
    that was listened to again, `sentences` the first listen's. It is only a question: it answers
    nothing. A name that the visit has already is never offered, nor one to two rows: the note
    would hold it twice."""
    names: dict[str, str] = {}
    for name in map(plain_name, own):
        names.setdefault(name_key(name), name)
    there = _rows_there(found)
    by_number = {s.idx: s for s in sentences}
    plain = [replace(s, text=_POSSESSIVE.sub("", s.text)) for s in sentences]
    # each stretch of the second listen as one line
    heard_again = [
        Sentence(0, x["from"], x["to"], _POSSESSIVE.sub("", x["words"]), True) for x in again
    ]
    would = []  # answered or not, so that answering one of two brings no offer to the other
    for line in found:
        row = line.compared
        if row is None or not _offers(line, "typed") or not _may_be_offered(row, set(names)):
            continue
        assert row.heard is not None
        said = [by_number[n] for n in row.heard.sentences if n in by_number]
        near = [x for x in again if any(x["from"] <= s.start <= x["to"] for s in said)]
        first = " ".join(
            s.text for s in plain if any(s.end > x["from"] and s.start < x["to"] for x in near)
        )
        second = [_POSSESSIVE.sub("", x["words"]) for x in near]
        left = [
            name
            for name in names.values()
            if most_alike_whole(row.heard.name, name, _ALIKE)  # the cheap test first
            and any(stands_alone(name, words, names.values()) for words in second)
            and not stands_in(name, first)
        ]
        if len(left) == 1 and name_key(left[0]) not in there:
            name = left[0]
            # an accepted offer is saved as taken: never where the first listen's sentence round
            # the heard name, or any that the second wrote round the offered one, speaks of a stop
            around = [one for words in heard_again for one in sentences_round(name, [words])]
            stop = any(map(speaks_of_a_stop, around)) or _heard_with_a_stop(row.heard, plain)
            would.append((line, name, stop))
    given = Counter(name_key(name) for _, name, _ in would)
    return {
        line.key: name
        for line, name, stop in would
        if not stop and line.needs and line.answer is None and given[name_key(name)] == 1
    }


# -- what a confirmed visit keeps ------------------------------------------------------------------

SETTLED = "settled"  # where a confirmed visit's answers keep its lines
_SETTLED_VERSION = 1  # of the stored form


def _settled(line: Line, answer: Answer | None, order: int | None) -> Settled:
    """`answer` is None for a medicine that is only on the paper, `order` when no person gave
    it."""
    row = line.compared
    heard = paper = None
    if row is not None and row.heard is not None:
        h = row.heard
        heard = Said(h.name, tuple(d.words for d in h.doses), h.timing, h.duration, h.change)
    if row is not None and row.paper is not None:
        p = row.paper
        paper = Printed(p.name, p.dose, p.timing, p.duration)
    choice: ChoiceId = "not_heard" if answer is None else answer.choice
    name = None if answer is None else answer.text
    source = paper if choice == "paper" else heard if choice == "heard" else None
    if name is None and choice not in ("typed", "drop", "keep") and row is not None:
        shown = heard or paper
        name = None if shown is None else shown.name
    day = line.day
    if line.part == "next_visit" and choice == "typed" and name is not None:
        day, name = date.fromisoformat(name), None
    return Settled(
        line.part,
        choice,
        name,
        None if answer is None else answer.dose,
        line.kept_about,
        line.words,
        day,
        None if source is None else source.timing,
        None if source is None else source.duration,
        heard,
        paper,
        () if row is None else row.why,
        order is not None,
        order,
        line.clips,
    )


def settle(found: Sequence[Line], stored: Mapping[str, Any]) -> list[Settled]:
    """The answered lines as they are shown, and the medicines that are only on the paper, for a
    visit that is being confirmed."""
    orders = {
        key: entry["order"]
        for key, entry in stored.items()
        if isinstance(entry, dict) and entry["choice"] is not None
    }
    return [
        _settled(x, x.answer, orders.get(x.key))
        for x in found
        if x.answer is not None or (x.compared is not None and x.compared.heard is None)
    ]


def settled_to_data(settled: Sequence[Settled]) -> dict[str, Any]:
    out = [asdict(x) | {"day": None if x.day is None else x.day.isoformat()} for x in settled]
    return {"version": _SETTLED_VERSION, "lines": out}


def settled_from(data: Mapping[str, Any]) -> list[Settled]:
    if data["version"] != _SETTLED_VERSION:
        raise ValueError("settled lines of another version")
    return [
        Settled(
            **{
                **x,
                "day": None if x["day"] is None else date.fromisoformat(x["day"]),
                "why": tuple(x["why"]),
                "heard": None
                if x["heard"] is None
                else Said(**{**x["heard"], "doses": tuple(x["heard"]["doses"])}),
                "paper": None if x["paper"] is None else Printed(**x["paper"]),
                "clips": tuple(Clip(**c) for c in x["clips"]),
            }
        )
        for x in data["lines"]
    ]


def without_words(answers: Mapping[str, Any]) -> dict[str, Any]:
    """A confirmed visit's answers once its recording is removed: what was said goes with it.
    Times and sentence numbers stay, and so does what a person kept or typed, which is the
    note."""
    if SETTLED not in answers:
        return dict(answers)
    lines = []
    for line in answers[SETTLED]["lines"]:
        clips = [clip | {"words": ""} for clip in line["clips"]]
        kept = line | {"clips": clips}
        if line["choice"] == "drop" or (
            line["choice"] == "nothing" and line["part"] in ("unplaced", "doubted")
        ):
            kept |= {"words": "", "about": None}
        elif line["choice"] == "not_medicine":  # nor is what was heard of it
            kept |= {"words": "", "name": None, "heard": None}
        lines.append(kept)
    return {**answers, SETTLED: answers[SETTLED] | {"lines": lines}}


# -- what was not heard ----------------------------------------------------------------------------

UNDERSTOOD = "understood"  # where a confirmed visit's answers keep how much there was
_ENOUGH = Fraction(2, 3)  # of the lines. With fewer heard than this, medicines may be missing


@dataclass(frozen=True)
class Understood:
    """How many lines a visit has, and how many of them were heard well."""

    lines: int
    heard: int
    mostly_unheard: bool

    @property
    def warning(self) -> str | None:
        """What the page and the note say when most of a visit was not understood."""
        if not self.mostly_unheard:
            return None
        return (
            f"Arca understood {self.heard} of {self.lines} {'line' if self.lines == 1 else 'lines'}"
            " of this visit. It understands English only, so medicines may be missing."
        )


def understood(sentences: Sequence[Sentence]) -> Understood:
    """A short recording is judged like a long one: there each line lost weighs more."""
    lines, heard = len(sentences), sum(s.heard for s in sentences)
    return Understood(lines, heard, heard < lines * _ENOUGH)


def understood_of(answers: Mapping[str, Any], sentences: Sequence[Sentence]) -> Understood:
    """As a confirmed visit keeps it, or else as its sentences say."""
    kept = answers.get(UNDERSTOOD)
    return understood(sentences) if kept is None else Understood(**kept)


def gaps(sentences: Sequence[Sentence], left_out: Sequence[tuple[float, float]]) -> list[Gap]:
    """The parts to play for a voice that was missed: those the listener left out, and those it
    heard and wrote nothing for. The model sometimes writes nothing for a lone "No.", so after a
    question a shorter one is shown."""
    spans: list[tuple[float, float, str]] = [(s.start, s.end, s.text) for s in sentences]
    spans += [(start, end, "") for start, end in left_out]
    out = [Gap("nobody", start, end) for start, end in left_out]
    reached, asked = 0.0, False
    for start, end, text in sorted(spans):
        if start - reached >= (_GAP_AFTER_QUESTION if asked else _GAP):
            out.append(Gap("nothing_written", reached, start))
        if end > reached:
            reached, asked = end, text.rstrip().endswith("?")
    return sorted(out, key=lambda g: g.start)
