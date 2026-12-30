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
from household_vault.visits.strengths import points_at_a_medicine
from tests.unit.visits.test_net import DAY, LOSAR, TELMA, visit, who_asks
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


def test_its_key_is_the_same_under_every_paper_and_day():
    talk = said("Take Telma forty.", "Walk daily.")
    keys = {
        last(made([med("Telma", "forty")], paper, talk, day=day, last=True)).key
        for paper in (None, [printed("Telma", "40 mg")], [printed("Pan", "20 mg")])
        for day in (DAY, date(2026, 11, 20))
    }
    assert len(keys) == 1
    found = made([med("Telma", "forty")], None, talk, last=True)
    assert last(found).key not in [x.key for x in found[:-1]]


def test_its_key_is_another_when_the_visit_is_heard_again():
    """A number says nothing then of the sentence that a page showed."""

    def key(*talk, unheard=()) -> str:
        return last(
            made([], [printed("Telma", "40 mg")], said(*talk, unheard=unheard), last=True)
        ).key

    first = key("Walk daily.", "It is a good tablet.")
    assert first == key("Walk daily.", "It is a good tablet.")
    others = {
        key("Walk daily.", "You have had enough of it."),
        key("Walk daily, sir.", "It is a good tablet."),  # a line that is not beside it
        key("Walk daily.", "It is a good tablet.", unheard=(2,)),
        key("It is a good tablet.", "Walk daily."),
        key("Walk daily.", "It is a good tablet.", "Come in."),
    }
    assert first not in others and len(others) == 5


# -- which lines stand beside it -------------------------------------------------------------------


def listed(*talk: str, **more) -> list[int]:
    """The numbers of the lines beside the last question, in a visit with these lines."""
    return [c.number for c in last(visit(*talk, last=True, **more)).clips]


def listed_after(text: str) -> bool:
    """Whether a line stands there that is said after two medicines."""
    numbers = listed(LOSAR, TELMA, text)
    assert set(numbers) <= {3}
    return numbers == [3]


@pytest.mark.parametrize(
    "text",
    [
        # nobody asks about these: no list knows that they end or change something
        "You have had enough of it.",
        "That will be the last strip.",
        "The night one can go.",
        "The other also.",
        "We give both a rest.",
        "The others can wait.",
        "Only one tablet now.",
        "One is enough.",
        "One of them is enough.",
        "I would not carry on with these.",
        "The dosage was high.",
        # every word for a medicine that a question knows
        "Insulin only at night from now.",
        "The blood thinner can go.",
        "The inhaler can go.",
        "The antibiotic was only for five days.",
        "The cream has done the work.",
        "The spray is over.",
        "The patch can come off.",
        "The lotion is enough now.",
        "1 at night is enough.",  # as the listener may write it
    ],
)
def test_a_line_that_may_be_about_a_medicine_stands_beside_it(text):
    assert who_asks(LOSAR, TELMA, text) == ([], [])
    assert listed_after(text)


@pytest.mark.parametrize(
    "text",
    [
        "Walk daily.",
        "See me after one month.",
        "Come after one week, not two.",
        "Sleep one hour more.",
        "The itching has gone, everyone sleeps.",  # words that only hold one of them
        "Your sugar was one twenty.",
        "Your sugar was one-twenty.",
        "One puff at night.",
        "See me after 1 month.",
        "In the two weeks you slept badly.",
        "Drink a lot of water.",
        "One spoon at night.",
        "No, not at all.",
        "Coconut water is also fine.",
        "I sleep badly too.",
    ],
)
def test_a_line_that_points_at_nothing_does_not(text):
    assert not listed_after(text)


def test_the_1_of_a_timing_is_no_medicine():
    """Such a line can be asked on a row, and then it would not be listed whatever it holds."""
    points = [points_at_a_medicine(line) for line in said("1-0-1, after food.", "1 is enough.")]
    assert points == [False, True]


@pytest.mark.parametrize(
    "text",
    [
        pytest.param(text, marks=pytest.mark.xfail(strict=True, reason="known limit: " + why))
        for text, why in [
            ("All can wait for now.", "'all' alone is mostly said of something else"),
            ("That also can wait.", "'also' alone is mostly said of something else"),
            ("Nothing at night from today.", "no word points at a medicine"),
            ("Give a gap of ten days.", "no word points at a medicine"),
        ]
    ],
)
def test_known_limits(text):
    assert who_asks(LOSAR, TELMA, text) != ([], []) or listed_after(text)


@pytest.mark.parametrize("text", ["We leave it for now.", "Stop it.", "Stop the old one."])
def test_a_line_that_is_asked_already_is_not_there_again(text):
    assert who_asks(LOSAR, TELMA, text) != ([], [])
    assert not listed_after(text)


@pytest.mark.parametrize(
    "text",
    [
        # the answer has room for one name
        "Stop the blood pressure tablet. The sugar tablet also we stop.",
        "Telma AM eighty, change both.",
        "Stop Telma. Change both.",
        "Stop both.",
        "Stop them.",
        "Stop these.",
        "Reduce all the tablets.",
        "Stop that tablet too.",
        "Stop the other one.",
        "Stop the others.",
        "Stop the two tablets.",
        "Change the two tablets.",
        "Stop each of the tablets.",
        "Pause the lot for a week.",
        "Combine the two and reduce.",
        "Stop everything.",
        # each of two sentences may be about another medicine
        "Stop it. The white tablet is not needed.",
    ],
)
def test_a_line_that_can_be_about_more_than_one_is_there_although_it_is_asked(text):
    assert who_asks(LOSAR, TELMA, text) != ([], [])
    assert listed_after(text)


def test_a_line_that_the_draft_could_not_place_has_its_question_as_well():
    talk = said(LOSAR, "That white tablet at night.", "This tablet at noon.")
    picks = [Pick("medicines", (2,), "That white tablet at night.")]
    found = made([med("Losar", "fifty")], None, talk, unplaced=picks, last=True)
    assert [c.number for c in last(found).clips] == [3]


def test_a_line_on_a_row_that_asks_for_another_reason_is_there():
    """A row speaks for its own medicine only."""
    talk = (LOSAR, "Telma forty, and it is for the night.")
    assert listed(*talk) == [2]
    # asked for its strength: nobody is asked what "it" is
    assert who_asks(*talk, written={"Telma": "80 mg"})[0] == ["Telma"]
    assert listed(*talk, written={"Telma": "80 mg"}) == [2]
    mixed = "We leave it for now. Telma forty at night."
    assert listed(LOSAR, mixed) == [2]


def telma_after(text: str, dose: str | None = None, *, stopped: bool = True) -> tuple[Line, Line]:
    """Telma's row and the last question, when the draft puts line 4 on Telma."""
    third = "Stop it tomorrow." if stopped else "Walk daily."
    telma = med("Telma", "forty", at=(2, 3, 4), change="stopped" if stopped else "continued")
    paper = None if dose is None else [printed("Losar", "50 mg"), printed("Telma", dose)]
    talk = said(LOSAR, TELMA, third, text)
    found = made([med("Losar", "fifty"), telma], paper, talk, last=True)
    (row,) = [x for x in found if x.compared and x.about and x.about.name == "Telma"]
    return row, last(found)


def first_shown(row: Line) -> list[int]:
    return [c.number for c in row.clips if c.main]


@pytest.mark.parametrize(
    "text",
    [
        "The night one can go.",
        "You have had enough of it.",
        "That will be the last strip.",
        "Only one tablet now.",
    ],
)
def test_a_line_that_may_be_about_a_medicine_is_not_folded_where_a_stop_is_asked(text):
    """It has its question there, and so it is not beside the last one."""
    row, end = telma_after(text)
    assert row.needs and "change" in row.compared.why
    assert first_shown(row) == [2, 3, 4]
    assert end.clips == ()
    # one that points at nothing is folded as before
    assert first_shown(telma_after("Walk daily.")[0]) == [2, 3]


def test_it_is_folded_on_a_row_that_asks_for_another_reason_or_is_settled():
    text = "You have had enough of it."
    strength, end = telma_after(text, "80 mg", stopped=False)
    assert strength.needs and not {"change", "doubt", "other_line"} & set(strength.compared.why)
    assert (first_shown(strength), [c.number for c in end.clips]) == ([2], [4])
    settled, end = telma_after(text, "40 mg", stopped=False)
    assert not settled.needs
    assert (first_shown(settled), [c.number for c in end.clips]) == ([2], [4])


def test_a_stop_that_was_said_long_after_the_medicine_is_there():
    talk = (LOSAR, "Walk daily.", "Sleep well.", "Drink water.", "Come on Monday.")
    old = "Stop the old one. Telma forty at night."
    assert listed(*talk, old) == [6]


def test_only_clear_lines_from_the_first_medicine_on_are_there():
    talk = ("I take it daily.", LOSAR, "The strips are in the bag.", "You have had enough of it.")
    assert listed(*talk) == [3, 4]
    assert listed(*talk, unheard=(4,)) == [3]  # it is among the doubted lines
    assert listed(LOSAR, TELMA) == []


def test_without_a_name_they_start_with_the_first_word_for_a_medicine():
    talk = said("Have you had it long?", "This tablet was strong.", "You have had enough of it.")
    assert [c.number for c in last(made([], None, talk, last=True)).clips] == [2, 3]
    # only the prescription has a medicine: nobody spoke of one
    talk = said("Have you had it long?", "You have had enough of it.")
    assert last(made([], [printed("Telma", "40 mg")], talk, last=True)).clips == ()


def test_they_are_played_like_every_line_in_the_order_they_were_said():
    found = visit(LOSAR, "You have had enough of it.", TELMA, "The other also.", last=True)
    (one, two) = last(found).clips
    assert [(c.number, c.words, c.heard) for c in (one, two)] == [
        (2, "You have had enough of it.", True),
        (4, "The other also.", True),
    ]
    assert one.start < one.end <= two.end


@pytest.mark.parametrize(
    ("text", "doses"),
    [
        ("Stop it.", ()),
        ("Stop both.", ()),
        ("We leave it for now.", ()),
        ("Stop the old one.", ()),
        # on the row that asks for its strength, or with a question of its own: with the paper
        ("We change it to Pan forty.", ("forty",)),
    ],
)
def test_an_answer_never_changes_which_lines_are_there(text, doses):
    medicines = [med("Losar", "fifty"), med("Telma", "forty", at=(2,)), med("Pan", *doses, at=(3,))]
    talk = said(LOSAR, TELMA, text, "You have had enough of it.")
    papers = [
        None,
        *([printed(*x)] for x in (("Telma", "40 mg"), ("Losar", "50 mg"), ("Pan", "40 mg"))),
        [printed("Pan", "80 mg")],
    ]

    def look(paper, stored) -> list[Line]:
        return answered(made(medicines, paper, talk, stored=stored, last=True), stored)

    fresh = [last(look(paper, {})).clips for paper in papers]
    for paper in papers:
        for n, line in enumerate(look(paper, {})):
            for choice in line.choices:
                text_ = {"typed": "Pan", "stopped": "Losar"}.get(choice.choice, choice.name)
                if line.part == "medicine" and choice.choice == "stopped":
                    text_ = None
                given = answer_for(line, choice.choice, text_, choice.dose, DAY)
                stored = record(look(paper, {}), {}, line, given)
                back = take_back(look(paper, stored), stored, look(paper, stored)[n])
                for entries in (stored, back):
                    now = [last(look(other, entries)).clips for other in papers]
                    assert now == fresh, (paper, line, choice)


def test_another_paper_can_bring_a_line_up_and_that_opens_the_question():
    """With Telma 40 on the paper its row is settled, and the line has a question of its own. With
    80 the row asks which strength it is, and nobody asks what is changed."""
    medicines = [med("Losar", "fifty"), med("Telma", "forty", at=(2,))]
    talk = said(LOSAR, "We change it to Telma forty.")

    def look(dose, stored) -> Line:
        found = made(medicines, [printed("Telma", dose)], talk, stored=stored, last=True)
        return last(answered(found, stored))

    assert ([*look("40 mg", {}).clips], len(look("80 mg", {}).clips)) == ([], 1)
    stored = nothing(look("40 mg", {}), {})
    assert look("80 mg", stored).answer is None
    assert look("40 mg", stored).answer == Answer("nothing")
    stored = nothing(look("80 mg", stored), stored)
    assert [look(dose, stored).answer for dose in ("80 mg", "40 mg")] == [Answer("nothing")] * 2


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
