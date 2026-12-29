"""The last question before a visit is saved: "Was a medicine stopped or changed that is not listed
here?" (ADR 0045). When it is there, which answer stands, and what a saved visit keeps of it. The
visits are made up."""

import json
from dataclasses import replace
from datetime import date

import pytest

from household_vault.schemas.medical import Medicine
from household_vault.visits import note
from household_vault.visits.draft import Pick
from household_vault.visits.note import (
    SETTLED,
    Answer,
    Clip,
    Line,
    NotAChoice,
    answer_for,
    answered,
    record,
    settle,
    settled_from,
    settled_to_data,
    take_back,
    without_words,
)
from tests.unit.visits.test_net import DAY, LOSAR, TELMA, visit
from tests.unit.visits.test_note import made, med, printed, said


def last(found: list[Line]) -> Line:
    """The last question, which is one line and stands after all others."""
    assert [x.part for x in found].count("last") == 1
    assert found[-1].part == "last"
    return found[-1]


def beside(line: Line, *numbers: int) -> Line:
    """The last question with these lines beside it."""
    clips = tuple(Clip(n, n * 2.0, n * 2.0 + 2, f"Line {n}.", True) for n in numbers)
    return replace(line, clips=clips)


def nothing(line: Line, stored: dict) -> dict:
    return record([line], stored, line, answer_for(line, "nothing", None, None, DAY))


# -- when it is asked ------------------------------------------------------------------------------


def test_it_is_one_question_with_one_answer():
    line = last(visit(LOSAR, TELMA, last=True))
    assert (line.needs, line.answer, line.words, line.compared) == (True, None, None, None)
    assert [(c.choice, c.name, c.dose) for c in line.choices] == [("nothing", None, None)]
    for choice in ("stopped", "typed", "ask"):  # they are given on the medicine's own line
        with pytest.raises(NotAChoice):
            answer_for(line, choice, "Losar", None, DAY)
    with pytest.raises(NotAChoice):
        answer_for(line, "nothing", "Losar", None, DAY)


@pytest.mark.parametrize(
    ("medicines", "paper", "talk"),
    [
        ([med("Telma", "forty")], None, "Take Telma forty."),
        ([], [printed("Telma", "40 mg")], "Walk daily."),  # only the prescription has one
        ([], None, "We reduce the tablet."),  # said, and its name was not heard
        ([], None, "One spoon of the syrup at night."),
    ],
)
def test_it_is_asked_where_there_is_a_medicine(medicines, paper, talk):
    assert last(answered(made(medicines, paper, said(talk), last=True), {})).needs


@pytest.mark.parametrize("unheard", [(), (1,)])
def test_it_is_not_asked_in_a_visit_without_a_medicine(unheard):
    talk = "Take the tablet." if unheard else "Walk daily, and stop it if it hurts."
    picks = [Pick("findings", (1,), "Walk daily")]
    found = made([], None, said(talk, unheard=unheard), [] if unheard else picks, last=True)
    assert "last" not in [x.part for x in answered(found, {})]


def test_its_key_is_the_same_for_the_whole_visit():
    talk = said("Take Telma forty.", "Walk daily.")
    keys = {
        last(made([med("Telma", "forty")], paper, talk, day=day, last=True)).key
        for paper in (None, [printed("Telma", "40 mg")], [printed("Pan", "20 mg")])
        for day in (DAY, date(2026, 11, 20))
    }
    assert len(keys) == 1
    found = made([med("Telma", "forty")], None, talk, last=True)
    assert last(found).key not in [x.key for x in found[:-1]]


# -- which answer stands ---------------------------------------------------------------------------


def test_an_answer_stands_while_every_line_beside_it_was_in_sight():
    line = beside(last(visit(LOSAR, TELMA, last=True)), 3, 5)
    stored = nothing(line, {})
    entry = stored[line.key]
    assert (entry["part"], entry["at"]) == ("last", [3, 5])
    for still in ((3, 5), (5,), ()):  # a line that goes opens nothing
        assert answered([beside(line, *still)], stored)[0].answer == Answer("nothing")
    for more in ((3, 4, 5), (3, 6), (4,)):
        (open_,) = answered([beside(line, *more)], stored)
        assert (open_.needs, open_.answer, open_.before, open_.from_key) == (True, None, None, None)
        assert (
            note.mark_of(open_, stored, [open_]) is None and note.by_person(open_, stored) is None
        )


def test_an_answer_from_before_other_lines_came_up_comes_back_when_the_new_one_is_taken_back():
    line = beside(last(visit(LOSAR, TELMA, last=True)), 3)
    first = nothing(line, {})
    more = beside(line, 3, 4)
    second = json.loads(json.dumps(nothing(more, first)))
    assert answered([more], second)[0].answer == Answer("nothing")
    back = take_back([more], second, answered([more], second)[0])
    assert back == first
    assert answered([more], back)[0].answer is None
    assert answered([line], back)[0].answer == Answer("nothing")


def test_taken_back_it_is_open_as_it_was():
    line = beside(last(visit(LOSAR, TELMA, last=True)), 3)
    stored = nothing(line, {})
    back = take_back([line], stored, answered([line], stored)[0])
    assert answered([line], back) == [line]
    again = nothing(answered([line], back)[0], back)
    assert answered([line], again)[0].answer == Answer("nothing")


def test_answered_it_stays_when_the_medicines_go_with_the_paper():
    """Only the prescription had a medicine. An answer is not out of sight when that one goes."""
    talk = said("Walk daily.")
    found = made([], [printed("Telma", "40 mg")], talk, last=True)
    stored = nothing(last(found), {})
    assert last(answered(made([], None, talk, stored=stored, last=True), stored)).answer == Answer(
        "nothing"
    )
    back = take_back(found, stored, last(answered(found, stored)))
    assert last(answered(made([], None, talk, stored=back, last=True), back)).answer is None


def test_no_other_answer_opens_it_or_answers_it():
    found = visit(LOSAR, TELMA, "Stop both.", last=True)
    stored = nothing(last(found), {})
    for choice in ("stopped", "heard", "ask"):
        found = visit(LOSAR, TELMA, "Stop both.", stored=stored, last=True)
        row = next(x for x in found if x.part == "medicine")
        offered = next((c for c in row.choices if c.choice == choice), None)
        if offered is not None:
            stored = record(found, stored, row, Answer(choice, offered.name, offered.dose))
        assert last(visit(LOSAR, TELMA, "Stop both.", stored=stored, last=True)).answer == Answer(
            "nothing"
        )


# -- what a saved visit keeps ----------------------------------------------------------------------


def test_a_saved_visit_keeps_it_with_the_lines_that_were_beside_it():
    paper = [Medicine(name="Losar", dose="fifty")]
    row, line = made([med("Losar", "fifty")], paper, said(LOSAR), last=True)
    line = beside(line, 1, 2)
    stored = nothing(line, {})
    settled = settle(answered([row, line], stored), stored)
    data = json.loads(json.dumps(settled_to_data(settled)))
    assert settled_from(data) == settled
    kept = settled[-1]
    assert (kept.part, kept.choice, kept.by_person) == ("last", "nothing", True)
    assert (kept.name, kept.dose, kept.words, kept.about) == (None, None, None, None)
    assert [c.words for c in kept.clips] == ["Line 1.", "Line 2."]
    after = settled_from(without_words({SETTLED: data})[SETTLED])[-1]
    assert [(c.number, c.words) for c in after.clips] == [(1, ""), (2, "")]
