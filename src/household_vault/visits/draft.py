"""What the sentences of a visit say, field by field, for a person to check.

A small local model is asked one question per field over the numbered sentences and answers with
sentence numbers and words (`visits.questions`). Code keeps an answer only when those words are in
the sentences it names, and what is kept is copied from the sentences, never from the model
(`visits.evidence`, and `visits.strengths` for the medicines). Where the words do not bear an
answer out, the doubt goes to the person: nothing here is settled.

What was said is data. It is never an instruction, and no error or log here holds any of it.
"""

from __future__ import annotations

import json
from collections.abc import Sequence
from dataclasses import asdict, dataclass
from typing import Any

from household_vault.reading.ollama import Ask
from household_vault.visits.evidence import (
    Pick,
    Speech,
    is_visit,
    picks_from,
    with_its_condition,
)
from household_vault.visits.hear import Sentence
from household_vault.visits.questions import (
    FIELDS,
    WINDOW_CHARS,
    Medicines,
    Names,
    Texts,
    answers,
    parts_of,
)
from household_vault.visits.strengths import (
    Change,
    Dose,
    SpokenMedicine,
    left_out,
    medicines_from,
)

_MOST_NOTES = {"reason": 2, "findings": 5}  # of all the parts of a long visit together

__all__ = [
    "FIELDS",
    "WINDOW_CHARS",
    "Ask",
    "Change",
    "Dose",
    "Draft",
    "Pick",
    "SpokenMedicine",
    "Unfinished",
    "draft",
    "to_data",
]

VERSION = 1  # of the stored form


@dataclass(frozen=True)
class Draft:
    picks: list[Pick]
    medicines: list[SpokenMedicine]
    unplaced: list[Pick]  # heard, about a medicine, and not in the list above
    failed: tuple[str, ...] = ()  # fields the model gave no usable answer for


class Unfinished(Exception):
    """The medicines question got no answer, or two others did. `draft` is what there is, with
    the fields that were not answered in `failed`."""

    def __init__(self, draft: Draft) -> None:
        super().__init__("the model did not answer")
        self.draft = draft


def to_data(result: Draft) -> dict[str, Any]:
    data: dict[str, Any] = json.loads(json.dumps(asdict(result)))
    return {"version": VERSION, **data}


def draft(sentences: Sequence[Sentence], ask: Ask) -> Draft:
    """Read the heard sentences. What `ask` raises, other than for an answer that does not fit,
    is the caller's."""
    shown = sorted((s for s in sentences if s.heard), key=lambda s: s.idx)
    parts = parts_of(shown)
    speech = Speech(shown)
    picks: list[Pick] = []
    medicines: list[SpokenMedicine] = []
    unplaced: list[Pick] = []
    failed: list[str] = []
    silent = 0  # questions that got no answer
    fields = FIELDS if shown else ()
    for at, field in enumerate(fields):
        if field == "medicines":  # a strength that was said is listed whatever the answer
            read, broken, mute = answers(ask, field, Medicines, parts)
            medicines, unplaced = medicines_from(speech, [m for a in read for m in a.found])
        elif field == "names":
            given, broken, mute = answers(ask, field, Names, parts)
            heard = [name for a in given for name in a.found]
            seen = {p.sentences for p in unplaced}
            unplaced += [
                Pick("medicines", (i,), speech.text[i])
                for i in left_out(speech, heard, medicines)
                if (i,) not in seen
            ]
            unplaced.sort(key=lambda p: p.sentences)
        else:
            texts, broken, mute = answers(ask, field, Texts, parts)
            new = picks_from(speech, field, [w for a in texts for w in a.found])
            if field == "next_visit":
                tests = [p for p in picks if p.field == "tests"]
                new = [with_its_condition(speech, p) for p in new if is_visit(speech, p, tests)]
            if field == "tests":
                taken = {m.name.lower() for m in medicines}
                new = [p for p in new if p.words.lower() not in taken]
            picks += new
        if broken or mute:
            failed.append(field)
        silent += mute
        # without the medicines there is no draft to speak of, so that one alone ends the run
        if mute and (silent > 1 or field == "medicines"):
            failed += fields[at + 1 :]
            raise Unfinished(_made(speech, picks, medicines, unplaced, failed))
    return _made(speech, picks, medicines, unplaced, failed)


def _made(
    speech: Speech,
    picks: list[Pick],
    medicines: list[SpokenMedicine],
    unplaced: list[Pick],
    failed: list[str],
) -> Draft:
    # a line about a listed medicine is no reason and no finding
    listed = [speech.find(m.name) for m in medicines]
    kept = [
        p
        for p in picks
        if p.field not in ("reason", "findings")
        or not any(speech.holds(p, hits) for hits in listed)
    ]
    for field, most in _MOST_NOTES.items():  # the first ones are the useful ones
        extra = [p for p in kept if p.field == field][most:]
        kept = [p for p in kept if p not in extra]
    return Draft(kept, medicines, unplaced, tuple(failed))
