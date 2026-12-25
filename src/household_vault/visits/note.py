"""The lines of a visit that a person checks before there is a note: what each one shows, what may
be answered, and which must be (ADR 0045). Nothing here reads the database, and nothing is marked
as the likely answer.

A line's key is a hash of what it shows, so an answer belongs to exactly that: a row that comes to
show something else has a new key and is open again. Each answer of a medicine row also keeps a
hash of what was heard alone, so that the row knows what was answered before: an answer is shown
then, and never applied.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import asdict, dataclass, replace
from datetime import date
from functools import lru_cache
from typing import Any, Literal

from household_vault.db import StoredLine
from household_vault.schemas.medical import Medicine
from household_vault.schemas.parse import mask_card_numbers
from household_vault.visits.draft import VERSION, Dose, Draft, Pick, SpokenMedicine
from household_vault.visits.evidence import Speech
from household_vault.visits.hear import Sentence

# The same reading of a name and a strength as the comparison, so the two cannot disagree.
from household_vault.visits.medicines import (
    NEAR,
    SHORT_NEAR,
    Compared,
    compare,
    name_key,
    name_words,
    read_strength,
    same_strength,
    sentences_naming,
    word_stream,
)
from household_vault.visits.place import Place, places
from household_vault.visits.strengths import CHANGED, STOP, Change, is_loose
from household_vault.visits.when import day_said

Part = Literal[
    "medicine", "added", "missing", "unplaced", "doubted", "test", "next_visit", "reason", "finding"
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

_AFTER_END = 0.5  # seconds played past a line's end, which falls a little early
_GAP, _GAP_AFTER_QUESTION = 2.0, 1.0
_SWAPPED = re.compile(r"\b(instead|in place of|rather than|no more|replac\w*|swap\w*|switch\w*)\b")
_SHORT_KEY = 4  # letters. So short a name is like short words: "Pan" and "pain"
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
    said: str | None = None  # of a medicine row: a hash of what was heard, the paper apart
    before: Answer | None = None  # to the same words heard, when the row showed something else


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
    words: str | None  # of the lines that are no medicine row
    day: date | None  # of a next visit
    timing: str | None  # of the record the choice names
    duration: str | None
    heard: Said | None  # both records whole, as they were shown
    paper: Printed | None
    by_person: bool  # False when the answer followed by itself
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


def _medicine_choices(row: Compared) -> tuple[Choice, ...]:
    heard, paper = row.heard, row.paper
    if heard is None and row.state == "only_paper":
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
    """The rows that belong together: one name's, and a stop with what replaces it."""
    groups: list[list[int]] = []
    for at, row in enumerate(rows):
        joined = [
            g
            for g in groups
            if any(
                _names(rows[n]) & _names(row) or _replaces(rows[n], row) or _replaces(row, rows[n])
                for n in g
            )
        ]
        merged = sorted([at, *(n for g in joined for n in g)])
        groups = [g for g in groups if g not in joined] + [merged]
    return sorted(groups)


def _hashed(content: Any) -> str:
    return hashlib.sha256(json.dumps(content).encode()).hexdigest()[:32]


def _said_key(
    row: Compared, heard: Sequence[SpokenMedicine], clips: tuple[Clip, ...]
) -> str | None:
    """A hash of what was heard in this row. Two strengths that the paper splits into two rows
    are one thing heard, so it is taken from the medicine as a whole."""
    part = row.heard
    words = [(c.number, c.words) for c in clips]
    if part is None:  # a printed medicine that a line seems to name
        name = "" if row.paper is None else name_key(row.paper.name or "")
        return _hashed(["paper", name, words])
    whole = next(
        m
        for m in heard
        if (m.name, m.sentences, m.change) == (part.name, part.sentences, part.change)
        and set(part.doses) <= set(m.doses)
    )
    shown = [whole.name, [d.words for d in whole.doses], whole.change]
    return _hashed([shown, words])


def _medicine_lines(
    rows: Sequence[Compared],
    heard_all: Sequence[SpokenMedicine],
    sentences: Mapping[int, Sentence],
) -> list[Line]:
    out: list[Line] = []
    for group in _groups(rows):
        first: str | None = None
        for at in group:
            row = rows[at]
            heard, paper = row.heard, row.paper
            shown: list[Any] = [
                row.state,
                row.why,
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
            clips = _clips(sentences, row.sentences)
            line = Line(
                _key_of("medicine", shown, clips),
                "medicine",
                clips,
                _medicine_choices(row),
                needs=row.ask and row.state != "only_paper",
                compared=row,
                beside=first,
                said=_said_key(row, heard_all, clips),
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


def _stops_or_swaps(sentence: Sentence) -> bool:
    words = " ".join(t.canon for t in word_stream([sentence]))
    return any(found.search(words) for found in (STOP, CHANGED, _SWAPPED))


def _least(name: str) -> float:
    """How alike a name must be to count: a short one must stand there as it is."""
    return 1.0 if len(name_key(name)) <= _SHORT_KEY else NEAR


def _has_row(name: str, rows: Sequence[Compared]) -> bool:
    """It has a medicine row, heard or printed. One name that goes on by whole words is the same:
    "Telma" and "Telma H", not "Pan" and "Pantocid"."""
    mine = name_words(name)
    theirs = (
        name_words(one.name or "")
        for row in rows
        for one in (row.heard, row.paper)
        if one is not None and one.name
    )
    return any(mine[: len(words)] == words[: len(mine)] for words in theirs if words)


def _holds_medicine(sentence: Sentence, names: Sequence[str]) -> bool:
    """A dose, a stop, or a name close to one of the paper's or the person's own."""
    if STOP.search(" ".join(t.canon for t in word_stream([sentence]))):
        return True
    speech = Speech([sentence])
    if any(is_loose(speech, at) for at in range(len(speech.stream))):
        return True
    said = word_stream([sentence])
    return any(name_key(name) and sentences_naming(name, said, _least(name)) for name in names)


def _names_one(sentence: Sentence, names: Sequence[str]) -> bool:
    """It names one of them, as closely as the comparison asks of a printed name."""
    said = word_stream([sentence])
    return any(
        name_key(name)
        and sentences_naming(name, said, _least(name), None if _least(name) == 1.0 else SHORT_NEAR)
        for name in names
    )


@lru_cache(maxsize=8)
def _searched(
    sentences: tuple[Sentence, ...], names: tuple[str, ...], rowless: tuple[str, ...]
) -> tuple[frozenset[int], frozenset[int]]:
    """The doubted lines that must be asked, and the clear lines that name a medicine with no
    row. Kept in memory like the comparison: with a long visit and many names it takes over a
    second."""
    doubted = frozenset(s.idx for s in sentences if not s.heard and _holds_medicine(s, names))
    named = frozenset(s.idx for s in sentences if s.heard and _names_one(s, rowless))
    return doubted, named


def forget() -> None:
    """Drop what is kept in memory of what was said."""
    _compared.cache_clear()
    _searched.cache_clear()


def _answered_numbers(entries: Sequence[Mapping[str, Any]], part: Part) -> frozenset[int]:
    """The sentences of the answered lines of one part that are a sentence each."""
    return frozenset(
        entry["at"][0]
        for entry in entries
        if entry.get("part") == part and "said" not in entry and len(entry["at"]) == 1
    )


def _keep_answered(
    out: list[Line], entries: Sequence[Mapping[str, Any]], sentences: Mapping[int, Sentence]
) -> None:
    """A printed medicine that a line named, and that was answered, may be on no paper any more.
    Its sentences then stay as a line to settle, which shows the answer."""
    for entry in entries:
        if "at" not in entry or "said" not in entry:
            continue
        if any(line.said == entry["said"] for line in out):
            continue
        line = replace(_unsettled(_clips(sentences, entry["at"])), said=entry["said"])
        same = next((n for n, other in enumerate(out) if other.key == line.key), None)
        if same is None:
            out.append(line)
        else:
            out[same] = replace(out[same], said=entry["said"])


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
    prescription in use, None when there is none; `own`, the names of the person's medicines;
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
    out = _medicine_lines(rows, draft.medicines, by_number)
    for at, line in enumerate(out):
        if line.compared is not None and (on_paper := line.compared.paper) is not None:
            out[at] = replace(line, place=where[on_paper.name, on_paper.dose])
    if unread := sorted(_UNREAD & set(draft.failed)):
        out.append(Line(_key_of("missing", unread, ()), "missing", (), _MISSING, needs=True))
    every = [*(m.name for m in paper or () if m.name), *own]
    names = tuple({name.strip().casefold(): name.strip() for name in reversed(every)}.values())
    rowless = tuple(name for name in names if not _has_row(name, rows))
    doubted, named = _searched(tuple(sentences), names, rowless)
    out += [_unsettled(_clips(by_number, pick.sentences)) for pick in draft.unplaced]
    # A clear line that names a medicine with no row, and is on no unplaced line: the model may
    # have missed a stop of it. When the line is in a row of another medicine it is asked only if
    # it speaks of a stop, a change or a swap. A medicine with a row has its own stops and changes
    # looked for by the comparison.
    in_row = {i for row in rows for i in row.sentences}
    picked = {i for pick in draft.unplaced for i in pick.sentences}
    entries = [entry for entry in (stored or {}).values() if isinstance(entry, dict)]
    clear = _answered_numbers(entries, "unplaced")
    out += [
        _unsettled(_clips(by_number, [s.idx]))
        for s in sentences
        if s.idx not in picked
        and (s.idx in clear or (s.idx in named and (s.idx not in in_row or _stops_or_swaps(s))))
    ]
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
    _keep_answered(out, entries, by_number)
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
    if dose is not None and line.part not in ("medicine", "unplaced", "added"):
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
    if choice == "stopped" and text is None and row is not None:
        heard, paper = row.heard, row.paper
        if heard and paper and paper.name and name_key(heard.name) != name_key(paper.name):
            raise NotAChoice("Say which medicine was stopped.")
    if choice == "stopped" and (dose is None or line.part == "added"):
        if text is None and line.part != "medicine":
            raise NotAChoice("Type the name of the medicine that was stopped.")
        return Answer("stopped", text, dose)  # a name, when it was heard wrong
    if text is not None or dose is not None:
        raise NotAChoice("That answer takes no words.")
    return Answer(offered[0].choice)


def record(
    found: Sequence[Line], stored: Mapping[str, Any], line: Line, answer: Answer
) -> dict[str, Any]:
    """The stored answers with this one. Only one next visit is kept, and of one thing heard no
    answer to a row that is not there any more, unless a row beside this one is still open."""
    here = {x.key for x in found}
    # a row that shows an earlier answer, or may yet, keeps it
    needed = any(x.said == line.said and x.key != line.key and x.key not in stored for x in found)
    out = {
        key: entry
        for key, entry in stored.items()
        if key != line.key
        and (key in here or needed or line.said is None or _said_of(entry) != line.said)
    }
    if line.part == "next_visit" and answer.choice in ("keep", "typed"):
        for other in found:
            if other.part == "next_visit" and out.get(other.key, {}).get("choice") != "drop":
                out.pop(other.key, None)
    entry = asdict(answer) | ({} if line.said is None else {"said": line.said})
    if line.part == "added":  # there is no line but what is stored
        entry["part"] = "added"
    elif line.part in ("unplaced", "doubted") or (
        line.compared is not None and line.compared.heard is None
    ):  # whether such a line is there depends on the papers: keep what brings it back
        entry |= {"part": line.part, "at": [c.number for c in line.clips]}
    out[line.key] = entry
    return out


def _said_of(entry: Any) -> str | None:
    return entry.get("said") if isinstance(entry, dict) else None


def _answer(entry: Mapping[str, Any]) -> Answer:
    return Answer(entry["choice"], entry["text"], entry["dose"])


def _earlier(line: Line, stored: Mapping[str, Any], here: set[str]) -> Answer | None:
    """The answer to the same words heard, given to a line that showed something else: the last
    one, but a stop before any other. An answer to a line that is `here` is that line's."""
    found = [
        _answer(entry)
        for key, entry in stored.items()
        if line.said is not None and key not in here and _said_of(entry) == line.said
    ]
    stops = [answer for answer in found if answer.choice == "stopped"]
    if stops:
        return stops[-1]
    return found[-1] if found else None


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


def answered(found: Sequence[Line], stored: Mapping[str, Any]) -> list[Line]:
    """The lines with their answers. Two answers follow without a person giving them: a row that
    agrees and is not asked has the paper's, and beside a next visit that is kept the others are
    dropped."""
    found = _with_added(found, stored)
    given: dict[str, Answer] = {}
    for line in found:
        if line.key in stored:
            stored_one = _answer(stored[line.key])
            if stored_one.choice in {c.choice for c in line.choices}:
                given[line.key] = stored_one
    kept = any(
        line.part == "next_visit" and given[line.key].choice in ("keep", "typed")
        for line in found
        if line.key in given
    )
    here = {x.key for x in found}
    out = []
    for line in found:
        answer = given.get(line.key)
        before = None if answer is not None else _earlier(line, stored, here)
        if answer is None and line.compared is not None and line.compared.state == "same":
            paper = line.compared.paper
            assert paper is not None
            # an earlier answer that says something else is not dropped for the paper's
            if before is None or _is_fact(before, paper):
                answer, before = Answer("paper", paper.name, paper.dose), None
            else:
                line = replace(line, needs=True)
        if answer is None and line.part == "next_visit" and kept:
            answer = Answer("drop")
        out.append(replace(line, answer=answer, before=before))
    return out


# -- what a confirmed visit keeps ------------------------------------------------------------------

SETTLED = "settled"  # where a confirmed visit's answers keep its lines
_SETTLED_VERSION = 1  # of the stored form


def _settled(line: Line, answer: Answer | None, by_person: bool) -> Settled:
    """`answer` is None for a medicine that is only on the paper."""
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
        line.words,
        day,
        None if source is None else source.timing,
        None if source is None else source.duration,
        heard,
        paper,
        by_person,
        line.clips,
    )


def settle(found: Sequence[Line], stored: Mapping[str, Any]) -> list[Settled]:
    """The answered lines as they are shown, and the medicines that are only on the paper, for a
    visit that is being confirmed."""
    return [
        _settled(x, x.answer, x.key in stored)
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
        unsaid = line["choice"] == "drop" or (
            line["choice"] == "nothing" and line["part"] in ("unplaced", "doubted")
        )
        clips = [clip | {"words": ""} for clip in line["clips"]]
        lines.append(line | {"clips": clips} | ({"words": ""} if unsaid else {}))
    return {**answers, SETTLED: answers[SETTLED] | {"lines": lines}}


# -- what was not heard ----------------------------------------------------------------------------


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
