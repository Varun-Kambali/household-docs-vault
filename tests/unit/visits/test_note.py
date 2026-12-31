"""The lines of a visit that a person checks: what each offers, which must be answered, and that an
answer belongs to exactly what was shown (ADR 0045). The visits are made up."""

import json
import random
from collections.abc import Iterator, Sequence
from dataclasses import dataclass, replace
from datetime import date
from itertools import chain, combinations, product

import pytest

from household_vault.db import StoredLine
from household_vault.schemas.medical import Medicine
from household_vault.visits.draft import Dose, Draft, Pick, SpokenMedicine, draft, to_data
from household_vault.visits.hear import Sentence
from household_vault.visits.note import (
    SETTLED,
    Answer,
    Before,
    Choice,
    Line,
    NotAChoice,
    Printed,
    Said,
    added_line,
    answer_for,
    answered,
    forget,
    gaps,
    lines,
    nowhere,
    own_names,
    read_draft,
    record,
    settle,
    settled_from,
    settled_to_data,
    take_back,
    understood,
    without_words,
)

DAY = date(2026, 11, 18)


def said(*texts: str, unheard: tuple[int, ...] = ()) -> list[Sentence]:
    return [Sentence(n, n * 2.0, n * 2.0 + 2, t, n not in unheard) for n, t in enumerate(texts, 1)]


def med(name, *doses, at=(1,), change="continued", doubt=False, timing=None):
    return SpokenMedicine(
        name, tuple(Dose(d, at[0], doubt) for d in doses), timing, None, change, change, at
    )


def printed(name, dose=None, **more):
    return Medicine(name=name, dose=dose, **more)


def made(
    medicines=(),
    paper=None,
    sentences=(),
    picks=(),
    unplaced=(),
    failed=(),
    same_day=True,
    own=(),
    day=DAY,
    stored=None,
    last=False,
) -> list[Line]:
    """The lines, with the last question only when it is asked for: test_last.py is about that."""
    draft = Draft(list(picks), list(medicines), list(unplaced), tuple(failed))
    found = lines(
        draft,
        paper,
        sentences=sentences,
        same_day=same_day,
        day=day,
        own=own,
        stored=stored or {},
    )
    return [x for x in found if last or x.part != "last"]


def only(found: list[Line], part: str) -> list[Line]:
    return [x for x in found if x.part == part]


def ids(line: Line) -> list[str]:
    return [c.choice for c in line.choices]


def left(found: list[Line]) -> int:
    return sum(x.needs and x.answer is None for x in found)


def drafted(name: str, dose: str, paper: str, *talk: str) -> list[Line]:
    """The lines when only "Take <name> <dose>" was found and the paper agrees with it."""
    sentences = said(f"Take {name} {dose} at night.", *talk)
    answer = {"name": name, "doses": [dose], "timing": None, "duration": None}
    answer |= {"change": "new", "sentences": [1]}
    found = draft(
        sentences,
        lambda system, user, schema: {"found": [answer] if schema["title"] == "medicines" else []},
    )
    return answered(
        made(found.medicines, [printed(name, paper)], sentences, unplaced=found.unplaced), {}
    )


def test_the_stored_form_of_a_draft_is_read_back():
    draft = Draft(
        [Pick("tests", (1,), "TSH")],
        [med("Telma", "forty", timing="in the morning")],
        [Pick("medicines", (2,), "and the other one")],
        ("reason",),
    )
    assert read_draft(to_data(draft)) == draft


@pytest.mark.parametrize(
    ("name", "dose", "paper", "line"),
    [
        ("Pregabalin", "seventy five", "75 mg", "We go up to one fifty over sixty days."),
        ("Ecosprin", "seventy five", "75 mg", "For you I prefer one fifty over seventy five."),
        ("Ecosprin", "seventy five", "75 mg", "No, one fifty over seventy five."),
        ("Thyronorm", "seventy five", "75 mcg", "I would go with hundred over seventy five now."),
        ("Lamotrigine", "fifty", "50 mg", "Increase it to 100 over 45 days."),
        ("Seroflo", "250", "250", "From now 100 over 50, two puffs."),
        ("Seroflo", "250", "250", "With this reading I want 100 over 50."),
        ("Seroflo", "250", "250", "From now nothing above 100 over 50."),
        ("Seroflo", "250", "250", "We go one step below 100 over 50."),
        ("Seroflo", "250", "250", "Keep it under 200 over 50."),
        ("Seroflo", "250", "250", "With this reading 100 over 50 from now."),
        ("Metoprolol", "fifty", "50 mg", "For the pressure we go to hundred over sixty."),
        (
            *("Metoprolol", "fifty", "50 mg"),
            "For the pressure now hundred over seventy five at night.",
        ),
        (
            *("Ecosprin", "seventy five", "75 mg"),
            "Your pressure is high so Ecosprin goes to one fifty over seventy five.",
        ),
        ("Telma", "forty", "40 mg", "Morning and night are two different doses."),
    ],
)
def test_a_new_strength_that_the_draft_missed_never_settles_by_itself(name, dose, paper, line):
    assert left(drafted(name, dose, paper, line)) > 0


def test_nor_when_it_is_said_far_from_the_name():
    talk = ["With water.", "After dinner.", "No driving."]
    talk.append("We increase it to one fifty over sixty days.")
    assert left(drafted("Pregabalin", "seventy five", "75 mg", *talk)) > 0


@pytest.mark.parametrize(
    "line",
    [
        "Aim for below 130 over 80.",
        "Your BP is 150 over 90.",
        "Your BP today is still 150 over 90.",
        "The pressure is around 130 over 80.",
    ],
)
def test_a_pressure_asks_nothing_about_a_medicine(line):
    assert left(drafted("Telma", "forty", "40 mg", line)) == 0


def test_a_row_that_agrees_needs_nothing_and_gets_the_paper():
    found = made(
        [med("Telma", "forty")], [printed("Telma", "40 mg")], said("Continue Telma forty.")
    )
    (row,) = answered(found, {})
    assert (row.needs, row.answer) == (False, Answer("paper", "Telma", "40 mg"))
    assert ids(row) == ["paper", "stopped", "mentioned", "typed", "ask"]  # it can still be opened


def test_both_strengths_are_shown_and_asked():  # S22
    found = made(
        [med("Telma", "eighty")], [printed("Telma", "40 mg")], said("Take Telma eighty now.")
    )
    (row,) = answered(found, {})
    assert row.needs and row.answer is None
    assert [(c.choice, c.name, c.dose) for c in row.choices[:2]] == [
        ("paper", "Telma", "40 mg"),
        ("heard", "Telma", "eighty"),
    ]


def test_two_strengths_said_are_two_answers():  # S17
    found = made([med("Telma", "forty", "eighty")], None, said("Telma forty. No, make it eighty."))
    (row,) = found
    assert [(c.choice, c.dose) for c in row.choices[:2]] == [
        ("heard", "forty"),
        ("heard", "eighty"),
    ]
    assert answer_for(row, "heard", None, "eighty", DAY) == Answer("heard", "Telma", "eighty")
    with pytest.raises(NotAChoice):
        answer_for(row, "heard", None, None, DAY)
    with pytest.raises(NotAChoice):
        answer_for(row, "heard", None, "sixty", DAY)


def test_every_medicine_is_asked_without_a_prescription():  # S25
    found = made(
        [med("Telma", "forty"), med("Dolo", at=(2,))],
        None,
        said("Telma forty daily.", "Dolo if there is pain."),
    )
    assert [x.needs for x in found] == [True, True]
    assert ids(found[0]) == ["heard", "stopped", "mentioned", "typed", "not_medicine", "ask"]
    assert found[1].choices[0].dose is None


def test_only_paper_row_says_the_name_was_not_heard():
    found = made([], [printed("Ecosprin", "75 mg")], said("Keep walking every day."))
    (row,) = found
    assert row.compared.state == "only_paper"
    assert (row.needs, row.clips, left(answered(found, {}))) == (False, (), 0)
    # nobody asks about it, and a person can still say what the doctor did with it
    assert row.choices == (
        Choice("paper", "Ecosprin", "75 mg"),
        Choice("stopped"),
        Choice("ask"),
    )


def test_a_printed_name_that_a_line_seems_to_say_is_asked():
    found = made([], [printed("Ecosprin", "75 mg")], said("Stop the Ecosprin from today."))
    (row,) = found
    assert row.compared.state == "close" and row.needs
    assert ids(row) == ["paper", "stopped", "mentioned", "typed", "ask"]


def test_a_stop_is_always_asked_and_the_heard_word_stands_first():
    for change, first in (("stopped", "stopped"), ("mentioned", "mentioned")):
        found = made(
            [med("Telma", "forty", change=change)],
            [printed("Telma", "40 mg")],
            said("Telma forty, that one."),
        )
        (row,) = found
        assert row.needs and ids(row)[0] == first
        assert "heard" not in ids(row)  # the same fact as the paper's


def test_a_stop_stands_beside_what_replaces_it():
    found = made(
        [
            med("Telma", "forty", change="stopped", at=(1,)),
            med("Dolo", "650", at=(4,)),
            med("Amlong", "5", change="new", at=(2,)),
        ],
        None,
        said("Stop Telma forty.", "Start Amlong five.", "Walk daily.", "Dolo 650."),
    )
    assert [x.compared.heard.name for x in found] == ["Telma", "Amlong", "Dolo"]
    assert [x.beside for x in found] == [None, found[0].key, None]


def test_the_strengths_of_one_name_stand_together():
    found = made(
        [med("Telma", "forty"), med("Dolo", at=(2,)), med("Telma", "eighty", at=(3,))],
        None,
        said("Telma forty.", "Dolo.", "Telma eighty."),
    )
    assert [x.compared.heard.name for x in found] == ["Telma", "Telma", "Dolo"]
    assert found[1].beside == found[0].key


def test_an_answer_belongs_to_what_was_shown():
    sentences = said("Take Telma eighty now.")
    heard = [med("Telma", "eighty")]
    (before,) = made(heard, [printed("Telma", "40 mg")], sentences)
    stored = record([before], {}, before, Answer("paper", "Telma", "40 mg"))
    (again,) = made(heard, [printed("Telma", "40 mg")], sentences)
    assert answered([again], stored)[0].answer is not None
    for paper, day in (([printed("Telma", "20 mg")], True), ([printed("Telma", "40 mg")], False)):
        (after,) = made(heard, paper, sentences, same_day=day)
        assert after.key != before.key
        assert answered([after], stored)[0].answer is None
    (timed,) = made(heard, [printed("Telma", "40 mg", timing="1-0-1")], sentences)
    assert timed.key != before.key


def test_two_rows_that_look_alike_still_have_their_own_keys():
    found = made([], [printed("Ecosprin", "75 mg")] * 2, said("Walk daily."))
    assert found[0].key != found[1].key


def test_said_and_printed_timing_are_both_shown():
    found = made(
        [med("Telma", "forty", timing="at night")],
        [printed("Telma", "40 mg", timing="1-0-0")],
        said("Telma forty at night."),
    )
    (row,) = found
    assert (row.compared.heard.timing, row.compared.paper.timing) == ("at night", "1-0-0")


def test_a_missing_part_marks_the_rows_as_not_all_read():
    found = made(
        [med("Telma", "forty")],
        [printed("Telma", "40 mg")],
        said("Telma forty."),
        failed=("names",),
    )
    assert found[0].needs and "not_all_read" in found[0].compared.why


def test_an_unplaced_line_needs_an_answer():
    found = made(
        [], None, said("and the other one."), unplaced=[Pick("medicines", (1,), "the other one")]
    )
    (row,) = found
    assert row.needs and ids(row) == ["nothing", "stopped", "typed", "ask"]
    assert row.words == "and the other one."


@pytest.mark.parametrize(
    "text",
    [
        "then half of 500 mg.",
        "take forty at night.",
        "the telmaa goes on.",
        "it is 130 over 80.",
        "the pressure is one fifty over seventy five mg.",
    ],
)
def test_a_medicine_in_a_doubted_line_is_asked(text):
    found = made([], None, said(text, unheard=(1,)), own=["Telma"])
    (row,) = found
    assert (row.part, row.needs, ids(row)) == (
        "doubted",
        True,
        ["nothing", "stopped", "typed", "ask"],
    )
    assert answer_for(row, "typed", "Dolo", "500", DAY) == Answer("typed", "Dolo", "500")


def test_a_doubted_line_that_names_a_printed_medicine_is_asked():
    found = made([], [printed("Ecosprin")], said("Ecosprin goes on.", unheard=(1,)))
    assert only(found, "doubted")[0].needs


@pytest.mark.parametrize(
    ("medicines", "paper"),
    [([med("Ecosprin", "seventy five")], None), ([], [printed("Ecosprin", "75 mg")])],
)
def test_a_doubted_pressure_with_the_strength_of_a_medicine_is_asked(medicines, paper):
    talk = said("Take Ecosprin seventy five.", "the pressure is 150 over 75.", unheard=(2,))
    assert only(made(medicines, paper, talk), "doubted")[0].needs


def test_other_doubted_lines_are_shown_and_need_nothing():
    talk = said("come after 10 days.", "okay then.", "the BP is 130 over 80.", unheard=(1, 2, 3))
    found = made([], None, talk, own=["Telma"])
    assert [(x.part, x.needs, x.choices) for x in found] == [("doubted", False, ())] * 3
    assert [x.clips[0].heard for x in found] == [False, False, False]


@pytest.mark.parametrize(
    "text",
    [
        # neither the name nor the strength was understood
        "so the 2.4 tablet for the itching, only at bedtime.",
        "this tablet after food.",
        "two capsules, maybe.",
        "the syrup was over.",
        "one injection in the arm.",
        "drops for the ear.",
        "the tab at night.",
        "two tabs.",
        "the pill after food.",
        "those pills.",
        "insulin before food.",
        "one drop at night.",
        "put a drop in the left eye.",
        "the ear drop.",
        "a nose drop, morning and night.",
        "so many milligrams.",
        "ten ml of that.",
    ],
)
def test_a_doubted_line_with_a_form_of_medicine_is_asked(text):
    """It never lies among the lines that may only be noise: those that need nothing."""
    (row,) = made([], None, said(text, unheard=(1,)))
    assert (row.part, row.needs) == ("doubted", True)
    assert ids(row) == ["nothing", "stopped", "typed", "ask"]


@pytest.mark.parametrize("text", ["drop her at school.", "there is a drop in the pressure."])
def test_a_doubted_line_with_another_drop_is_only_shown(text):
    (row,) = made([], None, said(text, unheard=(1,)))
    assert (row.part, row.needs) == ("doubted", False)


@pytest.mark.parametrize(
    "name",
    [{"medicines": [med("Glycomet")]}, {"paper": [printed("Glycomet")]}, {"own": ["Glycomet"]}],
)
def test_a_doubted_line_that_names_any_known_medicine_is_asked(name):
    talk = said("Something else.", "so the glycomet and the rest.", unheard=(2,))
    assert only(made(**name, sentences=talk), "doubted")[0].needs


def test_a_clip_goes_on_for_half_a_second():
    (row,) = made([], None, said("Telma.", unheard=(1,)))
    assert (row.clips[0].start, row.clips[0].end) == (2.0, 4.5)


def test_an_unticked_finding_needs_no_answer():
    picks = [Pick("findings", (1,), "pressure is high"), Pick("reason", (1,), "headache")]
    found = made(sentences=said("Headache, pressure is high."), picks=picks)
    assert [(x.part, ids(x), x.needs) for x in found] == [
        ("reason", ["keep"], False),
        ("finding", ["keep"], False),
    ]
    assert left(answered(found, {})) == 0


def test_lines_come_in_the_order_of_the_note_and_hospital_is_no_line():
    picks = [
        Pick("reason", (1,), "headache"),
        Pick("next_visit", (1,), "after two weeks"),
        Pick("tests", (1,), "TSH"),
        Pick("hospital", (1,), "City Clinic"),
    ]
    found = made(
        [med("Dolo")],
        None,
        said("Dolo, TSH, come after two weeks.", "maybe 5 mg.", unheard=(2,)),
        picks=picks,
        unplaced=[Pick("medicines", (1,), "x")],
    )
    assert [x.part for x in found] == [
        "medicine",
        "unplaced",
        "doubted",
        "test",
        "next_visit",
        "reason",
    ]


def test_keeping_one_next_visit_drops_the_other():
    picks = [
        Pick("next_visit", (1,), "after two weeks"),
        Pick("next_visit", (2,), "Saturday morning"),
    ]
    found = made(sentences=said("Come after two weeks.", "Saturday morning."), picks=picks)
    first, second = found
    assert first.day == date(2026, 12, 2) and first.needs and second.needs
    assert left(answered(found, {})) == 2
    stored = record(found, {}, first, Answer("keep"))
    assert [x.answer for x in answered(found, stored)] == [Answer("keep"), Answer("drop")]
    stored = record(found, stored, second, Answer("keep"))
    assert [x.answer for x in answered(found, stored)] == [Answer("drop"), Answer("keep")]
    stored.pop(second.key)
    assert [x.answer for x in answered(found, stored)] == [None, None]


def test_a_next_visit_is_typed_as_a_date():
    (row,) = made(
        sentences=said("Come next month."), picks=[Pick("next_visit", (1,), "next month")]
    )
    assert row.day is None
    assert answer_for(row, "typed", "2026-12-18", None, DAY) == Answer("typed", "2026-12-18")
    for wrong in ("soon", "2026-11-01", "", None):
        with pytest.raises(NotAChoice):
            answer_for(row, "typed", wrong, None, DAY)


def test_a_typed_answer_needs_a_name_and_masks_a_card_number():
    (row,) = made([med("Dolo")], None, said("Dolo."))
    with pytest.raises(NotAChoice):
        answer_for(row, "typed", "  ", None, DAY)
    typed = answer_for(row, "typed", " Dolo 4111 1111 1111 1111 ", " 650 ", DAY)
    assert "4111 1111 1111" not in typed.text and typed.dose == "650"
    for wrong in (
        ("keep", None, None),
        ("paper", None, None),
        ("ask", None, "650"),
        ("mentioned", "Dolo", None),
    ):
        with pytest.raises(NotAChoice):
            answer_for(row, *wrong, DAY)


def test_ask_counts_as_answered_and_is_no_medicine():
    found = made([med("Dolo")], None, said("Dolo."))
    stored = record(found, {}, found[0], answer_for(found[0], "ask", None, None, DAY))
    done = answered(found, stored)
    assert left(done) == 0
    assert done[0].answer == Answer("ask", None, None)


def test_gaps_are_shown_where_nothing_was_written():
    sentences = [
        Sentence(1, 0.0, 4.0, "Any fever?", True),
        Sentence(2, 5.2, 8.0, "Good.", True),  # 1.2 s after a question
        Sentence(3, 9.5, 10.0, "Okay.", True),  # 1.5 s after no question
        Sentence(4, 17.0, 18.0, "Bye.", True),
    ]
    found = gaps(sentences, [(11.0, 16.0)])
    assert [(g.kind, g.start, g.end) for g in found] == [
        ("nothing_written", 4.0, 5.2),
        ("nobody", 11.0, 16.0),
    ]
    assert [(g.kind, g.start, g.end) for g in gaps(sentences[3:], [])] == [
        ("nothing_written", 0.0, 17.0)
    ]


def test_only_a_medicine_takes_a_typed_strength():
    picks = [Pick("tests", (1,), "TSH"), Pick("next_visit", (1,), "next month")]
    found = made(sentences=said("TSH, and come next month."), picks=picks)
    for line, text in zip(found, ("TSH", "2026-12-18"), strict=True):
        with pytest.raises(NotAChoice):
            answer_for(line, "typed", text, "5 mg", DAY)


def test_a_typed_day_is_kept_in_one_form():
    (row,) = made(
        sentences=said("Come next month."), picks=[Pick("next_visit", (1,), "next month")]
    )
    assert answer_for(row, "typed", "20261218", None, DAY).text == "2026-12-18"


# -- the place of a printed medicine on the prescription -------------------------------------------


def box(idx: int, text: str, top: float, x: float = 0.1, page: int = 0) -> StoredLine:
    return StoredLine(page, idx, text, (x, top, x + 0.3, top + 0.02))


def placed(medicines, *boxes, **more) -> list[Line]:
    draft = Draft([], list(more.get("heard", [])), [])
    found = lines(
        draft, medicines, sentences=more.get("sentences", []), same_day=True, day=DAY, printed=boxes
    )
    return found[:-1]  # without the last question


def at(found: list[Line]) -> list[tuple[float, ...] | None]:
    """Page, top, bottom, left and right of each line's place."""
    return [
        None
        if x.place is None
        else tuple(
            round(n, 4)
            for n in (x.place.page, x.place.top, x.place.bottom, x.place.left, x.place.right)
        )
        for x in found
    ]


def test_a_printed_medicine_has_its_place_on_the_page():
    found = placed(
        [printed("Ecosprin", "75 mg")],
        box(0, "City Clinic", 0.1),
        box(1, "Tab. Ecosprin", 0.40, x=0.2),
        box(2, "75 mg at night", 0.405, x=0.55),
        box(3, "Walk daily", 0.43, x=0.0),
        box(4, "1.", 0.40, x=0.05),  # to the left, but it holds a number
        StoredLine(0, 5, "Signature", (0.9, 0.2, 1.0, 0.9)),  # a tall box beside the rows
    )
    assert at(found) == [(1, 0.40, 0.425, 0.2, 0.85)]


def test_two_rows_of_one_name_get_their_own_place():
    rows = [printed("Telma", "40 mg"), printed("Telma", "80 mg")]
    found = placed(
        rows,
        box(0, "Telma", 0.3),
        box(1, "40 mg", 0.3, x=0.5),
        box(2, "Telma 80mg", 0.5, page=1),
        box(3, "Continue Telma", 0.7),
    )
    assert at(found) == [(1, 0.3, 0.32, 0.1, 0.8), (2, 0.5, 0.52, 0.1, 0.4)]


@pytest.mark.parametrize(
    ("rows", "texts"),
    [
        ([printed("Telma", "40 mg")], ["Amlong 5 mg"]),  # not found
        ([printed("Telma", "40 mg")], ["Telma 40 mg", "Telma 40 mg"]),  # two are possible
        ([printed("Telma")], ["Telma in the morning", "Telma at night"]),
        # the other row of the name was not read: its line is no guess
        ([printed("Telma", "40 mg"), printed("Telma", "80 mg")], ["Telma 80 mg"]),
        ([printed("Telma", "40 mg"), printed("Telma", "40 mg")], ["Telma 40 mg"]),
        ([printed("Telma", "40 mg"), printed("Telma H", "40 mg")], ["Telma H 40 mg"]),
        ([printed(None, "40 mg")], ["40 mg"]),
    ],
)
def test_a_name_that_is_not_found_has_no_place(rows, texts):
    found = placed(rows, *(box(n, text, 0.2 + n / 10) for n, text in enumerate(texts)))
    assert at(found)[0] is None


def test_the_place_is_not_in_the_key():
    rows = [printed("Telma", "40 mg")]
    more = {"heard": [med("Telma", "eighty")], "sentences": said("Take Telma eighty now.")}
    (without,) = placed(rows, **more)
    (with_it,) = placed(rows, box(0, "Telma 40 mg", 0.2), **more)
    assert with_it.place is not None and without.place is None
    assert with_it.key == without.key


# -- an answer given before the prescription came -------------------------------------------------

TELMA = said("Continue Telma forty.")


STOPPED = Before("stopped", None, "forty", "Telma")


def telma(paper=None, **more) -> list[Line]:
    return made([med("Telma", "forty")], paper, TELMA, **more)


@pytest.mark.parametrize(
    ("choice", "text", "dose", "shown"),
    [
        ("stopped", None, None, "forty"),
        ("ask", None, None, "forty"),
        ("not_medicine", None, None, "forty"),
        ("typed", "Telma H", "40", "40"),
        ("typed", "Telma", None, None),
    ],
)
def test_an_answer_from_before_the_paper_is_not_dropped_for_the_papers(choice, text, dose, shown):
    before = telma()
    stored = record(before, {}, before[0], answer_for(before[0], choice, text, dose, DAY))
    (row,) = answered(telma([printed("Telma", "40 mg")]), stored)
    assert row.compared is not None and row.compared.state == "same"
    assert (row.needs, row.answer) == (True, None)
    assert row.before == Before(choice, text, shown, "Telma")  # shown, never applied


@pytest.mark.parametrize(
    ("choice", "text", "dose"), [("heard", None, "forty"), ("typed", "telma", "40")]
)
def test_even_an_answer_with_the_papers_own_fact_leaves_the_row_open(choice, text, dose):
    before = telma()
    given = answer_for(before[0], choice, text, dose, DAY)
    stored = record(before, {}, before[0], given)
    (row,) = answered(telma([printed("Telma", "40 mg")]), stored)
    assert (row.needs, row.answer) == (True, None)
    assert row.before == Before(given.choice, given.text, given.dose, "Telma")


def test_an_answer_to_an_older_paper_that_was_taken_away_again_is_asked_again():
    older = telma([printed("Telma", "20 mg")], same_day=False)
    stored = record(older, {}, older[0], answer_for(older[0], "paper", None, None, DAY))
    (row,) = answered(telma([printed("Telma", "40 mg")]), stored)
    assert (row.needs, row.answer, row.before) == (
        True,
        None,
        Before("paper", "Telma", "20 mg", "Telma"),
    )


def test_an_earlier_answer_is_shown_on_any_row_that_is_open_again():
    before = telma()
    stored = record(before, {}, before[0], answer_for(before[0], "stopped", None, None, DAY))
    (row,) = answered(telma([printed("Telma", "80 mg")]), stored)
    assert (row.needs, row.answer, row.before) == (True, None, STOPPED)
    again = record([row], stored, row, answer_for(row, "paper", None, None, DAY))
    assert len(again) == 1  # the older answer has been seen and replaced
    (row,) = answered(telma(), again)
    assert row.before == Before("paper", "Telma", "80 mg", "Telma")


def test_nobody_answered_so_there_is_nothing_from_before():
    for found in (telma(), telma([printed("Telma", "40 mg")]), telma([printed("Telma", "80 mg")])):
        assert [x.before for x in answered(found, {})] == [None]


def test_an_answer_about_two_strengths_has_its_own_line_when_the_paper_splits_them():
    talk = said("Telma forty and Telma eighty.")
    both = med("Telma", "forty", "eighty")
    before = made([both], None, talk)
    stored = record(before, {}, before[0], answer_for(before[0], "stopped", None, None, DAY))
    paper = [printed("Telma", "40 mg"), printed("Telma", "80 mg")]
    one, other, kept = answered(made([both], paper, talk, stored=stored), stored)
    assert [(x.needs, x.answer, x.before) for x in (one, other)] == [(True, None, None)] * 2
    assert (kept.part, kept.needs) == ("unplaced", True)
    assert kept.before == Before("stopped", None, None, "Telma")  # nobody knows which strength


# -- what a confirmed visit keeps ------------------------------------------------------------------


def test_the_settled_lines_hold_what_was_shown_and_who_settled_it():
    talk = said(
        "Continue Telma forty at night.", "Stop the Dolo.", "Come back after two weeks.", "Walk."
    )
    found = made(
        [
            med("Telma", "forty", timing="at night"),
            med("Dolo", at=(2,), change="stopped", timing="if there is pain"),
        ],
        [printed("Telma", "40 mg", timing="0-0-1", duration="30 days")],
        talk,
        picks=[
            Pick("next_visit", (3,), "after two weeks"),
            Pick("findings", (4,), "Walk"),
        ],
    )
    dolo = found[1]
    stored = record(found, {}, dolo, answer_for(dolo, "stopped", None, None, DAY))
    visit = next(x for x in found if x.part == "next_visit")
    stored = record(found, stored, visit, answer_for(visit, "keep", None, None, DAY))
    telma_, dolo_, visit_ = settle(answered(found, stored), stored)
    assert (telma_.choice, telma_.name, telma_.dose, telma_.by_person) == (
        "paper",
        "Telma",
        "40 mg",
        False,
    )
    assert (telma_.timing, telma_.duration) == ("0-0-1", "30 days")
    assert telma_.paper == Printed("Telma", "40 mg", "0-0-1", "30 days")
    assert telma_.heard == Said("Telma", ("forty",), "at night", None, "continued")
    assert (dolo_.choice, dolo_.name, dolo_.dose, dolo_.by_person) == (
        "stopped",
        "Dolo",
        None,
        True,
    )
    assert (dolo_.timing, dolo_.paper) == (None, None)
    assert dolo_.heard == Said("Dolo", (), "if there is pain", None, "stopped")
    assert [(c.number, c.words) for c in dolo_.clips] == [(2, "Stop the Dolo.")]
    assert (visit_.part, visit_.words, visit_.day) == (
        "next_visit",
        "after two weeks",
        date(2026, 12, 2),
    )
    # the finding nobody ticked is not kept
    assert settled_from(settled_to_data([telma_, dolo_, visit_])) == [telma_, dolo_, visit_]


def test_a_typed_day_is_the_day_that_is_kept():
    found = made(sentences=said("Come back."), picks=[Pick("next_visit", (1,), "Come back")])
    stored = record(found, {}, found[0], answer_for(found[0], "typed", "2026-12-18", None, DAY))
    (kept,) = settle(answered(found, stored), stored)
    assert (kept.choice, kept.day, kept.by_person) == ("typed", date(2026, 12, 18), True)


def test_settled_lines_of_another_form_are_not_read():
    with pytest.raises(ValueError):
        settled_from({"version": 0, "lines": []})


# -- the band never shows another medicine's row ---------------------------------------------------


@pytest.mark.parametrize(
    ("medicine", "texts"),
    [
        # a tilted photo: the strengths' column sits one row higher than the names'
        (("Telma", "40 mg"), [("Telma", 0.30, 0.1), ("5 mg", 0.30, 0.6)]),
        # the row was read as "T.", the name stands in the advice with another strength
        (("Telma", "40 mg"), [("T. 40 mg 1-0-0", 0.3, 0.1), ("Stop Telma 20 mg", 0.7, 0.1)]),
        # another medicine's name, not in the list
        (("Telma", "40 mg"), [("Telma H 80 mg", 0.3, 0.1)]),
        (("Glycomet", "500 mg"), [("Glycomel GP 2", 0.3, 0.1)]),
    ],
)
def test_a_line_without_the_rows_strength_is_no_place(medicine, texts):
    boxes = [box(n, text, top, x=x) for n, (text, top, x) in enumerate(texts)]
    assert at(placed([printed(*medicine)], *boxes)) == [None]


def test_two_medicines_side_by_side_each_have_their_own_band():
    found = placed(
        [printed("Telma", "40 mg"), printed("Amlong", "5 mg")],
        box(0, "Telma 40 mg", 0.3, x=0.05),
        box(1, "Amlong 5 mg", 0.3, x=0.6),
    )
    assert at(found) == [(1, 0.3, 0.32, 0.05, 0.35), (1, 0.3, 0.32, 0.6, 0.9)]


# -- a stop can be said of any line ----------------------------------------------------------------


@pytest.mark.parametrize("part", ["unplaced", "doubted"])
def test_a_stop_on_a_line_that_is_no_row_takes_the_name(part):
    talk = said("Stop the Ecosprin from today.", unheard=(1,) if part == "doubted" else ())
    picks = [Pick("medicines", (1,), "x")] if part == "unplaced" else []
    (line,) = only(made([], None, talk, unplaced=picks, own=["Ecosprin"]), part)
    assert "stopped" in ids(line)
    with pytest.raises(NotAChoice):
        answer_for(line, "stopped", None, None, DAY)
    given = answer_for(line, "stopped", "Ecosprin", None, DAY)
    assert given == Answer("stopped", "Ecosprin")
    number = "4111 1111 1111 1111"  # the usual test number
    assert answer_for(line, "stopped", "Ecosprin", "75", DAY) == Answer("stopped", "Ecosprin", "75")
    assert number not in str(answer_for(line, "stopped", "Ecosprin", number, DAY).dose)
    stored = record([line], {}, line, given)
    (kept,) = settle(answered([line], stored), stored)
    assert (kept.part, kept.choice, kept.name) == (part, "stopped", "Ecosprin")


def test_a_stopped_row_can_say_what_the_name_really_was():
    found = made([med("Echo spring", change="stopped")], None, said("Stop the Echo spring."))
    (row,) = found
    assert answer_for(row, "stopped", None, None, DAY) == Answer("stopped")
    given = answer_for(row, "stopped", "Ecosprin", None, DAY)
    stored = record(found, {}, row, given)
    (kept,) = settle(answered(found, stored), stored)
    assert (kept.choice, kept.name, kept.heard and kept.heard.doses) == ("stopped", "Ecosprin", ())
    assert answer_for(row, "stopped", "Ecosprin", "75", DAY) == Answer("stopped", "Ecosprin", "75")


# -- when the medicines could not be read ----------------------------------------------------------


@pytest.mark.parametrize("failed", [("medicines",), ("names",), ("medicines", "names")])
def test_a_visit_whose_medicines_were_not_read_has_a_line_to_answer(failed):
    found = made([], None, said("Take Zyxadrine eighty."), failed=failed)
    (line,) = only(found, "missing")
    assert (line.needs, ids(line), line.clips) == (True, ["nothing", "ask"], ())
    stored = record(found, {}, line, answer_for(line, "nothing", None, None, DAY))
    assert left(answered(found, stored)) == 0


def test_no_such_line_when_another_part_failed():
    assert only(made([], None, said("Hello."), failed=("reason",)), "missing") == []


# -- a stop that would otherwise not be asked ------------------------------------------------------


def test_a_clear_line_that_names_a_medicine_and_is_nowhere_is_asked():
    talk = said("Stop the Telma from today.", "Take Amlong five at night.")
    found = made(
        [med("Amlong", "five", at=(2,), change="new")],
        [printed("Amlong", "5 mg")],
        talk,
        own=["Telma", "Amlong"],
    )
    (line,) = only(found, "unplaced")
    assert (line.needs, line.words) == (True, "Stop the Telma from today.")
    assert ids(line) == ["nothing", "stopped", "typed", "ask"]


def test_a_medicine_named_only_in_a_finding_is_asked_too():
    found = made(
        [],
        None,
        said("The Telma can be stopped."),
        picks=[Pick("findings", (1,), "Telma can be stopped")],
        own=["Telma"],
    )
    assert [(x.part, x.needs) for x in found] == [("unplaced", True), ("finding", False)]


def test_a_line_already_in_a_row_or_unplaced_is_not_asked_twice():
    talk = said("Continue Telma forty.", "Telma, the other one.")
    found = made(
        [med("Telma", "forty")],
        None,
        talk,
        unplaced=[Pick("medicines", (2,), "the other one")],
        own=["Telma"],
    )
    assert [x.part for x in found] == ["medicine", "unplaced"]


def test_a_short_name_is_not_heard_in_a_word_like_it():
    assert made([], None, said("Come back soon."), own=["Omez"]) == []


@pytest.mark.parametrize(
    "text",
    ["Stop that tablet from tomorrow.", "Stop it.", "Avoid it.", "Not to be taken till Monday."],
)
def test_a_doubted_stop_is_asked_without_a_name(text):
    (line,) = made([], None, said(text, unheard=(1,)))
    assert (line.part, line.needs, "stopped" in ids(line)) == ("doubted", True, True)


def test_a_doubted_line_that_says_not_to_stop_is_only_shown():
    (line,) = made([], None, said("Don't stop walking.", unheard=(1,)))
    assert (line.needs, ids(line)) == (False, [])


@pytest.mark.parametrize(
    ("heard", "own", "text"),
    [
        ("Moxikind", "Moxikind-CV", "Is the Moxikind safe on the shelf?"),
        ("Telma", "Telma 40 milligrams", "The Telma is working well."),
        ("Telma", "Telma", "The Telma is working well."),
    ],
)
def test_a_line_is_not_asked_for_a_medicine_that_has_a_row(heard, own, text):
    found = made([med(heard, "five", at=(2,))], None, said(text, "Some other words."), own=[own])
    assert only(found, "unplaced") == []


def test_a_printed_medicine_has_a_row_although_it_was_not_heard():
    found = made([], [printed("Telma", "40 mg")], said("The Telma is working well."), own=["Telma"])
    assert only(found, "unplaced") == []


@pytest.mark.parametrize("unheard", [(), (1,)])
@pytest.mark.parametrize(("name", "text"), [("Pan", "Any chest pain?"), ("Pan-D", "And coffee?")])
def test_a_name_of_four_letters_or_fewer_must_stand_there_exactly(name, text, unheard):
    found = made([], None, said(text, unheard=unheard), own=[name])
    assert [x for x in found if x.needs] == []


@pytest.mark.parametrize("unheard", [(), (1,)])
def test_a_short_name_that_stands_there_is_asked(unheard):
    found = made([], None, said("The Pan can go.", unheard=unheard), own=["Pan"])
    assert [x.needs for x in found] == [True]


def test_a_stop_of_a_medicine_that_is_only_the_persons_own_stays_asked():
    talk = said("Stop the Telma from today.", "Take Amlong five at night.")
    found = made(
        [med("Amlong", "five", at=(2,), change="new")],
        [printed("Amlong", "5 mg")],
        talk,
        own=["Telma 40"],
    )
    assert [x.words for x in only(found, "unplaced")] == ["Stop the Telma from today."]


# -- one name that begins another by its letters is another medicine -------------------------------


@pytest.mark.parametrize(("own", "row"), [("Pan", "Pantocid"), ("Dolo", "Dolopar")])
@pytest.mark.parametrize("printed_only", [False, True])
def test_a_name_that_only_shares_letters_with_a_row_is_asked(own, row, printed_only):
    talk = said(f"Stop the {own} from today.", "Take the other one.")
    heard = [] if printed_only else [med(row, "five", at=(2,))]
    paper = [printed(row, "5 mg")] if printed_only else None
    found = made(heard, paper, talk, own=[own])
    assert [x.words for x in only(found, "unplaced")] == [f"Stop the {own} from today."]


def test_a_name_that_goes_on_by_a_word_is_another_medicine():
    found = made(
        [med("Telma H", "forty", at=(2,))], None, said("The Telma goes on.", "x."), own=["Telma"]
    )
    assert [x.words for x in only(found, "unplaced")] == ["The Telma goes on."]


@pytest.mark.parametrize(
    ("old", "new"),
    [
        ("Telma", "Telma H"),
        ("Telma H", "Telma"),
        ("Pan", "Pan D"),
        ("Telma", "Telmac"),
        ("Pantocid", "Pantodac"),
        ("Losar", "Losacar"),
    ],
)
@pytest.mark.parametrize("paper", [None, "40 mg"])
@pytest.mark.parametrize(
    "text",
    [
        "Stop the {old} and start {new} forty.",
        "Take {new} forty instead of the {old}.",
        "{new} forty in place of {old}.",
        "{old} is over, now {new} forty.",
        "Leave the {old}, take {new} forty.",
        "The {old} is over.|Take {new} forty.",
    ],
)
def test_the_old_one_of_two_medicines_with_near_names_is_asked(old, new, paper, text):
    talk = said(*text.format(old=old, new=new).split("|"))
    found = made(
        [med(new, "forty", at=(len(talk),), change="new")],
        None if paper is None else [printed(new, paper)],
        talk,
        own=[old],
    )
    assert [x.words for x in only(found, "unplaced")] == [talk[0].text]


@pytest.mark.parametrize(
    ("row", "own", "text"),
    [
        ("Telma H", "Telma", "Continue Telma H forty."),
        ("Telma H", "Telma", "Take Telma-H 40 in the morning."),
        ("Telma AM", "Telma", "Telma A M forty at night."),
        ("Telma 40 H", "Telma", "Continue Telma forty H."),
        ("Human Mixtard", "Mixtard", "Human Mixtard ten units."),  # nor as the end of one
        ("Telma", "Telma H", "The Telma is doing its work."),
        ("Telma H", "Telma", "The TelmaH is doing its work."),  # not there exactly
        ("Foracort", "Foracort 200", "Is the Foracort safe?"),  # a strength is no part of a name
        ("Foracort 200", "Foracort", "Is the Foracort safe?"),
        ("Telma forty", "Telma 80 mg", "Is the Telma safe?"),
    ],
)
def test_a_name_that_is_only_the_rows_own_is_not_asked(row, own, text):
    found = made([med(row, "forty")], None, said(text), own=[own])
    assert only(found, "unplaced") == []


@pytest.mark.parametrize(
    ("row", "own"),
    [
        ("Vitamin B12", "Vitamin B6"),
        ("Telma", "Telma 40 H"),
        ("Telma 40 H", "Telma"),
        ("Telma", "Telma 40 K"),  # only "40K" would be a number
    ],
)
def test_what_is_no_strength_in_a_name_is_part_of_it(row, own):
    talk = said(f"Stop the {own} from today.", "Take the other one.")
    found = made([med(row, "five", at=(2,))], None, talk, own=[own])
    assert [x.words for x in only(found, "unplaced")] == [f"Stop the {own} from today."]


def test_a_near_name_with_a_printed_strength_is_still_another_medicine():
    talk = said("Stop the Telma and start Telmac forty.")
    found = made([med("Telmac", "forty", change="new")], None, talk, own=["Telma 40 mg"])
    assert [x.words for x in only(found, "unplaced")] == [talk[0].text]


def test_a_printed_row_without_letters_excuses_no_other_name():
    talk = said("Stop the Moxikind.")
    found = made([], [printed("-", "5 mg")], talk, own=["Moxikind-CV"])
    assert [x.words for x in only(found, "unplaced")] == [talk[0].text]


# -- a name is found in the forms people say it in -------------------------------------------------


@pytest.mark.parametrize("mark", ["'", "\u2019"])
@pytest.mark.parametrize(
    ("old", "new", "text"),
    [
        ("Telma", "Telma H", "Telma{}s over, now Telma H forty."),
        ("Telma 40", "Telma H", "Take Telma H forty.|Telma{}s done now."),
        ("Pan 40", "Pan D", "Pan{}s over, now Pan D forty."),
        ("Dolo 650", "Amlong", "Take Amlong forty.|DOLO{}S done now."),
        ("Pantocid", "Pantodac", "Pantocid{}s over, now Pantodac forty."),
    ],
)
def test_an_s_after_a_name_is_no_part_of_it(old, new, text, mark):
    talk = said(*text.format(mark).split("|"))
    found = made([med(new, "forty")], [printed(new, "40 mg")], talk, own=[old])
    assert [x.words for x in only(found, "unplaced")] == [talk[-1].text]


@pytest.mark.parametrize("name", ["Mixtard", "Insulin", "Humalog", "Wosulin", "Insugen"])
@pytest.mark.parametrize(
    "text",
    [
        "Take {0} 50/50 ten units.|The {0} 30/70 is over.",
        "{0} 30/70 is over, now {0} 50/50 ten units.",
        "{0} 50/50 ten units, not the {0} thirty seventy.",
        "{0} 30-70 is over, now {0} 50-50 ten units.",
        "{0} 50/50 ten units.|You can leave the {0}.",
    ],
)
def test_the_halves_of_a_mixed_insulin_are_part_of_its_name(name, text):
    talk = said(*text.format(name).split("|"))
    row, old = f"{name} 50/50", f"{name} 30/70"
    found = made([med(row, "ten units")], [printed(row, "10 units")], talk, own=[old])
    assert [x.words for x in only(found, "unplaced")] == [talk[-1].text]


@pytest.mark.parametrize(
    ("row", "own", "text"),
    [
        ("Mixtard 30/70", "Mixtard 30/70", "Mixtard thirty seventy before food."),
        ("Mixtard", "Mixtard 30/70", "The Mixtard before food."),
        ("Ecosprin AV", "Ecosprin AV 75/10", "The Ecosprin AV at night."),  # two strengths
        ("Calcirol D3", "Calcirol D3 60K", "Calcirol D3 60k weekly."),
        ("Uprise D3", "Uprise D3 60K IU", "Uprise D3 60K IU with milk."),
    ],
)
def test_a_strength_in_two_parts_or_in_thousands_is_no_part_of_a_name(row, own, text):
    found = made([med(row, "five")], None, said(text), own=[own])
    assert only(found, "unplaced") == []


@pytest.mark.parametrize(
    ("own", "text"),
    [
        ("Dolo 650", "Dollo 650 you can leave."),
        ("Dolo 650 mg", "The dollo six fifty is over."),
        ("Zifi 200", "The Ziffi 200 is over."),
        ("Pan 40", "The Pann forty is over."),
        ("Pan 40", "Take Pan D and leave the Pann forty."),
    ],
)
def test_so_short_a_name_is_also_found_nearly_with_its_strength(own, text):
    found = made([med("Pan D", "five", at=(2,))], None, said(text, "x."), own=[own])
    assert [x.words for x in only(found, "unplaced")] == [text]


def test_only_a_short_name_comes_with_the_strength_printed_beside_it():
    # with it "Mixtard" would be another medicine than the one in its own row
    papers = [("Dolo", "650 mg"), ("Eco", "75/10"), ("Pan", None), ("Mixtard", "30/70")]
    medicines = [printed(name, dose) for name, dose in (*papers, (None, "5 mg"))]
    assert own_names(medicines) == ["Dolo 650", "Eco 75/10", "Pan", "Mixtard"]


@pytest.mark.parametrize(
    ("row", "own", "text"),
    [
        ("Pan D", "Pan 40", "Any chest pain?"),
        ("Pan D", "Pan 40", "Take Pan D forty."),  # its row's own name and strength
        ("Pan D", "Pan 40", "Take Pan forty D."),
        ("Dolopar", "Dolo 650", "Dolopar six fifty at night."),
        ("Dollo", "Dolo 650", "Dollo six fifty at night."),  # heard so, and it has a row
        ("Pan", "Pan 40", "The Pann forty is over."),  # the comparison looks for its changes
    ],
)
def test_a_strength_does_not_find_a_short_name_in_other_words(row, own, text):
    found = made([med(row, "five", at=(2,))], None, said(text, "x."), own=[own])
    assert only(found, "unplaced") == []


# -- a stop beside another medicine ----------------------------------------------------------------


@pytest.mark.parametrize(
    "text",
    [
        "Stop the Telma and start Amlong five.",
        "Amlong five instead of the Telma.",
        "Take Amlong five, no more Telma.",
        "Amlong five in place of Telma.",
        "Amlong five rather than Telma.",
        "Amlong five replaces the Telma.",
        "We are swapping Telma for Amlong five.",
        "Switch from Telma to Amlong five.",
        "Increase Amlong to five, Telma goes.",
    ],
)
def test_a_line_in_a_row_that_stops_or_swaps_another_medicine_is_asked(text):
    found = made(
        [med("Amlong", "five", change="new")],
        [printed("Amlong", "5 mg")],
        said(text),
        own=["Telma"],
    )
    assert [x.words for x in only(found, "unplaced")] == [text]


def test_such_a_line_that_is_already_unplaced_is_not_asked_twice():
    talk = said("Stop the Telma and start Amlong five.")
    pick = Pick("medicines", (1,), "Stop the Telma")
    found = made([med("Amlong", "five")], None, talk, unplaced=[pick], own=["Telma"])
    assert len(only(found, "unplaced")) == 1


# -- nothing a person answered goes without a word -------------------------------------------------

_TALK = said(
    "Continue Telma forty.",
    "The Ecosprin, as before.",
    "Stop the Pan from today.",
    "Dolo at night maybe.",
    "and that other one.",
    "Check TSH.",
    "Come back after two weeks.",
    "Walk daily.",
    "Sugar is high.",
    unheard=(4,),
)
_PAPER = [printed("Telma", "40 mg"), printed("Ecosprin", "75 mg")]


def everything(paper, own, stored=None) -> list[Line]:
    return made(
        [med("Telma", "forty")],
        paper,
        _TALK,
        picks=[
            Pick("tests", (6,), "TSH"),
            Pick("next_visit", (7,), "after two weeks"),
            Pick("findings", (8,), "Walk daily"),
            Pick("reason", (9,), "Sugar is high"),
        ],
        unplaced=[Pick("medicines", (5,), "that other one")],
        failed=("names",),
        own=own,
        stored=stored,
    )


def answer_everything() -> tuple[list[Line], dict]:
    stored: dict = {}
    found = everything(_PAPER, ["Pan", "Dolo"])
    for line in [*found, added_line("a" * 32)]:
        offered = ids(line)
        choice = "keep" if "keep" in offered else "ask" if "ask" in offered else "typed"
        text = "Zinc" if line.part == "added" else None
        given = answer_for(line, choice, text, None, DAY)
        stored = record(found, stored, line, given)
    return answered(found, stored), stored


@pytest.mark.parametrize(
    ("paper", "own"),
    [
        (None, ["Pan", "Dolo"]),  # "no prescription"
        ([printed("Amlong", "5 mg"), printed("Pantocid", "40 mg")], ["Pan", "Dolo"]),
        (None, []),  # and the older paper that the names came from is removed
        ([printed("Telma", "80 mg")], []),  # another one picked
        (_PAPER, []),
    ],
)
def test_every_answer_is_still_there_whatever_the_papers_say(paper, own):
    first, stored = answer_everything()
    parts = {x.part for x in first}
    assert parts == {
        "medicine",
        "added",
        "missing",
        "unplaced",
        "doubted",
        "test",
        "next_visit",
        "reason",
        "finding",
    }
    assert [x.compared.state for x in first if x.part == "medicine"] == ["close", "close"]
    after = answered(everything(paper, own, stored), stored)
    for line in first:
        said_it = Answer(**{k: stored[line.key][k] for k in ("choice", "text", "dose")})
        numbers = {c.number for c in line.clips}
        assert any(
            (x.key == line.key and x.answer == said_it)
            or (
                numbers
                and x.before
                and numbers <= {c.number for c in x.clips}
                and (x.before.choice, x.before.text) == (said_it.choice, said_it.text)
            )
            for x in after
        ), (line.part, line.words, line.compared and line.compared.paper)


def test_a_row_that_was_only_printed_keeps_its_answer_and_can_be_answered_again():
    talk = said("The Ecosprin, as before.")
    first = made([], [printed("Ecosprin", "75 mg")], talk)
    stored = record(first, {}, first[0], answer_for(first[0], "stopped", None, None, DAY))
    (line,) = answered(made([], None, talk, stored=stored), stored)
    assert (line.part, line.needs, line.before) == (
        "unplaced",
        True,
        Before("stopped", None, "75 mg", "Ecosprin"),
    )
    again = record([line], stored, line, answer_for(line, "stopped", "Ecosprin", None, DAY))
    assert len(again) == 1
    (line,) = answered(made([], None, talk, stored=again), again)
    assert (line.answer, line.before) == (Answer("stopped", "Ecosprin", "75 mg"), None)
    back = made([], [printed("Ecosprin", "75 mg")], talk, stored=again)
    (row,) = answered(back, again)
    assert (row.part, row.before) == (
        "medicine",
        Before("stopped", "Ecosprin", "75 mg", "Ecosprin"),
    )


def test_of_two_answers_about_rows_that_become_one_both_stay_in_sight():
    talk = said("Telma forty and Telma eighty.")
    both = med("Telma", "forty", "eighty")
    paper = [printed("Telma", "40 mg"), printed("Telma", "80 mg")]
    first = made([both], paper, talk)
    stored = record(first, {}, first[0], answer_for(first[0], "stopped", None, None, DAY))
    stored = record(first, stored, first[1], answer_for(first[1], "paper", None, None, DAY))
    row, *kept = answered(made([both], None, talk, stored=stored), stored)
    assert (row.answer, row.before) == (None, None)
    assert sorted(x.before.choice for x in kept if x.before) == ["paper", "stopped"]


# -- "before" is never from a row that is still there ----------------------------------------------

_TWO = said("Telma forty and Telma eighty.")
_BOTH = med("Telma", "forty", "eighty")
_SPLIT = [printed("Telma", "40 mg"), printed("Telma", "80 mg")]


def test_an_answer_to_the_row_beside_is_not_from_before():
    first = made([_BOTH], _SPLIT, _TWO)
    stored = record(first, {}, first[0], answer_for(first[0], "stopped", None, None, DAY))
    one, other = answered(made([_BOTH], _SPLIT, _TWO, stored=stored), stored)[:2]
    assert (one.answer, other.before) == (Answer("stopped", None, "40 mg"), None)
    assert other.answer == Answer("paper", "Telma", "80 mg")


def test_an_older_stop_does_not_come_back_over_a_newer_answer():
    whole = made([_BOTH], None, _TWO)
    stored = record(whole, {}, whole[0], answer_for(whole[0], "stopped", None, None, DAY))
    rows = answered(made([_BOTH], _SPLIT, _TWO, stored=stored), stored)
    stored = record(rows, stored, rows[0], answer_for(rows[0], "paper", None, None, DAY))
    row, kept = answered(made([_BOTH], None, _TWO, stored=stored), stored)
    assert (row.needs, row.answer) == (True, None)
    assert row.before == Before("stopped", None, None, "Telma")
    assert kept.before == Before("paper", "Telma", "40 mg", "Telma")


# -- a settled line holds both records -------------------------------------------------------------


def test_a_stop_of_a_row_with_two_names_says_which_medicine():
    found = made(
        [med("Telna", "forty", change="stopped")], [printed("Telma", "40 mg")], said("Stop Telna.")
    )
    row = found[0]
    assert row.compared is not None and row.compared.paper is not None
    with pytest.raises(NotAChoice, match=r"Say which medicine was stopped\."):
        answer_for(row, "stopped", None, None, DAY)
    for choice in ("ask", "mentioned"):
        assert answer_for(row, choice, None, None, DAY) == Answer(choice)
    given = answer_for(row, "stopped", "Telma", None, DAY)
    stored = record(found, {}, row, given)
    kept = settle(answered(found, stored), stored)[0]
    assert (kept.choice, kept.name) == ("stopped", "Telma")
    assert kept.heard and kept.paper and (kept.heard.name, kept.paper.name) == ("Telna", "Telma")


def test_a_typed_answer_takes_no_timing_from_either_record():
    found = made(
        [med("Zyxadrine", "eighty", timing="twice a day")],
        [printed("Zyxadrine", "40 mg", timing="1-0-0")],
        said("Zyxadrine eighty twice a day."),
    )
    stored = record(found, {}, found[0], answer_for(found[0], "typed", "Zyxadrine", "60", DAY))
    (kept,) = settle(answered(found, stored), stored)
    assert (kept.dose, kept.timing, kept.duration) == ("60", None, None)
    assert kept.heard and kept.paper
    assert (kept.heard.timing, kept.paper.timing) == ("twice a day", "1-0-0")


def test_a_medicine_that_is_only_on_the_paper_is_kept_as_not_heard():
    found = made([], [printed("Ecosprin", "75 mg", timing="0-1-0")], said("Walk daily."))
    (kept,) = settle(answered(found, {}), {})
    assert (kept.choice, kept.name, kept.dose, kept.by_person) == (
        "not_heard",
        "Ecosprin",
        None,
        False,
    )
    assert kept.paper == Printed("Ecosprin", "75 mg", "0-1-0", None) and kept.heard is None
    assert (kept.timing, kept.duration, kept.clips) == (None, None, ())
    assert settled_from(settled_to_data([kept])) == [kept]


# -- an answer for a medicine that is only on the paper --------------------------------------------

_WALK = said("Walk daily.")
_ONLY = [printed("Ecosprin", "75 mg", timing="0-1-0")]


def only_printed(stored=None, paper=_ONLY) -> list[Line]:
    return answered(made([], paper, _WALK, stored=stored or {}), stored or {})


@pytest.mark.parametrize(
    ("choice", "kept"),
    [
        ("paper", ("paper", "Ecosprin", "75 mg", "0-1-0")),
        ("stopped", ("stopped", "Ecosprin", "75 mg", None)),
        ("ask", ("ask", "Ecosprin", None, None)),
    ],
)
def test_an_answer_for_a_medicine_only_on_the_paper_is_kept_as_a_persons(choice, kept):
    (row,) = found = only_printed()
    stored = _answer(found, {}, row, choice)
    (row,) = found = only_printed(stored)
    assert (row.answer.choice, row.needs, left(found)) == (choice, False, 0)
    (line,) = settle(found, stored)
    assert (line.choice, line.name, line.dose, line.timing) == kept
    assert (line.by_person, line.paper.name) == (True, "Ecosprin")
    assert settled_from(settled_to_data([line])) == [line]


@pytest.mark.parametrize("choice", ["typed", "mentioned", "heard", "not_medicine"])
def test_it_takes_no_other_answer(choice):
    (row,) = only_printed()
    with pytest.raises(NotAChoice):
        answer_for(row, choice, "Ecosprin", None, DAY)


def test_a_printed_row_whose_name_could_not_be_read_takes_none():
    """The name is put right on the paper: an answer would be about no medicine by then."""
    (row,) = only_printed(paper=[printed(None, "5 mg")])
    assert (row.compared.why, row.needs, row.choices) == (("no_name",), False, ())


def test_its_answer_taken_back_leaves_it_as_it_was():
    (row,) = found = only_printed()
    stored = _answer(found, {}, row, "stopped")
    found = only_printed(stored)
    stored = take_back(found, stored, found[0])
    assert (stored, only_printed(stored)) == ({}, [row])
    # and under another paper nothing asks about it
    assert only_printed(stored, None) == []


@pytest.mark.parametrize("paper", [None, [printed("Ecosprin", "150 mg")]])
def test_under_another_paper_its_answer_has_a_line_of_its_own(paper):
    found = only_printed()
    stored = _answer(found, {}, found[0], "stopped")
    (kept,) = [x for x in only_printed(stored, paper) if x.kept_for is not None]
    assert (kept.before, _is_open(kept)) == (
        Before("stopped", None, "75 mg", "Ecosprin"),
        True,
    )


def test_under_another_paper_that_prints_it_too_its_answer_is_asked_there():
    found = only_printed()
    stored = _answer(found, {}, found[0], "stopped")
    paper = [printed("Ecosprin", "75 mg", timing="1-0-0")]
    (row,) = found = only_printed(stored, paper)
    assert (row.before, _is_open(row)) == (Before("stopped", None, "75 mg", "Ecosprin"), True)
    stored = _answer(found, stored, row, "stopped")
    (row,) = only_printed(stored, paper)
    assert (row.answer.choice, row.before, _is_open(row)) == ("stopped", None, False)


def test_an_earlier_answer_that_it_does_not_take_keeps_its_own_line():
    talk = said("Ecosprin seventy five at night.")
    medicines = [med("Ecosprin", "seventy five")]
    found = answered(made(medicines, [printed("Ecosprin", "150 mg")], talk), {})
    stored = _answer(found, {}, found[0], "typed", "Ecosprin", "75")
    # the same talk, and now nothing of it was found: the row is only on the paper
    found = answered(made([], _ONLY, _WALK, stored=stored), stored)
    assert {x.kept_for is None: x.before is None for x in found} == {True: True, False: False}


def test_a_question_about_an_answer_taken_back_is_not_lost_behind_it():
    """The row asks nothing, so it does not stand for the line that does."""
    stored = _pan_taken_back()
    paper = [printed("Pan", "40 mg", timing="1-0-0")]
    found = answered(made([], paper, _WALK, stored=stored), stored)
    assert sorted((x.part, _is_open(x)) for x in found) == [
        ("medicine", False),
        ("unplaced", True),
    ]


# -- a strip runs from the name to before the next name --------------------------------------------


def narrow(idx: int, text: str, x: float, top: float = 0.3) -> StoredLine:
    return StoredLine(0, idx, text, (x, top, x + 0.1, top + 0.02))


def test_of_four_boxes_at_one_height_each_medicine_has_its_own_two():
    found = placed(
        [printed("Telma", "40 mg"), printed("Amlong", "5 mg")],
        narrow(0, "Telma", 0.05),
        narrow(1, "40 mg", 0.25),
        narrow(2, "Amlong", 0.55),
        narrow(3, "5 mg", 0.75),
    )
    assert at(found) == [(1, 0.3, 0.32, 0.05, 0.35), (1, 0.3, 0.32, 0.55, 0.85)]


@pytest.mark.parametrize("text", ["Telma 40", "Tab. Telma-40", "Telma 40 1-0-1"])
def test_a_strength_without_its_unit_counts_right_after_the_name(text):
    assert at(placed([printed("Telma", "40 mg")], box(0, text, 0.3))) == [(1, 0.3, 0.32, 0.1, 0.4)]


def test_that_number_may_stand_in_the_box_after_the_name():
    found = placed([printed("Telma", "40 mg")], narrow(0, "Telma", 0.05), narrow(1, "40", 0.25))
    assert at(found) == [(1, 0.3, 0.32, 0.05, 0.35)]


@pytest.mark.parametrize("text", ["Telma 40 mcg", "Telma H 40", "Telma 1-0-1 40", "40 Telma"])
def test_a_number_elsewhere_or_with_another_unit_is_not_the_strength(text):
    assert at(placed([printed("Telma", "40 mg")], box(0, text, 0.3))) == [None]


def test_a_box_to_the_left_is_taken_only_without_a_number_or_a_name():
    found = placed(
        [printed("Telma", "40 mg")],
        narrow(0, "1.", 0.0),
        narrow(1, "Tab.", 0.15),
        narrow(2, "Telma 40 mg", 0.3),
    )
    assert at(found) == [(1, 0.3, 0.32, 0.15, 0.4)]


# -- the rule: every answer stays in sight, and a visit can be finished ----------------------------

_SPOKEN = {
    "Telma": ("forty", "eighty"),
    "Telma H": ("forty",),
    "Pan": ("forty",),
    "Pan D": ("forty",),
    "Pantocid": ("forty",),
    "Ecosprin": ("seventy five", "one fifty"),
    "Amlong": ("five",),
    "Dolo": ("six fifty",),
}
_FIGURE = {
    "forty": "40",
    "eighty": "80",
    "seventy five": "75",
    "one fifty": "150",
    "five": "5",
    "six fifty": "650",
}
_PRINTABLE = [
    *(printed(name, f"{_FIGURE[dose]} mg") for name, doses in _SPOKEN.items() for dose in doses),
    printed("Telma"),
    printed(None, "5 mg"),
]


def _of(before) -> Answer | None:
    return None if before is None else Answer(before.choice, before.text, before.dose)


def _visit(rnd):
    """The medicines the model found, not all of them, the sentences, and the other parts."""
    texts, medicines, picks, unplaced = [], [], [], []
    for n in range(1, rnd.randint(3, 7)):
        name, other = rnd.sample(list(_SPOKEN), 2)
        kind = rnd.random()
        if kind < 0.45:
            doses = [rnd.choice(_SPOKEN[name])]
            text = rnd.choice(
                ["Take {} {}.", "Continue {} {}.", "{} {} at night."]
                + ["We change it to {} {}."] * 3
            )
            text = text.format(name, doses[0])
            if rnd.random() < 0.25:
                doses.append(rnd.choice(_SPOKEN[name]))
                text = f"{name} {doses[0]}, no, make it {doses[1]}."
            if rnd.random() < 0.75:
                change = rnd.choice(["new", "continued", "stopped"])
                medicines.append(med(name, *dict.fromkeys(doses), at=(n,), change=change))
        elif kind < 0.8:
            text = rnd.choice(
                [
                    "Stop the {}.",
                    "Leave the {}.",
                    "No more {} and {}.",
                    "{} is over.",
                    "Keep the {}.",
                ]
            ).format(name, other)
            if rnd.random() < 0.35:
                medicines.append(med(name, at=(n,), change="stopped"))
        else:
            field = rnd.choice(["next_visit", "tests", "findings", "medicines"])
            text = {
                "next_visit": "Come back after two weeks.",
                "tests": "Do a sugar test.",
                "findings": rnd.choice(["Walk daily.", "You have had enough of it."]),
                "medicines": "That white one, leave it.",
            }[field]
            (unplaced if field == "medicines" else picks).append(Pick(field, (n,), text))
        texts.append(text)
    unheard = tuple(n for n in range(1, len(texts) + 1) if rnd.random() < 0.15)
    return medicines, said(*texts, unheard=unheard), picks, unplaced


def _reply(rnd, line: Line, choice) -> Answer:
    """This choice, with the words it needs."""
    text = dose = None
    row = line.compared
    if choice.choice in ("paper", "heard"):
        text, dose = choice.name, choice.dose
    elif choice.choice == "typed" and line.part == "next_visit":
        text = "2026-12-30"
    elif choice.choice == "typed":
        text = rnd.choice(list(_SPOKEN))
        dose = None if line.part == "test" else "9"
    elif choice.choice == "stopped" and row is not None:
        text = (row.paper or row.heard).name
    elif choice.choice == "stopped":
        text = rnd.choice(list(_SPOKEN))
    return answer_for(line, choice.choice, text, dose, DAY)


def _medicine_of(line: Line):
    """The name and strengths a medicine row shows, worked out here and not by the code."""
    row = line.compared
    if row is None:
        return None
    if row.heard is not None:
        return row.heard.name.lower(), {_FIGURE[d.words] for d in row.heard.doses}
    return (row.paper.name or "").lower(), {(row.paper.dose or "").removesuffix(" mg")} - {""}


def _overlap(a, b) -> bool:
    return a[0] == b[0] and (not a[1] or not b[1] or bool(a[1] & b[1]))


def _is_open(line: Line) -> bool:
    return line.needs and line.answer is None


@dataclass
class _Given:
    order: int
    answer: Answer
    medicine: tuple[str, set[str]] | None
    numbers: set[int]
    kept: bool  # on a line that is there only to keep an answer
    ended: dict[str, "_Given"]  # the answers that this one took the place of
    marks: dict[str, "_Given"]  # and the answers taken back before it


class _Person:
    """Answers lines and remembers what was answered, apart from how the code stores it."""

    def __init__(self, rnd) -> None:
        self.rnd = rnd
        self.medicines, self.talk, self.picks, self.unplaced = _visit(rnd)
        self.failed = rnd.choice([(), (), ("names",)])
        doses = [(m.name, _FIGURE[d.words]) for m in self.medicines for d in m.doses]
        self.as_heard = [printed(name, f"{figure} mg") for name, figure in doses]
        self.stored: dict = {}
        self.given: dict[str, _Given] = {}
        self.undone: dict[str, _Given] = {}  # the answers taken back
        self.order = 0
        self.pairs = 0  # rows seen that may be another one under another name
        self.lost = 0  # times that a medicine may be missing from the note
        self.same = 0  # rows that say so in a visit that can be saved
        self.opened = 0  # times that a line which came up opened the last question again
        self.change()

    def change(self, *paper) -> None:
        rnd = self.rnd
        self.paper = None if rnd.random() < 0.25 else rnd.choices(_PRINTABLE, k=rnd.randint(1, 4))
        if paper:
            (self.paper,) = paper
        self.same_day = rnd.random() < 0.7
        self.own = rnd.sample(list(_SPOKEN), rnd.randint(0, 5))
        self.found = self.look(self.stored)

    def look(self, stored, **paper) -> list[Line]:
        stored = json.loads(json.dumps(stored))
        found = made(
            self.medicines,
            paper.get("paper", self.paper),
            self.talk,
            self.picks,
            self.unplaced,
            self.failed,
            same_day=self.same_day,
            own=self.own,
            stored=stored,
            last=True,
        )
        return answered(found, stored)

    def answer(self, line: Line) -> None:
        given = _reply(self.rnd, line, self.rnd.choice(line.choices))
        stored = record(self.found, self.stored, line, given)
        if line in self.found and line.answer is None and line.part != "next_visit":
            self.check_a_tap_is_undone(line, stored)
        self.stored = stored
        if line.part == "next_visit" and given.choice != "drop":  # only one is kept
            for x in only(self.found, "next_visit"):
                if x.key in self.given and self.given[x.key].answer.choice != "drop":
                    del self.given[x.key]
        # answered again: the line's own answer, and the one that it kept or showed
        ended, marks = (
            {k: seen.pop(k) for k in (line.key, line.from_key) if k in seen}
            for seen in (self.given, self.undone)
        )
        old = [*ended.values(), *marks.values()]
        if line.answer is not None:  # in place of the line's own, which ended those
            ended, marks = (old[0].ended, old[0].marks) if old else ({}, {})
        self.order += 1
        self.given[line.key] = _Given(
            self.order,
            given,
            _medicine_of(line) or next((g.medicine for g in old), None),
            {c.number for c in line.clips},
            line.kept_for is not None,
            ended,
            marks,
        )
        self.found = self.look(self.stored)

    def check_a_tap_is_undone(self, line: Line, stored: dict) -> None:
        """An answer to an open line that is taken back at once leaves every line as it was."""
        found = self.look(stored)
        (tapped,) = [x for x in found if x.key == line.key]
        after = self.look(take_back(found, stored, tapped))
        shown = [[replace(x, from_key=None, kept_for=None) for x in y] for y in (self.found, after)]
        assert shown[0] == shown[1], (self.paper, line)

    def take_back(self, line: Line) -> None:
        self.stored = take_back(self.found, self.stored, line)
        self.order += 1
        given = self.given.pop(line.key)
        for key, mark in given.marks.items():
            if key not in self.given:
                self.undone[key] = mark
        for key, earlier in given.ended.items():
            if key not in self.given:
                self.given[key] = earlier
                self.undone.pop(key, None)
        # a row that is only printed, and was never asked, asks nothing after that
        asks = line.needs or line.compared is None or line.compared.heard is not None
        if given.medicine is not None and not given.ended and not given.marks and asks:
            self.undone[line.key] = replace(given, order=self.order)
        self.found = self.look(self.stored)

    def step(self) -> None:
        chance = self.rnd.random()
        mine = [x for x in self.found if x.key in self.given]
        answerable = [x for x in self.found if x.choices]
        if chance < 0.2:
            self.change()
        elif chance < 0.3 and mine:
            self.take_back(self.rnd.choice(mine))
        elif chance < 0.36:
            self.answer(added_line(f"added-{self.order}"))
        elif answerable:
            self.answer(self.rnd.choice([x for x in answerable if _is_open(x)] or answerable))

    def replaced(self, given: _Given) -> bool:
        """A later answer about the medicine was given, or taken back, on a row that has gone."""
        there = {x.key for x in self.found}
        return given.medicine is not None and any(
            other.order > given.order
            and not other.kept
            and key not in there
            and other.medicine is not None
            and _overlap(other.medicine, given.medicine)
            for key, other in (*self.given.items(), *self.undone.items())
        )

    def check(self) -> None:
        there = {x.key: x for x in self.found}
        assert len(there) == len(self.found)
        # nothing is shown as answered earlier that the person did not answer, or has since redone
        assert all(x.from_key in self.given for x in self.found if x.before is not None)
        for key, given in self.given.items():
            answer, medicine = given.answer, given.medicine
            before = [x for x in self.found if x.before is not None and x.from_key == key]
            where = (self.paper, key, given, self.found)
            if key in there and there[key].part == "last":
                assert before == [], where
                continue  # see `check_last`
            if key in there and not self.replaced(given):
                assert (there[key].answer, before) == (answer, []), where
                continue
            assert key not in there or there[key].answer is None, where
            (line,) = before
            shown = _of(line.before)
            assert _is_open(line) and line.choices, where
            if answer.text is None and shown.dose:  # it says the one strength it was about
                assert {shown.dose.removesuffix(" mg"), _FIGURE.get(shown.dose)} & medicine[1]
                assert len(medicine[1]) == 1, where
                shown = replace(shown, dose=answer.dose)
            assert shown == answer, where
            assert line.before.name or medicine is None, where
            if line.part == "medicine":  # the same medicine and strength, and the only such row
                assert _medicine_of(line) == medicine, where
                assert [_medicine_of(x) for x in self.found].count(medicine) == 1, where
            else:
                assert line.part == "unplaced", where
                assert {c.number for c in line.clips} == given.numbers, where
        self.check_undone()
        self.check_kept()
        self.check_last()
        self.check_other_names()

    def check_last(self) -> None:
        """What stands beside the last question is the same whatever was answered, and its answer
        stands unless a line came up, under any paper: this one, none, or just what was heard."""
        for paper in (self.paper, None, self.as_heard):
            fresh = only(self.look({}, paper=paper), "last")
            for line in only(self.look(self.stored, paper=paper), "last"):
                assert line.clips == (fresh[0].clips if fresh else ()), (paper, line)
                assert (line.needs, line.before) == (True, None)
                given = self.given.get(line.key)
                stands = given is not None and {c.number for c in line.clips} <= given.numbers
                assert line.answer == (given.answer if given and stands else None), (paper, line)
                self.opened += given is not None and not stands

    def check_other_names(self) -> None:
        """A medicine that was only heard and one that is only printed, each in one strength and
        that the same, are both asked, and each says what the other is called."""
        rows = [(x, x.compared) for x in only(self.found, "medicine")]
        heard: list = []
        paper: list = []
        for line, row in rows:
            if row.heard is None and row.paper.name and row.paper.dose:
                paper.append((line, f"{row.paper.name} {row.paper.dose}"))
            elif row.paper is None and self.paper is not None and len(row.heard.doses) == 1:
                heard.append((line, f"{row.heard.name} {row.heard.doses[0].words}"))
        for line, row in rows:
            others = {
                name
                for mine, theirs in ((heard, paper), (paper, heard))
                if any(line is x for x, _ in mine)
                for other, name in theirs
                if _medicine_of(other)[1] == _medicine_of(line)[1]
            }
            assert set(row.other_names) == others, (self.paper, line)
            assert ("other_name" in row.why) == bool(others), (self.paper, line)
            if others:
                self.pairs += 1
                assert line.needs and line.choices, (self.paper, line)
        self.check_nowhere(self.found)

    def partners(self, found) -> list[tuple[Line, list[Line]]]:
        """Each row that was only heard or is only printed, with those of the other side that have
        its strength: they may be one medicine under two names."""
        sides: tuple[dict, dict] = ({}, {})  # heard, printed: the rows of each strength
        for line in only(found, "medicine"):
            row, (name, strengths) = line.compared, _medicine_of(line)
            on_one_side = self.paper is not None and (row.heard is None or row.paper is None)
            if on_one_side and name and len(strengths) == 1:
                sides[row.heard is None].setdefault(*strengths, []).append(line)
        return [
            (line, other[strength])
            for one, other in (sides, sides[::-1])
            for strength in {*one} & {*other}
            for line in one[strength]
        ]

    def check_nowhere(self, found) -> None:
        """A row that says "Same as ..." is named when one of its partners says so too, or when
        none of them is a medicine. Of one that is open nothing is said."""
        keys = [
            line.key
            for line, others in self.partners(found)
            if line.answer
            and line.answer.choice == "mentioned"
            and (
                any(x.answer and x.answer.choice == "mentioned" for x in others)
                or all(x.answer and x.answer.choice == "not_medicine" for x in others)
            )
        ]
        assert nowhere(found) == [x.key for x in found if x.key in keys], (self.paper, found)
        self.lost += bool(keys)

    def check_saved(self, found) -> None:
        """What a visit that can be saved holds: every row that says "Same as ..." has a partner
        that is taken, stopped or to ask, and none that says so too."""
        assert (left(found), nowhere(found)) == (0, [])
        for line, others in self.partners(found):
            if line.answer.choice == "mentioned":
                has = {x.answer.choice for x in others}
                assert has & {"paper", "heard", "typed", "stopped", "ask"}, (self.paper, found)
                assert "mentioned" not in has, (self.paper, found)
                self.same += 1

    def check_undone(self) -> None:
        """What was taken back is still asked, once, or was answered since."""
        for key, mark in self.undone.items():
            rows = [
                x
                for x in self.found
                if x.part == "medicine" and x.choices and _overlap(_medicine_of(x), mark.medicine)
            ]
            since = any(
                g.order > mark.order and g.medicine and _overlap(g.medicine, mark.medicine)
                for g in self.given.values()
            )
            own = [x for x in self.found if x.kept_for == key]
            where = (self.paper, key, mark, self.found)
            assert all(map(_is_open, own)), where
            assert len(own) == (not since and not any(map(_is_open, rows))), where

    def check_kept(self) -> None:
        """A line that is there only for an answer says which medicine that was about."""
        known = {**self.given, **self.undone}
        for line in self.found:
            if line.kept_for is not None:
                name, strengths = known[line.kept_for].medicine
                assert line.about.name.lower() == name, line
                figures = {_FIGURE.get(x, x.removesuffix(" mg")) for x in line.about.strengths}
                assert figures == strengths, line

    def finish(self, pick) -> None:
        """Whatever is open is answered until nothing is, which takes few more answers than lines
        that were open: a row that settled itself may be asked once its medicine is answered."""
        stored, found = self.stored, self.found
        most = left(found) + sum(x.part == "medicine" for x in found)
        while open_ := [x for x in found if _is_open(x)]:
            assert most > 0, (self.paper, self.talk, found)
            most -= 1
            line = open_[0]
            stored = record(found, stored, line, _reply(self.rnd, line, pick(line.choices)))
            found = self.look(stored)
        stops = [k for k, x in stored.items() if x["choice"] == "stopped"]
        assert len([x for x in settle(found, stored) if x.choice == "stopped"]) == len(stops)
        self.check_nowhere(found)
        # one that is refused is finished by answering the named rows once more
        again = stored
        for line in [x for x in found if x.key in nowhere(found)]:
            again = record(found, again, line, _reply(self.rnd, line, line.choices[-1]))
        self.check_saved(self.look(again))
        # or, for every such medicine: the printed row as printed, and "Same as ..." on the others
        for line, _ in self.partners(found):
            pick = _other if line.compared.paper is None else lambda choices: choices[0]
            stored = record(found, stored, line, _reply(self.rnd, line, pick(line.choices)))
        self.check_saved(self.look(stored))


def _other(choices):
    """ "Same as ..." wherever that is an answer."""
    return next((c for c in choices if c.choice == "mentioned"), choices[0])


def _mostly_other(rnd):
    return lambda choices: _other(choices) if rnd.random() < 0.6 else rnd.choice(choices)


@pytest.mark.parametrize("seed", range(8))
def test_every_answer_stays_in_sight_and_a_visit_can_be_finished(seed):
    rnd = random.Random(seed)
    pairs = lost = opened = same = 0
    for _ in range(50):
        person = _Person(rnd)
        for _ in range(rnd.randint(4, 14)):
            person.step()
            person.check()
        pairs += person.pairs
        for pick in (rnd.choice, lambda choices: choices[0], lambda choices: choices[-1], _other):
            person.finish(pick)
        for _ in range(4):  # the same answers, and other papers
            person.change()
            person.check()
            person.finish(_other)
            for _ in range(3):
                person.finish(_mostly_other(rnd))
        # the last question is answered with the fewest lines beside it, and more come up
        person.change(person.as_heard)
        for line in only(person.found, "last"):
            person.answer(line)
        person.check()
        for _ in range(2):
            person.change()
            person.check()
        opened += person.opened
        lost += person.lost
        same += person.same
    assert pairs > 50  # the visits do hold medicines that may be one under two names
    assert lost  # and some that may be missing from the note
    assert same  # and some that are saved with "Same as ..."
    assert opened  # and another paper does open the last question


def _answer(found, stored, line, choice, text=None, dose=None) -> dict:
    return record(found, stored, line, answer_for(line, choice, text, dose, DAY))


@pytest.mark.parametrize(
    ("medicines", "paper", "text"),
    [
        # one medicine for the morning and the night, heard and only named
        ([med("Telma", "forty")], [printed("Telma", "40 mg"), printed("Telma", "40 mg")], "x."),
        ([], [printed("Telma", "40 mg"), printed("Telma", "40 mg")], "The Telma as before."),
        # listed twice, once without a strength
        ([med("Telma", "forty"), med("Telma", at=(2,))], None, "x."),
    ],
)
def test_two_rows_of_one_medicine_do_not_reopen_each_other(medicines, paper, text):
    def look(stored) -> list[Line]:
        return answered(made(medicines, paper, said(text, "y."), stored=stored), stored)

    stored: dict = {}
    assert left(look(stored)) == 2
    for n in (0, 1, 0):  # and the first once more
        found = look(stored)
        choice = found[n].choices[0]
        stored = _answer(found, stored, found[n], choice.choice, choice.name, choice.dose)
    assert left(look(stored)) == 0


def test_a_line_kept_for_a_stop_and_the_rows_beside_it_can_all_be_answered():
    stored = _answer(first := made([_BOTH], None, _TWO), {}, first[0], "stopped")
    for done, (n, choice) in enumerate(((2, "stopped"), (0, "paper"), (1, "paper"))):
        found = answered(made([_BOTH], _SPLIT, _TWO, stored=stored), stored)
        assert left(found) == 3 - done
        text = "Telma" if choice == "stopped" else None
        stored = _answer(found, stored, found[n], choice, text)
    found = answered(made([_BOTH], _SPLIT, _TWO, stored=stored), stored)
    assert [x.answer.choice for x in found] == ["paper", "paper", "stopped"]
    # taken back, it stays where it was, although the rows of that medicine are answered
    stored = take_back(found, stored, found[2])
    found = answered(made([_BOTH], _SPLIT, _TWO, stored=stored), stored)
    assert [(x.part, _is_open(x), _of(x.before)) for x in found[2:]] == [
        ("unplaced", True, Answer("stopped"))
    ]


# -- taking an answer back undoes that one tap -----------------------------------------------------


def _stop_kept() -> tuple[list[Line], dict]:
    """Telma forty was stopped and eighty goes on. Then no paper is this visit's: a line keeps
    each of the two answers."""
    stored: dict = {}
    for n, choice in enumerate(("stopped", "paper")):
        found = answered(made([_BOTH], _SPLIT, _TWO, stored=stored), stored)
        stored = _answer(found, stored, found[n], choice)
    found = answered(made([_BOTH], None, _TWO, stored=stored), stored)
    assert [_of(x.before) for x in found[1:]] == [
        Answer("paper", "Telma", "80 mg"),
        Answer("stopped", None, "40 mg"),
    ]
    return found, stored


def test_a_wrong_tap_on_the_line_that_keeps_a_stop_is_undone():
    before, stored = _stop_kept()
    stop = before[2].key

    def look() -> list[Line]:
        return answered(made([_BOTH], None, _TWO, stored=stored), stored)

    def tap(choice) -> None:
        nonlocal stored
        found = look()
        (line,) = [x for x in found if x.key == stop]
        stored = (
            take_back(found, stored, line)
            if choice is None
            else _answer(found, stored, line, choice)
        )

    tap("nothing")
    tap(None)
    assert look() == before
    # an answer in place of the wrong one ends nothing more, and is undone the same way
    for choice in ("nothing", "ask", None):
        tap(choice)
    assert look() == before


def test_a_wrong_tap_on_a_row_brings_back_what_it_showed_from_before():
    talk, telma = said("Take Telma forty."), [med("Telma", "forty")]
    paper = [printed("Telma", "40 mg")]
    stored = _answer(first := made(telma, None, talk), {}, first[0], "stopped")
    before = answered(made(telma, paper, talk, stored=stored), stored)
    assert _of(before[0].before) == Answer("stopped", None, "forty")
    after = _answer(before, stored, before[0], "paper")
    found = answered(made(telma, paper, talk, stored=after), after)
    assert (found[0].answer, found[0].before) == (Answer("paper", "Telma", "40 mg"), None)
    back = take_back(found, after, found[0])
    assert back == stored
    # and that stop can be taken back in its turn: the row is asked, and shows nothing any more
    found = answered(made(telma, None, talk, stored=back), back)
    back = take_back(found, back, found[0])
    found = answered(made(telma, None, talk, stored=back), back)
    assert [(x.answer, x.before, x.needs) for x in found] == [(None, None, True)]


def test_taps_are_undone_one_after_the_other():
    talk, telma = said("Take Telma forty."), [med("Telma", "forty")]
    papers = [[printed("Telma", "40 mg", timing=t)] for t in ("1-0-0", "0-0-1", "1-0-1")]
    stored: dict = {}
    states = []
    for paper, choice in zip(papers, ("stopped", "paper", "ask"), strict=True):
        states.append(stored)
        found = answered(made(telma, paper, talk, stored=stored), stored)
        stored = _answer(found, stored, found[0], choice)
        assert len(stored) == 1
    for paper, state in zip(papers[:0:-1], states[:0:-1], strict=True):
        found = answered(made(telma, paper, talk, stored=stored), stored)
        stored = take_back(found, stored, found[0])
        assert stored == state


@pytest.mark.parametrize(("taken_back", "left_with"), [(False, "mentioned"), (True, "stopped")])
def test_a_row_answered_again_in_the_meantime_keeps_the_newer_answer(taken_back, left_with):
    talk = said("Telma forty at noon.", "Telma forty at night.")
    twice = [med("Telma", "forty"), med("Telma", "forty", at=(2,))]

    def look(paper=None) -> list[Line]:
        return answered(made(twice, paper, talk, stored=stored), stored)

    stored: dict = {}
    stored = _answer(look(), stored, look()[0], "stopped")
    (kept,) = [x for x in look([printed("Telma", "40 mg")]) if x.kept_for]
    stored = _answer(look([printed("Telma", "40 mg")]), stored, kept, "nothing")
    # the row is there again, and is answered anew beside the line that ended its first answer
    stored = _answer(look(), stored, look()[0], "mentioned")
    if taken_back:  # a mark does not stand in the way of an answer
        stored = take_back(look(), stored, look()[0])
    (line,) = [x for x in look() if x.key == kept.key]
    stored = take_back(look(), stored, line)
    assert [x.answer and x.answer.choice for x in look()] == [left_with, None]


def test_a_row_whose_own_answer_stands_on_another_line_gives_both_back():
    talk, telma = said("Take Telma forty."), [med("Telma", "forty")]
    paper = [printed("Telma", "40 mg")]
    stored: dict = {}
    for on, choice in ((None, "stopped"), (paper, "ask")):
        first = made(telma, on, talk, stored=stored)
        stored = _answer(first, stored, first[0], choice)  # each as if the other was not there
    before = answered(made(telma, None, talk, stored=stored), stored)
    assert [_of(x.before) for x in before] == [
        Answer("ask", None, "forty"),
        Answer("stopped", None, "forty"),
    ]
    after = _answer(before, stored, before[0], "heard")
    assert [x["choice"] for x in after.values()] == ["heard"]
    found = answered(made(telma, None, talk, stored=after), after)
    back = take_back(found, after, found[0])
    assert answered(made(telma, None, talk, stored=back), back) == before


def test_the_mark_of_an_answer_taken_back_earlier_comes_back_as_it_was():
    talk = said("The Telma as before.")

    def look(paper=None) -> list[Line]:
        return answered(made([], paper, talk, stored=stored), stored)

    def tap(paper, n, choice) -> None:
        nonlocal stored
        found = look(paper)
        stored = (
            _answer(found, stored, found[n], choice)
            if choice
            else take_back(found, stored, found[n])
        )

    stored: dict = {}
    forty, plain = [printed("Telma", "40 mg")], [printed("Telma")]
    tap(forty, 0, "stopped")
    tap(None, 0, "ask")  # on the line that keeps the stop
    tap(plain, 0, "paper")
    tap(plain, 0, None)
    before = look()  # the row without a strength is gone: its mark, and the answer it reopened
    assert [(_of(x.before), _is_open(x)) for x in before] == [
        (None, True),
        (Answer("ask", None, "40 mg"), True),
    ]
    tap(None, 0, "nothing")
    tap(None, 0, None)
    assert look() == before


def test_an_answer_stays_on_the_line_it_was_given_on():
    talk = said("The Telma as before.")
    papers = [[printed("Telma", "40 mg", timing=t)] for t in ("1-0-0", "0-0-1", "1-0-1")]

    def look() -> list[Line]:
        return answered(made([], papers[2], talk, stored=stored), stored)

    stored: dict = {}
    for paper, choice in zip(papers, ("stopped", "ask"), strict=False):
        first = made([], paper, talk)
        stored = _answer(first, stored, first[0], choice)
    row, kept = look()  # a third paper: its row shows the later answer, a line keeps the stop
    asked = Answer("ask", None, "40 mg")
    assert [_of(x.before) for x in (row, kept)] == [asked, Answer("stopped", None, "40 mg")]
    before, was = look(), stored
    stored = _answer(before, stored, kept, "nothing")
    assert [(x.key, x.answer, _of(x.before)) for x in look()] == [
        (row.key, None, asked),
        (kept.key, Answer("nothing"), None),
    ]
    stored = take_back(look(), stored, kept)
    assert (look(), stored) == (before, was)


def test_an_answer_that_is_changed_stays_on_its_line_too():
    talk = said("The Telma as before.")
    papers = [[printed("Telma", "40 mg", timing=t)] for t in ("1-0-0", "0-0-1", "1-0-1")]

    def look(paper=None) -> list[Line]:
        return answered(made([], paper, talk, stored=stored), stored)

    stored: dict = {}
    for paper, choice in zip(papers, ("stopped", "ask"), strict=False):
        first = made([], paper, talk)
        stored = _answer(first, stored, first[0], choice)
    for choice in ("ask", "nothing"):  # without a paper each has a line, and is answered there
        line = next(x for x in look() if _is_open(x))
        stored = _answer(look(), stored, line, choice)
    row, kept = look(papers[2])
    assert (_of(row.before), kept.answer) == (Answer("ask", None, "40 mg"), Answer("nothing"))
    stored = _answer(look(papers[2]), stored, kept, "ask")
    again = look(papers[2])
    assert [x.key for x in again] == [row.key, kept.key]
    assert (again[0], again[1].answer) == (row, Answer("ask"))


def test_the_lines_that_keep_answers_have_one_order():
    found, stored = _stop_kept()
    turned = dict(reversed(stored.items()))
    assert list(turned) != list(stored)
    assert answered(made([_BOTH], None, _TWO, stored=turned), turned) == found


_STOP_PAN = said("Stop the Pan.")
_PAN = [printed("Pan", "40 mg")]


def _pan_taken_back() -> dict:
    found = made([], _PAN, _STOP_PAN)
    stored = _answer(found, {}, found[0], "stopped")
    return take_back(answered(found, stored), stored, found[0])


def test_a_line_left_by_an_answer_taken_back_is_ended_by_answering_it():
    stored = _pan_taken_back()
    found = answered(made([], None, _STOP_PAN, stored=stored), stored)
    assert [(x.part, x.about.name, x.before, _is_open(x)) for x in found] == [
        ("unplaced", "Pan", None, True)
    ]
    stored = _answer(found, stored, found[0], "ask")
    found = answered(made([], None, _STOP_PAN, stored=stored), stored)
    assert [(x.answer, x.about.name) for x in found] == [(Answer("ask"), "Pan")]


def test_an_answer_taken_back_has_no_line_beside_a_row_of_its_medicine():
    stored = _pan_taken_back()
    paper = [printed("Pan", "40 mg", timing="1-0-0")]  # another row of the same medicine
    found = answered(made([], paper, _STOP_PAN, stored=stored), stored)
    assert [(x.part, _is_open(x)) for x in found] == [("medicine", True)]
    stored = _answer(found, stored, found[0], "paper")
    assert left(answered(made([], paper, _STOP_PAN, stored=stored), stored)) == 0


def test_an_answer_taken_back_is_not_settled_as_a_persons():
    stored = _pan_taken_back()
    (row,) = settle(answered(made([], _PAN, _STOP_PAN, stored=stored), stored), stored)
    assert (row.choice, row.by_person, row.order) == ("not_heard", False, None)


def test_two_lines_kept_for_one_sentence_say_which_medicine_each_is_about():
    talk = said("Stop the Ecosprin and the Pan.")
    found = made([], [printed("Ecosprin", "75 mg"), *_PAN], talk)
    stored: dict = {}
    for line in found:
        stored = _answer(found, stored, line, "stopped")
    for _ in range(2):  # each is answered "ask", then nothing is open
        found = answered(made([], None, talk, stored=stored), stored)
        assert {x.about.name for x in found} == {"Ecosprin", "Pan"}
        line = next(x for x in found if _is_open(x))
        stored = _answer(found, stored, line, "ask" if line.about.name == "Pan" else "nothing")
    found = answered(made([], None, talk, stored=stored), stored)
    kept = settled_to_data(settle(found, stored))
    assert {(x["about"], x["choice"]) for x in kept["lines"]} == {
        ("Ecosprin 75 mg", "nothing"),
        ("Pan 40 mg", "ask"),
    }
    # with the recording goes what was "nothing for the note"
    lines = without_words({SETTLED: kept})[SETTLED]["lines"]
    assert {(x["about"], x["words"]) for x in lines} == {
        (None, ""),
        ("Pan 40 mg", "Stop the Ecosprin and the Pan."),
    }


# -- a kept answer says which strength it is about -------------------------------------------------


def _ecosprin(choice, text=None, stored=None) -> tuple[Line, list[Line], dict]:
    """Ecosprin 75 is answered so and 150 goes on. Then a paper with only the 150 is picked. Or
    the lines as they are then with these answers."""
    talk = said("The Ecosprin as we said.")
    paper = [printed("Ecosprin", "75 mg"), printed("Ecosprin", "150 mg")]
    if stored is None:
        stored = _answer(first := made([], paper, talk), {}, first[0], choice, text)
        stored = _answer(first, stored, first[1], "paper")
    found = answered(made([], paper[1:], talk, stored=stored), stored)
    (kept,) = [x for x in found if x.kept_for]
    return kept, found, stored


def test_a_stop_of_one_strength_is_settled_as_a_stop_of_that_one():
    kept, found, stored = _ecosprin("stopped")
    assert kept.kept_about == "Ecosprin 75 mg"
    assert kept.before == Before("stopped", None, "75 mg", "Ecosprin")
    stored = _answer(found, stored, kept, "stopped", "Ecosprin")
    _, found, _ = _ecosprin(None, stored=stored)
    assert {(x.name, x.dose, x.choice, x.about) for x in settle(found, stored)} == {
        ("Ecosprin", "150 mg", "paper", None),
        ("Ecosprin", "75 mg", "stopped", "Ecosprin 75 mg"),
    }


@pytest.mark.parametrize(
    ("text", "dose", "kept_as"),
    [
        ("Ecosprin", "150", "150"),  # what the person types counts
        ("ecosprin", None, "75 mg"),
        ("Pan", None, None),  # another medicine than the line's
        ("Pan", "40", "40"),
    ],
)
def test_a_stop_on_a_kept_line_takes_the_strength_that_is_typed_or_known(text, dose, kept_as):
    kept, *_ = _ecosprin("stopped")
    assert answer_for(kept, "stopped", text, dose, DAY) == Answer("stopped", text, kept_as)


@pytest.mark.parametrize(
    ("choice", "text", "dose"),
    [
        ("ask", None, "75 mg"),
        ("mentioned", None, "75 mg"),
        ("typed", "Pan", None),  # its own words, and the strength is not theirs
    ],
)
def test_an_earlier_answer_without_words_shows_the_strength_it_was_about(choice, text, dose):
    assert _ecosprin(choice, text)[0].before == Before(choice, text, dose, "Ecosprin")


@pytest.mark.parametrize(
    ("heard", "paper", "dose"),
    [
        (["forty"], None, "forty"),
        ([], "40 mg", "40 mg"),  # "Stop the Telma."
        (["forty"], "40 mg", "40 mg"),
        (["forty"], "80 mg", None),  # nobody knows which
        (["forty", "eighty"], None, None),
        ([], None, None),
    ],
)
def test_a_stopped_row_takes_the_one_strength_it_shows(heard, paper, dose):
    spoken = [med("Telma", *heard, change="stopped")]
    found = made(spoken, paper and [printed("Telma", paper)], said("Stop the Telma."))
    assert answer_for(found[0], "stopped", "telma", None, DAY).dose == dose
    # a near name can be another medicine
    assert answer_for(found[0], "stopped", "Telmisar", None, DAY).dose is None
    stored = _answer(found, {}, found[0], "stopped")
    settled = settle(answered(found, stored), stored)[0]
    assert (settled.name, settled.dose, settled.choice) == ("Telma", dose, "stopped")


@pytest.mark.parametrize(
    ("heard", "paper", "strengths"),
    [
        (("Pantodac",), ("Pantocid", "20 mg"), {"Pantodac": None, "Pantocid": "20 mg"}),
        (("Pantodac", "forty"), ("Pantocid", None), {"Pantodac": "forty", "Pantocid": None}),
        (("Telma", "forty"), ("Telma H", "40 mg"), {"Telma": "forty", "Telma H": "40 mg"}),
        (("Telma", "forty"), ("Telma H", "80 mg"), {"Telma": "forty", "Telma H": "80 mg"}),
    ],
)
def test_a_stop_on_a_row_of_two_names_takes_the_strength_of_the_one_typed(heard, paper, strengths):
    found = made([med(*heard)], [printed(*paper)], said(f"Take {' '.join(heard)}."))
    (row,) = [x for x in only(found, "medicine") if x.compared and x.compared.heard]
    assert row.compared and row.compared.paper  # one row with both
    given = {name: answer_for(row, "stopped", name, None, DAY).dose for name in strengths}
    assert given == strengths


@pytest.mark.parametrize("name", [None, "Telma", "telma"])
@pytest.mark.parametrize("paper", ["40 mg", "80 mg", None])
def test_a_stop_keeps_the_strength_it_is_given(name, paper):
    spoken = [med("Telma", "forty")]
    found = made(spoken, paper and [printed("Telma", paper)], said("The Telma forty."))
    given = answer_for(found[0], "stopped", name, " 20 ", DAY)
    assert given == Answer("stopped", name, "20")
    stored = record(found, {}, found[0], given)
    kept = settle(answered(found, stored), stored)[0]
    assert (kept.choice, (kept.name or "").lower(), kept.dose) == ("stopped", "telma", "20")


@pytest.mark.parametrize(
    ("earlier", "name", "dose"),
    [
        (("typed", "Telma", "20"), None, "20"),  # not the 40 that is printed
        (("typed", "telma", "20"), "Telma", "20"),
        (("stopped", None, "20"), None, "20"),  # the same tap again, its reply was lost
        (("stopped", "Telma", "20"), None, "20"),
        (("typed", "Telma", None), None, "40 mg"),
        (("typed", "Ecosprin", "75"), None, "40 mg"),  # the 75 is another medicine's
        (("typed", "Telma", "20"), "Ecosprin", None),
        (("typed", "Ecosprin", "75"), "Ecosprin", "75"),
        (("ask", None, None), None, "40 mg"),
    ],
)
def test_a_stop_without_a_strength_has_the_one_a_person_gave_for_that_name(earlier, name, dose):
    paper = [printed("Telma", "40 mg")]
    found = made([med("Telma", "forty")], paper, said("The Telma forty."))
    stored = _answer(found, {}, found[0], *earlier)
    (row, *_) = answered(found, stored)
    assert answer_for(row, "stopped", name, None, DAY) == Answer("stopped", name, dose)


@pytest.mark.parametrize(("choice", "dose"), [("paper", "80 mg"), ("heard", "forty")])
def test_a_strength_that_was_only_picked_is_not_the_one_that_was_stopped(choice, dose):
    """Two strengths are on the row: nobody knows which one a later "Stopped" is about."""
    paper = [printed("Telma", "80 mg")]
    found = made([med("Telma", "forty")], paper, said("The Telma forty."))
    stored = _answer(found, {}, found[0], choice, None, dose)
    (row, *_) = answered(found, stored)
    assert row.answer == Answer(choice, "Telma", dose)
    assert answer_for(row, "stopped", None, None, DAY) == Answer("stopped", None, None)


def test_a_stop_with_its_strength_is_shown_when_the_paper_changes():
    """Of another strength, or without the medicine: the earlier stop says what it was about."""
    talk, spoken = said("The Telma forty."), [med("Telma", "forty")]
    first = made(spoken, [printed("Telma", "80 mg")], talk)
    stored = _answer(first, {}, first[0], "stopped", None, "40")
    for paper in ([printed("Telma", "40 mg")], [printed("Pan", "40 mg")], None):
        found = answered(made(spoken, paper, talk, stored=stored), stored)
        (row,) = [x for x in found if x.compared and x.compared.heard]
        assert (row.needs, row.answer) == (True, None)
        assert row.before == Before("stopped", None, "40", "Telma")
    back = answered(made(spoken, [printed("Telma", "80 mg")], talk, stored=stored), stored)
    assert back[0].answer == Answer("stopped", None, "40")


def test_a_line_about_two_strengths_names_both_and_guesses_none():
    stored = _answer(first := made([_BOTH], None, _TWO), {}, first[0], "stopped")
    found = answered(made([_BOTH], _SPLIT, _TWO, stored=stored), stored)
    kept = found[2]
    assert kept.kept_about == "Telma forty / eighty"
    assert kept.before == Before("stopped", None, None, "Telma")
    assert answer_for(kept, "stopped", "Telma", None, DAY).dose is None


def test_settled_lines_say_in_which_order_a_person_answered():
    # one medicine on two lines, which are answered with the opposite of each other
    talk = said("Telma forty at noon.", "Telma forty at night.", "Amlong five.")
    twice = [med("Telma", "forty"), med("Telma", "forty", at=(2,)), med("Amlong", "five", at=(3,))]
    paper = [printed("Telma", "40 mg"), printed("Amlong", "5 mg")]

    def settled(*taps) -> list[tuple]:
        stored: dict = {}
        for n, choice in taps:
            found = answered(made(twice, paper, talk, stored=stored), stored)
            stored = _answer(found, stored, found[n], choice)
        lines = settle(answered(made(twice, paper, talk, stored=stored), stored), stored)
        assert settled_from(json.loads(json.dumps(settled_to_data(lines)))) == lines
        assert [x.by_person for x in lines] == [x.order is not None for x in lines]
        told = sorted((x for x in lines if x.order), key=lambda x: x.order)
        assert [x.name for x in lines if x.order is None] == ["Amlong"]  # nobody was asked
        return [(x.clips[0].number, x.choice) for x in told]

    assert settled((0, "stopped"), (1, "heard")) == [(1, "stopped"), (2, "heard")]
    assert settled((1, "heard"), (0, "stopped")) == [(2, "heard"), (1, "stopped")]
    # an answer that is changed was given last
    assert settled((0, "ask"), (1, "heard"), (0, "stopped")) == [(2, "heard"), (1, "stopped")]


def test_one_printed_medicine_in_two_strengths_keeps_both_answers():
    talk = said("The Ecosprin seventy five you stop, one fifty goes on.")
    paper = [printed("Ecosprin", "75 mg"), printed("Ecosprin", "150 mg")]
    first = made([], paper, talk)
    stored = record(first, {}, first[0], answer_for(first[0], "stopped", None, None, DAY))
    stored = record(first, stored, first[1], answer_for(first[1], "paper", None, None, DAY))
    after = answered(made([], paper[1:], talk, stored=stored), stored)
    (kept,) = [x for x in after if x.before and x.before.choice == "stopped"]
    assert (kept.part, kept.needs, kept.before.name) == ("unplaced", True, "Ecosprin")


def test_two_stopped_medicines_of_one_sentence_have_a_line_each():
    talk = said("Stop the Ecosprin and the Pan.")
    paper = [printed("Ecosprin", "75 mg"), printed("Pan", "40 mg")]
    first = made([], paper, talk)
    stored = record(first, {}, first[0], answer_for(first[0], "stopped", None, None, DAY))
    stored = record(first, stored, first[1], answer_for(first[1], "stopped", None, None, DAY))
    after = answered(made([], None, talk, stored=stored), stored)
    assert sorted(x.before.name for x in after if x.before) == ["Ecosprin", "Pan"]
    assert len({x.key for x in after}) == len(after)


# -- a settled line says why its row was asked -----------------------------------------------------


@pytest.mark.parametrize(
    ("more", "why"),
    [({"same_day": False}, "another_day"), ({"failed": ("medicines",)}, "not_all_read")],
)
def test_a_settled_line_keeps_why_its_row_was_asked(more, why):
    found = made([], [printed("Metformin", "500 mg")], said("Walk daily."), **more)
    kept = settle(answered(found, {}), {})[0]
    assert (kept.choice, why in kept.why) == ("not_heard", True)
    assert settled_from(settled_to_data([kept])) == [kept]


# -- every clear line that names a medicine without a row ------------------------------------------


@pytest.mark.parametrize(
    "text",
    [
        "Leave the Telma, take Amlong five.",
        "Amlong five, not the Telma.",
        "Telma is over, now Amlong five.",
        "You can skip Telma, Amlong five is enough.",
        "Amlong five, Telma not required.",
        "Take Amlong five with the Telma you have.",
    ],
)
def test_a_line_in_a_row_that_names_another_medicine_is_asked(text):
    found = made(
        [med("Amlong", "five", change="new")],
        [printed("Amlong", "5 mg")],
        said(text),
        own=["Telma"],
    )
    assert [x.words for x in only(found, "unplaced")] == [text]


def test_a_misheard_spelling_of_the_rows_own_name_is_not_asked_twice():
    found = made(
        [med("Ecosprine", "seventy five", change="stopped")],
        None,
        said("Stop the Ecosprine seventy five."),
        own=["Ecosprin"],
    )
    assert only(found, "unplaced") == []


def test_a_row_that_was_no_medicine_keeps_nothing_that_was_said_of_it():
    talk = said("Take Zinc forty after the fight.")
    spoken = [med("Zinc", "forty", change="new", timing="after the fight")]
    found = made(spoken, None, talk)
    stored = record(found, {}, found[0], answer_for(found[0], "not_medicine", None, None, DAY))
    lines = settled_to_data(settle(answered(found, stored), stored))
    (line,) = without_words({SETTLED: lines})[SETTLED]["lines"]
    assert (line["choice"], line["name"], line["heard"], line["words"]) == (
        "not_medicine",
        None,
        None,
        "",
    )
    assert [c["words"] for c in line["clips"]] == [""]
    assert "Zinc" not in json.dumps(line) and "fight" not in json.dumps(line)


# -- a number without its unit is the strength only when nothing else is meant by it -------------


@pytest.mark.parametrize(
    ("medicine", "text"),
    [
        (("Telma", "2 mg"), "Telma 2 tablets"),
        (("Azee", "5 mg"), "Azee 5 days"),
        (("Telma", "40 mg"), "Telma 40 H"),
        (("Telma", "40 mg"), "Telma 40-H"),
        (("Telma", "40 mg"), "Telma 40 (H)"),
        (("Telma", "40"), "Telma 40 H"),
        (("Azee", "5"), "Azee 5 days"),
        (("Telma", "40"), "Telma 40 mg + 12.5 mg"),
        (("Telma", "40 mg"), "Telma 40 AT"),
        (("Telma", "40 mg"), "Telma 40%"),
    ],
)
def test_a_number_that_something_else_follows_is_no_strength(medicine, text):
    assert at(placed([printed(*medicine)], box(0, text, 0.3))) == [None]


@pytest.mark.parametrize("dose", ["40 mg", "40"])
@pytest.mark.parametrize(
    "text",
    [
        "Telma 40-AM",
        "Telma 40 (AM)",
        "Telma 40 + 12.5",
        "Telma 40-5",
        "Telma 40, 80",
        "Telma 40-5-12.5",
        "Telma 40-5-1-25",
        "Telma 40 - 1 tab",
        "Telma 40 | 30",
    ],
)
def test_a_mark_that_something_goes_on_after_leaves_the_number_no_strength(dose, text):
    assert at(placed([printed("Telma", dose)], box(0, text, 0.3))) == [None]


@pytest.mark.parametrize(
    "text",
    [
        "Telma 40",
        "Telma 40.",
        "Telma (40)",
        "Telma 40 1-0-1",
        "Telma 40 ½-0-½",
        "Telma 40 (1-0-1)",
        "Telma 40-1-0-1",
        "Telma 40, OD",
        "Telma 40 BD",
        "Telma 40 once daily",
        "Telma-40 at night",
        "Telma 40 after food",
        "Telma 40 x 30 days",
        "Telma 40 for 30 days",
        "Telma 40 - 2 weeks",
    ],
)
@pytest.mark.parametrize("dose", ["40 mg", "40"])
def test_a_timing_or_a_duration_after_the_number_leaves_it_the_strength(dose, text):
    assert at(placed([printed("Telma", dose)], box(0, text, 0.3))) == [(1, 0.3, 0.32, 0.1, 0.4)]


@pytest.mark.parametrize("text", ["Telma 40 mg", "1. Telma 40 mg 1-0-0", "Telma 40mg x 30 days"])
def test_a_strength_read_without_its_unit_is_found_with_it(text):
    assert at(placed([printed("Telma", "40")], box(0, text, 0.3))) == [(1, 0.3, 0.32, 0.1, 0.4)]


# -- the lines of a row that say something about its medicine --------------------------------------


def main_of(line: Line) -> list[int]:
    return [c.number for c in line.clips if c.main]


def test_of_ten_lines_the_three_that_matter_are_main():
    talk = said(
        "Continue Telma forty.",
        "She is more regular than I am.",
        "Good.",
        "Take it in the morning with water.",
        "It was forty before too.",
        "One tablet every day.",
        "I walk in the park near the lake.",
        "And in March we stop it.",
        "For forty days it was very hot.",
        "Is that clear?",
    )
    (row,) = made([med("Telma", "forty", at=tuple(range(1, 11)))], None, talk)
    assert len(row.clips) == 10  # none is dropped
    assert main_of(row) == [1, 5, 8]


@pytest.mark.parametrize(
    ("text", "main"),
    [
        ("The Telmaa in the morning.", True),  # as nearly as the comparison finds a name
        ("Yes, 40 mg.", True),
        ("Then we discontinue.", True),
        ("Actually we wait.", True),
        ("We go up to a higher one.", True),
        ("Instead of that take Losar.", True),
        ("We change it to Losar.", True),
        ("Not that, Losar we start.", True),
        ("Now Losar and not the old one.", True),
        ("After dinner is fine.", False),
        ("Eighty is for your wife.", False),  # none of its own strengths
        ("No need.", True),
    ],
)
def test_a_line_is_main_for_the_name_a_strength_a_stop_or_a_change(text, main):
    row, *rest = made([med("Telma", "forty", at=(1, 2))], None, said("Take Telma forty.", text))
    assert main_of(row) == ([1, 2] if main else [1])
    # the old one ends in the line that names another: the row does not answer for it
    also = [["Now Losar and not the old one."]] if "old one" in text else []
    assert [[c.words for c in x.clips] for x in rest] == also


def test_one_tablet_is_not_the_strength_of_one_milligram():
    talk = said("Amaryl.", "One before breakfast.", "One tablet, one small cup of water.")
    amaryl = SpokenMedicine("Amaryl", (Dose("One", 2, False),), None, None, "new", "new", (1, 2, 3))
    (row,) = made([amaryl], None, talk)
    assert main_of(row) == [1, 2]  # the line its strength was heard in always is


def test_a_name_that_runs_on_over_the_end_of_a_line_is_main_in_both():
    talk = said("For the pressure take Telma", "H in the morning.", "With water.")
    (row,) = made([med("Telma H", at=(1, 2, 3))], None, talk)
    assert main_of(row) == [1, 2]


def test_a_name_that_runs_on_into_a_line_of_no_row_is_main():
    talk = said("Then you take Eco", "sprin at noon.", "With water.", "Sleep well.")
    (row,) = made([med("Ecosprin", at=(1, 3))], None, talk)
    assert main_of(row) == [1]


def test_the_heard_and_the_printed_name_of_a_row_both_count():
    talk = said("Take Rosuvast ten.", "The vastatin with water.", "Sleep well.")
    (row,) = made([med("Rosuvast", "ten", at=(1, 2, 3))], [printed("Rosuvastatin", "10 mg")], talk)
    assert (row.compared.state, main_of(row)) == ("close", [1, 2])


@pytest.mark.parametrize(
    "line",
    [
        "Eighty from Monday.",
        "We double it to eighty.",
        "Then from Monday half of it.",
        "Reduce it, twenty is enough.",
    ],
)
def test_the_line_that_raised_the_doubt_is_main(line):
    (row,) = drafted("Telma", "forty", "40 mg", line, "Sleep well.")
    assert ("doubt" in row.compared.why, main_of(row)) == (True, [1, 2])


def test_a_line_with_the_strength_of_another_medicine_is_not():
    talk = said("Take Telma forty.", "Then five after lunch.", "Then nine.", "Amlong five.")
    found = made(
        [med("Telma", "forty", at=(1, 2, 3), doubt=True), med("Amlong", "five", at=(4,))],
        None,
        talk,
    )
    assert main_of(found[0]) == [1, 3]


@pytest.mark.parametrize("name", ["Pan", "Omez", "Dolo"])
def test_everyday_words_do_not_name_a_short_medicine(name):
    talk = said(
        f"Take {name} forty.",
        "Half an hour before food.",
        "The pain is less.",
        "Come some day, home food is good.",
        "Do lots of walking.",
        f"And {name} on Sundays too.",
    )
    (row,) = made([med(name, "forty", at=(1, 2, 3, 4, 5, 6))], None, talk)
    assert main_of(row) == [1, 6]


@pytest.mark.parametrize(
    ("name", "dose", "paper", "line", "why"),
    [
        ("Dolo", "six fifty", "650 mg", "The Dollo one thousand from Monday.", "other_line"),
        ("Omez", "twenty", "20 mg", "Omes forty from Monday.", "other_line"),
        ("Pan D", "forty", "40 mg", "Pan eighty from Monday.", "other_line"),
        ("Pan", "forty", "40 mg", "Paan MV at night.", "name"),
    ],
)
def test_the_line_with_a_name_heard_wrong_that_is_asked_about_is_main(name, dose, paper, line, why):
    talk = said(f"Take {name} {dose}.", "The pain is less.", "Do lots of walking.", "Good.", line)
    (row,) = made([med(name, dose, at=(1, 2, 3, 4))], [printed(name, paper)], talk)
    assert (row.compared.why, main_of(row)) == ((why,), [1, 5])


@pytest.mark.parametrize("name", ["Telmaa", "Tellma"])
def test_and_so_is_its_number_in_the_next_line(name):
    talk = said("Take Telma forty.", "Sleep well.", f"The {name}", "eighty from Monday.")
    (row,) = made([med("Telma", "forty")], [printed("Telma", "40 mg")], talk)
    assert (row.compared.why, main_of(row)) == (("other_line",), [1, 4])


def test_the_lines_that_seem_to_name_a_printed_medicine_are_main():
    talk = said("The Dollo six fifty at night.", "Do lots of walking.", "The Dollo, you know.")
    (row,) = made([], [printed("Dolo", "650 mg")], talk)
    assert (row.compared.why, main_of(row)) == (("not_listed",), [1, 3])


@pytest.mark.parametrize("change", ["stopped", "mentioned"])
def test_all_lines_are_main_when_none_says_the_change_that_is_asked(change):
    talk = said("Take Telma forty.", "Leave that one.", "Only when it hurts.")
    (row,) = made([med("Telma", "forty", at=(1, 2, 3), change=change)], None, talk)
    assert ("change" in row.compared.why, main_of(row)) == (True, [1, 2, 3])


@pytest.mark.parametrize("line", ["We stop that one.", "Actually leave it."])
def test_the_line_that_says_the_change_is_enough(line):
    talk = said("Take Telma forty.", line, "Walk daily.", "Only when it hurts.")
    (row,) = made([med("Telma", "forty", at=(1, 2, 3, 4), change="stopped")], None, talk)
    assert main_of(row) == [1, 2, 4]  # "it" may be the medicine, and a row that asks shows that


def test_the_only_line_of_a_row_is_main():
    (row,) = made([med("Telma", at=(1,))], None, said("The white one in the morning."))
    assert main_of(row) == [1]


def test_a_row_can_have_no_main_line_and_keeps_them_all():
    talk = said("The white one in the morning.", "With water.")
    (row,) = made([med("Telma", at=(1, 2))], None, talk)
    assert ([c.number for c in row.clips], main_of(row)) == ([1, 2], [])


def test_the_lines_of_everything_that_is_no_medicine_row_are_main():
    talk = said(
        "Take Telma forty.",
        "That white one, leave it.",
        "Do a sugar test",
        "and one for the kidneys.",
        "Come back after two weeks.",
        "Stop it.",
        "Walk daily.",
        "Sleep well.",
        unheard=(6, 7),
    )
    picks = [
        Pick("tests", (3, 4), "sugar test and one for the kidneys"),
        Pick("next_visit", (5,), "after two weeks"),
        Pick("findings", (7, 8), "Walk daily. Sleep well"),
    ]
    unplaced = [Pick("medicines", (2, 3), "That white one, leave it.")]
    found = made([med("Telma", "forty")], None, talk, picks, unplaced)
    others = [x for x in found if x.part != "medicine"]
    assert {x.part for x in others} == {"unplaced", "doubted", "test", "next_visit", "finding"}
    assert all(c.main for x in others for c in x.clips)


def test_which_lines_are_main_is_no_part_of_the_key(monkeypatch):
    talk = said("Take Telma forty.", "Sleep well.")
    (row,) = made([med("Telma", "forty", at=(1, 2))], None, talk)
    stored = record([row], {}, row, Answer("ask"))
    monkeypatch.setattr("household_vault.visits.note.sentences_naming", lambda *_: {1, 2})
    forget()
    (after,) = answered(made([med("Telma", "forty", at=(1, 2))], None, talk, stored=stored), stored)
    forget()
    assert (main_of(row), main_of(after)) == ([1], [1, 2])
    assert (after.key, after.answer) == (row.key, Answer("ask"))


def test_a_visit_confirmed_before_lines_were_main_is_still_read():
    talk = said("Take Telma forty.", "Sleep well.")
    found = made([med("Telma", "forty", at=(1, 2))], None, talk)
    stored = record(found, {}, found[0], Answer("ask"))
    data = json.loads(json.dumps(settled_to_data(settle(answered(found, stored), stored))))
    assert [c["main"] for c in data["lines"][0]["clips"]] == [True, False]
    for clip in data["lines"][0]["clips"]:
        del clip["main"]
    assert [c.main for c in settled_from(data)[0].clips] == [True, True]


# -- one medicine under two names ------------------------------------------------------------------


def heard_and_printed(medicines, paper, text="Telma forty at night.", **more) -> list[Line]:
    return answered(made(medicines, paper, said(text), **more), {})


def test_a_heard_and_a_printed_medicine_of_one_strength_are_both_asked():  # S24
    heard, paper = heard_and_printed([med("Telma", "forty")], [printed("Pan", "40 mg")])
    assert [x.compared.state for x in (heard, paper)] == ["only_heard", "only_paper"]
    assert heard.compared.why == ("not_on_paper", "other_name")
    assert paper.compared.why == ("other_name",)
    # each says what the other is called there, and nothing says that they are the same
    assert heard.compared.other_names == ("Pan 40 mg",)
    assert paper.compared.other_names == ("Telma forty",)
    assert (heard.answer, paper.answer, left([heard, paper])) == (None, None, 2)
    assert ids(paper) == ["paper", "stopped", "mentioned", "typed", "ask"]
    assert (heard.beside, paper.beside) == (None, heard.key)


@pytest.mark.parametrize("row", [0, 1])
@pytest.mark.parametrize("choice", ["stopped", "mentioned", "typed", "ask"])
def test_an_answer_to_one_of_the_two_changes_nothing_on_the_other(row, choice):
    medicines, paper = [med("Telma", "forty")], [printed("Pan", "40 mg")]
    talk = said("Telma forty at night.")
    found = answered(made(medicines, paper, talk), {})
    text = "Dolo" if choice == "typed" else None
    stored = record(found, {}, found[row], answer_for(found[row], choice, text, None, DAY))
    after = answered(made(medicines, paper, talk, stored=stored), stored)
    assert after[1 - row] == found[1 - row]
    assert (after[row].answer.choice, left(after)) == (choice, 1)
    if choice == "stopped":
        stops = [(x.name, x.dose) for x in settle(after, stored) if x.choice == "stopped"]
        assert stops == [[("Telma", "forty")], [("Pan", "40 mg")]][row]


def _nowhere(medicines, paper, *choices: str | None) -> list[int]:
    """The rows whose medicine the note would not have, by where they stand, when the rows get
    these answers. None leaves one open."""
    talk = said("Telma forty at night.")
    stored: dict = {}
    found = answered(made(medicines, paper, talk), stored)
    for line, choice in zip(found, choices, strict=True):
        if choice is not None:
            text = "Dolo" if choice == "typed" else None
            stored = _answer(found, stored, line, choice, text)
    found = answered(made(medicines, paper, talk, stored=stored), stored)
    return [[x.key for x in found].index(key) for key in nowhere(found)]


_SAME = "mentioned"  # "Same as ...", where the row has another name


@pytest.mark.parametrize("has", ["stopped", "typed", "ask", "paper"])
def test_one_row_of_a_medicine_under_two_names_has_to_have_it(has):
    pair = ([med("Telma", "forty")], [printed("Pan", "40 mg")])
    assert _nowhere(*pair, _SAME, _SAME) == [0, 1]
    assert _nowhere(*pair, _SAME, has) == []
    assert _nowhere(*pair, "heard" if has == "paper" else has, _SAME) == []
    # one that is open may still have it
    assert _nowhere(*pair, _SAME, None) == _nowhere(*pair, None, _SAME) == []


def _ways_to_be_medicines(rows: Sequence[int]) -> Iterator[list[set[int]]]:
    """Each way in which these rows can be medicines: every row in one, rows in the same set being
    one and the same."""
    if not rows:
        yield []
        return
    for medicines in _ways_to_be_medicines(rows[1:]):
        yield [{rows[0]}, *medicines]
        for n, same in enumerate(medicines):
            yield [*medicines[:n], {rows[0], *same}, *medicines[n + 1 :]]


@pytest.mark.parametrize(
    ("heard", "on_paper"), [(h, p) for h in (1, 2, 3) for p in (1, 2, 3) if h + p <= 5]
)
def test_true_answers_never_lose_a_medicine_and_some_can_be_saved(heard, on_paper):
    """This starts from what the medicines are and knows no rule. For each such truth a person
    gives any answers that are true. When the visit can be saved with them, each medicine is on a
    row that keeps it. And there is always a way: the printed rows as printed, and "Same as ..." on
    the heard ones that are one of them."""
    names = ("Telma", "Dolo", "Losar")[:heard], ("Pan", "Amlong", "Ecosprin")[:on_paper]
    paper = [printed(name, "40 mg") for name in names[1]]
    found = made([med(name, "forty") for name in names[0]], paper, said("Forty at night."))
    rows = [replace(x, answer=None) for x in only(found, "medicine")]
    was_heard = [x.compared.paper is None for x in rows]
    assert (sum(was_heard), len(rows)) == (heard, heard + on_paper)
    assert all(len(x.compared.other_names) in (heard, on_paper) for x in rows)

    spoken = [n for n in range(len(rows)) if was_heard[n]]
    noises = chain.from_iterable(combinations(spoken, k) for k in range(heard + 1))
    for noise in noises:  # what was taken for a medicine and is none
        for medicines in _ways_to_be_medicines([n for n in range(len(rows)) if n not in noise]):
            true: list[list[str]] = [["not_medicine"] for _ in rows]
            way_out = ["not_medicine" for _ in rows]
            for same in medicines:
                other_name = len({was_heard[n] for n in same}) == 2
                for n in same:
                    true[n] = ["heard" if was_heard[n] else "paper"]
                    true[n] += ["mentioned"] * other_name
                    way_out[n] = true[n][-1 if was_heard[n] else 0]
            saved = []
            for choices in product(*true):
                given = [Answer(choice, None, None) for choice in choices]
                if not nowhere([replace(x, answer=y) for x, y in zip(rows, given, strict=True)]):
                    saved.append(list(choices))
                    kept = {n for n, choice in enumerate(choices) if choice in ("heard", "paper")}
                    assert all(same & kept for same in medicines), (medicines, choices)
            assert way_out in saved, (medicines, way_out)


def test_a_printed_medicine_is_not_the_other_one_when_that_is_no_medicine():
    pair = ([med("Telma", "forty")], [printed("Pan", "40 mg")])
    assert _nowhere(*pair, "not_medicine", _SAME) == [1]
    assert _nowhere(*pair, "not_medicine", "paper") == []


def test_two_printed_and_one_heard():
    three = ([med("Pan", "forty")], [printed("Pantium", "40 mg"), printed("Telma", "40 mg")])
    assert _nowhere(*three, _SAME, _SAME, _SAME) == [0, 1, 2]
    # Pan and Pantium may be one medicine and Telma another
    assert _nowhere(*three, _SAME, _SAME, "paper") == [0, 1]
    assert _nowhere(*three, _SAME, "paper", _SAME) == [0, 2]
    assert _nowhere(*three, _SAME, _SAME, None) == [0, 1]
    assert _nowhere(*three, _SAME, "paper", "paper") == []
    assert _nowhere(*three, "heard", _SAME, "paper") == []
    assert _nowhere(*three, "heard", _SAME, _SAME) == []
    assert _nowhere(*three, "not_medicine", _SAME, "paper") == [1]


def test_two_heard_and_one_printed():
    three = ([med("Telma", "forty"), med("Telmikind", "forty")], [printed("Pan", "40 mg")])
    assert _nowhere(*three, _SAME, _SAME, _SAME) == [0, 1, 2]
    # Telmikind and Pan may be one medicine and Telma another
    assert _nowhere(*three, "heard", _SAME, _SAME) == [1, 2]
    assert _nowhere(*three, _SAME, "stopped", _SAME) == [0, 2]
    assert _nowhere(*three, _SAME, None, _SAME) == [0, 2]
    # all three are one medicine, and the printed row has it
    assert _nowhere(*three, _SAME, _SAME, "paper") == []
    assert _nowhere(*three, "heard", _SAME, "paper") == []
    # one that is no medicine has none, and the other one can still have it
    assert _nowhere(*three, _SAME, "not_medicine", _SAME) == [0, 2]
    assert _nowhere(*three, "not_medicine", "not_medicine", _SAME) == [2]
    assert _nowhere(*three, "not_medicine", None, _SAME) == []


def test_two_heard_and_two_printed():
    """One of each is kept, and the other two call each other the same. When these are one
    medicine it is on no row. When each is one with a kept row nothing is missing, but no row says
    which one it is the same as, so that is refused as well."""
    four = (
        [med("Telma", "forty"), med("Zosec", "forty")],
        [printed("Cresar", "40 mg"), printed("Pantium", "40 mg")],
    )
    assert _nowhere(*four, _SAME, "heard", _SAME, "paper") == [0, 2]
    assert _nowhere(*four, "heard", _SAME, _SAME, "paper") == [1, 2]
    # the way out of both
    assert _nowhere(*four, _SAME, "heard", "paper", "paper") == []
    assert _nowhere(*four, _SAME, _SAME, "paper", "paper") == []


def test_two_that_only_a_third_row_joins():
    """ "80 mg-5" can be read in two ways, and may be either of two that differ in strength."""
    heard = [med("Telma AM", "80/5"), med("Telma", "eighty")]
    three = (heard, [printed("Telsartan", "80 mg-5")])
    assert _nowhere(*three, _SAME, _SAME, _SAME) == [0, 1, 2]
    assert _nowhere(*three, "heard", _SAME, _SAME) == [1, 2]
    assert _nowhere(*three, _SAME, _SAME, "paper") == []


def test_of_two_such_medicines_the_rows_of_the_one_that_is_nowhere_are_named():
    heard = [med("Telma", "forty"), med("Amlodipine", "five")]
    four = (heard, [printed("Pan", "40 mg"), printed("Amlong", "5 mg")])
    assert _nowhere(*four, _SAME, _SAME, _SAME, _SAME) == [0, 1, 2, 3]
    assert _nowhere(*four, _SAME, _SAME, _SAME, "paper") == [0, 1]
    assert _nowhere(*four, "heard", _SAME, _SAME, _SAME) == [2, 3]


@pytest.mark.parametrize("paper", [None, [printed("Pan", "20 mg")]])
def test_a_medicine_without_another_name_may_be_only_mentioned(paper):
    rest = [None] * len(paper or [])
    assert _nowhere([med("Telma", "forty")], paper, "mentioned", *rest) == []


def test_rows_that_stand_between_keep_the_two_side_by_side():
    found = made(
        [med("Telma", "forty"), med("Dolo", "six fifty", at=(2,))],
        [printed("Dolo", "650 mg"), printed("Pan", "40 mg")],
        said("Telma forty at night.", "Dolo six fifty."),
    )
    names = [(x.compared.heard or x.compared.paper).name for x in found]
    assert (names, [x.beside for x in found]) == (
        ["Telma", "Pan", "Dolo"],
        [None, found[0].key, None],
    )


@pytest.mark.parametrize(
    "dose", ["5 mg tab", "5 mg tablet", "5 mg OD", "5mg tab. OD", "5 mg 1-0-1", "5 mg x 30 days"]
)
def test_a_form_or_a_timing_printed_behind_the_unit_hides_no_strength(dose):
    found = heard_and_printed(
        [med("amlodipine", "5 mg")], [printed("Amlong", dose)], "I am starting amlodipine 5 mg."
    )
    names = [x.compared.other_names for x in found]
    assert (names, left(found)) == ([(f"Amlong {dose}",), ("amlodipine 5 mg",)], 2)


@pytest.mark.parametrize("dose", ["80 mg-5", "80 mg 5", "80 mg/5", "80/5 mg OD"])
def test_a_strength_in_two_parts_is_seen_however_it_is_printed(dose):
    found = heard_and_printed(
        [med("Telma AM", "80/5")], [printed("Telsartan A", dose)], "Take Telma AM 80/5."
    )
    assert [x.compared.other_names for x in found] == [(f"Telsartan A {dose}",), ("Telma AM 80/5",)]


@pytest.mark.parametrize(
    ("dose", "paper"),
    [
        ("40/12.5", "40 mg/12.5 mg"),
        ("40/12.5", "40 mg-12.5"),
        ("40/12.5", "40/12.5 mg"),
        ("40 mg/12.5 mg", "40/12.5"),
    ],
)
def test_a_second_part_with_a_decimal_is_one_number(dose, paper):
    found = heard_and_printed(
        [med("Telma H", dose)], [printed("Telsartan H", paper)], f"Take Telma H {dose}."
    )
    names = [x.compared.other_names for x in found]
    assert names == [(f"Telsartan H {paper}",), (f"Telma H {dose}",)]
    assert left(found) == 2


@pytest.mark.parametrize(
    ("dose", "paper"),
    [
        ("40/12.5", "40/12.5 mg"),
        ("40/12.5", "40 mg/12.5 mg"),
        ("40/12.5", "40 mg-12.5"),
        ("2.5/12.5", "2.5/12.5 mg"),
        ("2.5/12.5", "2.5 mg/12.5 mg"),
    ],
)
def test_a_strength_with_a_decimal_that_the_paper_prints_is_not_asked(dose, paper):
    (line,) = drafted("Telma H", dose, paper)
    assert (line.compared.state, line.compared.why, line.needs) == ("same", (), False)


@pytest.mark.parametrize("paper", ["80/12.5 mg", "80 mg/12.5 mg"])
def test_a_strength_with_a_decimal_is_asked_when_the_paper_prints_another(paper):
    (line,) = drafted("Telma H", "40/12.5", paper)
    assert ("strength" in line.compared.why, line.needs) == (True, True)


@pytest.mark.parametrize(("dose", "other"), [("40/5", "80/5"), ("40/12.5", "80/12.5")])
@pytest.mark.parametrize(
    "talk",
    [
        "From now the {} tablet.",
        "From now {} tablets.",
        "From now {} a day.",
        "The {} capsule from now.",
        "{} days and nights.",
        "{} from Monday.",
        "Take {} daily.",
    ],
)
def test_a_strength_in_two_parts_is_never_a_count(talk, dose, other):
    paper = f"{dose} mg"
    assert left(drafted("Telma AM", dose, paper, talk.format(other)))
    assert left(drafted("Telma AM", dose, paper, talk.format(dose))) == 0


@pytest.mark.parametrize(
    "talk",
    [
        "Take half a tablet.",
        "Take 1/2 tablet.",
        "Take 1 1/2 tablets.",
        "Take 1/4 tablet.",
        "Take 3/4 tablet.",
        "Take 1/3 tablet.",
        "Take it for 2/3 days.",
        "Drink 2/3 a glass of water.",
    ],
)
def test_a_fraction_beside_a_strength_in_two_parts_is_a_count(talk):
    assert left(drafted("Telma AM", "40/5", "40/5 mg", talk)) == 0


@pytest.mark.parametrize("talk", ["Take 5/6 tablets.", "Take 1/1 tablet.", "For 10/15 days."])
def test_any_other_number_with_a_slash_is_asked(talk):
    assert left(drafted("Telma AM", "40/5", "40/5 mg", talk))


@pytest.mark.parametrize(
    "talk",
    [
        "Do not skip it.",
        "Never skip it.",
        "Do not leave it out.",
        "Do not pause it.",
        "Skip breakfast on that day.",
        "Every day without skipping it.",
        "Leave it there.",
    ],
)
def test_what_is_no_stop_beside_a_strength_is_not_asked(talk):
    assert left(drafted("Telma", "forty", "40 mg", talk)) == 0


JOINED = [
    *("{a} / {b}", "{a} by {b}", "{a}-{b}", "{a} slash {b}", "{a} plus {b}", "{a}+{b}"),
    *("{A} by {B}", "{A} slash {B}"),
]
IN_WORDS = {"40": "forty", "5": "five", "12.5": "twelve point five", "80": "eighty"}


def joined(form: str, a: str, b: str) -> str:
    return form.format(a=a, b=b, A=IN_WORDS[a], B=IN_WORDS[b])


@pytest.mark.parametrize("form", JOINED)
@pytest.mark.parametrize(
    ("dose", "paper", "a", "b", "talk"),
    [
        ("forty", "40 mg", "40", "5", "From now the {} tablet."),
        ("forty", "40 mg", "40", "5", "From now {} tablets."),
        ("forty", "40 mg", "40", "5", "Take the {} capsule from tomorrow."),
        ("40", "40 mg", "40", "12.5", "From now {} tablets."),
        ("five", "5 mg", "5", "40", "From now {} tablets."),
    ],
)
def test_a_second_part_is_no_count_however_it_is_written(form, dose, paper, a, b, talk):
    assert left(drafted("Telma", dose, paper, talk.format(joined(form, a, b))))


@pytest.mark.parametrize("form", JOINED)
def test_a_strength_in_two_parts_is_the_same_however_it_is_written(form):
    dose = joined(form, "40", "5")
    (line,) = drafted("Telma AM", dose, "40/5 mg")
    assert (line.compared.state, line.compared.why, line.needs) == ("same", (), False)
    assert [x.words for x in line.compared.heard.doses] == [dose]
    assert left(drafted("Telma AM", dose, "80/5 mg"))
    assert left(drafted("Telma AM", "40/5", "40/5 mg", f"From now {dose} tablets.")) == 0
    other = joined(form, "80", "5")
    assert left(drafted("Telma AM", "40/5", "40/5 mg", f"From now {other} tablets."))


@pytest.mark.parametrize("form", ["AM{}", "AM{} tablets", "the AM{} tablet", "Telma AM{} at night"])
@pytest.mark.parametrize(("dose", "other"), [("40/5", "80/5"), ("40 by 5", "80 by 5")])
def test_a_strength_in_two_parts_that_is_written_onto_the_name_is_one(form, dose, other):
    asked = drafted("Telma AM", "40/5", "40/5 mg", f"From now {form.format(other)}.")
    same = drafted("Telma AM", "40/5", "40/5 mg", f"From now {form.format(dose)}.")
    assert (left(asked) > 0, left(same)) == (True, 0)


@pytest.mark.parametrize("name", ["Telma AM", "Telma AM40/5"])
@pytest.mark.parametrize(("paper", "asks"), [("40/5 mg", 0), ("80/5 mg", 1)])
def test_a_medicine_said_with_its_strength_written_onto_it_is_compared(name, paper, asks):
    talk = said("Take Telma AM40/5 at night.")
    given = {"name": name, "doses": ["40/5"], "timing": None, "duration": None}
    given |= {"change": "new", "sentences": [1]}
    found = draft(
        talk,
        lambda system, user, schema: {"found": [given] if schema["title"] == "medicines" else []},
    )
    rows = made(found.medicines, [printed("Telma AM", paper)], talk, unplaced=found.unplaced)
    assert [m.name for m in found.medicines] == ["Telma AM"]
    assert left(answered(rows, {})) == asks


@pytest.mark.parametrize(
    "rest",
    [
        "40 - 1 tablet in the morning",
        "40 - one tablet in the morning",
        "40 \u2013 1 capsule at night",
        "40 - 30 days",
        "forty - thirty days",
        "40 - 1 month",
        "40 - 2 times a day",
    ],
)
def test_a_count_after_a_dash_is_no_part_of_a_strength(rest):
    dose = rest.split()[0]
    (line,) = drafted("Telma", dose, "40 mg", f"Take Telma {rest}.")
    assert (line.compared.why, line.needs) == ((), False)
    assert [x.words for x in line.compared.heard.doses] == [dose]


@pytest.mark.parametrize(
    "talk",
    [
        "From now the 40 - 5 tablet.",
        "From now 40 - 5 tablets.",
        "From now the 40-1 tablet.",
        "From now 40 - 5 day and night.",
        "From now 40 by 1 tablet.",
    ],
)
def test_a_dash_before_what_may_be_a_strength_is_still_asked(talk):
    assert left(drafted("Telma", "40", "40 mg", talk))


@pytest.mark.parametrize("talk", ["Vitamin D3 is low.", "Take B12 too."])
def test_a_number_of_a_name_is_no_strength(talk):
    assert left(drafted("Telma", "forty", "40 mg", talk)) == 0


@pytest.mark.parametrize("talk", ["Walk 40-45 minutes.", "For 40-45 days.", "Not one by one."])
def test_a_length_of_time_beside_the_same_number_is_not_asked(talk):
    assert left(drafted("Telma", "forty", "40 mg", talk)) == 0


@pytest.mark.parametrize("word", ["till", "until", "since", "on", "by"])
def test_a_day_and_a_month_are_asked_like_a_strength(word):
    assert left(drafted("Telma", "forty", "40 mg", f"Take it {word} 12/5."))
    assert left(drafted("Telma", "forty", "40 mg", f"Take it {word} 31/12 as before."))


@pytest.mark.parametrize(
    "talk",
    [
        "From now you are on 10/5.",
        "I put you on 10/5 at night.",
        "You go up by 10/5.",
        "We go up till 10/5.",
        "We go up till 10/5 tablets.",
    ],
)
@pytest.mark.parametrize(
    ("name", "dose", "paper"),
    [("Telma", "forty", "40 mg"), ("Telma AM", "40/2", "40/2 mg"), ("Amlong", "five", "5 mg")],
)
def test_a_new_strength_that_could_be_a_date_is_asked(talk, name, dose, paper):
    assert left(drafted(name, dose, paper, talk))


@pytest.mark.parametrize(
    "talk",
    [
        "Stop till 12/5.",
        "Hold till 12/5.",
        "Now stop till 12/5.",
        "Stop until 12/5, then start again.",
        "Do not take till 12/5.",
        "Do not continue until 12/5.",
        "Not to be taken till 12/5.",
        "Skip till 12/5.",
        "Nothing till 12/5.",
        "Double till 12/5.",
        "Twice a day till 12/5.",
        "Take till 12/5 and then stop.",
        "Stopped since 12/5.",
        "I have not taken it since 12/5.",
        "I stopped since 12/5, doctor.",
    ],
)
def test_a_date_hides_no_stop_and_no_change(talk):
    assert left(drafted("Telma", "forty", "40 mg", talk))


@pytest.mark.parametrize(
    "talk",
    [
        "Stop till Monday.",
        "Hold until the surgery.",
        "Do not take till the 12th of May.",
        "Do not continue until Monday.",
        "Stopped since Monday.",
        "I stopped since the surgery, doctor.",
        "Pause until the surgery.",
        "Paused since Monday.",
        "We are pausing it till Monday.",
        "Leave it out till Monday.",
        "Leave that out for now.",
    ],
)
def test_a_stop_for_a_time_is_the_medicines(talk):
    (line,) = drafted("Telma", "forty", "40 mg", talk)
    assert ("change" in line.compared.why, line.needs) == (True, True)


@pytest.mark.parametrize(
    "talk",
    [
        "Stop tomorrow.",
        "Stop on Monday.",
        "Stop before the surgery.",
        "Stop at once.",
        "Stop because of the cough.",
        "Skip till Monday.",
        "Now skip it for two weeks.",
        "I skipped it since Monday.",
        "If you miss a dose, skip it.",
        "Stop it if you get a rash.",
        "Stop and come back.",
        "Stop, please.",
        "You no longer need this.",
        "Stop the small tablet.",
        # not for sure about now, or the end of a course
        "Should I stop it?",
        "Stop it, and if the pain comes I will see you.",
        "Take it for five days and then stop.",
        "Stop it, your son takes it too.",
        # what is harmless is not all that is stopped, or only the first word of a medicine
        "Stop smoking and this one.",
        "Stop the salt and that too.",
        "Stop these, smoking also.",
        "Avoid that, coffee also.",
        "Avoid spicy.",
        "Avoid the cold oily heavy salt.",
        "Stop the heavy tablet.",
        "Stop smoking and walk daily.",
        "Do not take at night.",
        "Stop the sugar tablet.",
        "Stop the pain killer.",
        "Stop drinking it.",
        "Avoid till Monday.",
        "Avoid it for now.",
        "Do not use it.",
        "Do not use the cream.",
        "Not needed now.",
        "It is not required any longer.",
        "Leave it.",
        "The cough is gone, you can leave that.",
        "Not to be taken till Monday.",
        "Avoid the salt tablet.",
        "The vomiting has stopped, so stop tomorrow.",
        # words this code does not know
        "There is a pause in your breathing.",
        "Hold on Monday.",
        "Hold on the tablet.",
        "Hold on, stop tomorrow.",
        "Hold on a week.",
        "Hold on one week.",
        "Hold on one month, then we will see.",
        "Hold on a few days.",
        "Stop on a holiday.",
    ],
)
def test_a_stop_that_may_be_the_medicines_is_asked(talk):
    (line,) = drafted("Telma", "forty", "40 mg", talk)
    assert (line.compared.why, line.needs) == (("doubt",), True)
    assert [clip.words for clip in line.clips if clip.main][1:] == [talk]


@pytest.mark.parametrize(
    "talk",
    [
        "Stop smoking.",
        "Stop the salt.",
        "Stop eating outside.",
        "Stop all sweets and coffee from today.",
        "Stop the salt for two weeks.",
        "Stop smoking and drinking.",
        "Avoid salt and pickles.",
        "Avoid salt, pickles and fried food, please.",
        "Avoid spicy food.",
        "Avoid spicy and oily food.",
        "Stop the outside food.",
        "Avoid cold water.",
        "Skip the heavy dinner today.",
        "Avoid too much coffee.",
        "To be taken after food.",
        "Do not use too much oil.",
        "Leave it there on the table.",
        "Do not leave it.",
        "It is needed now.",
        "Do not take tension.",
        "This will stop the bleeding.",
        "The vomiting has stopped yesterday.",
        "The vomiting has stopped.",
        "So, your pain stopped.",
        "Stop taking sugar.",
        "Stop taking all those sweets from today.",
    ],
)
def test_a_stop_of_food_a_habit_or_a_complaint_is_not_asked(talk):
    assert left(drafted("Telma", "forty", "40 mg", talk)) == 0


@pytest.mark.parametrize(
    "talk",
    [
        "Hold on.",
        "Hold on, let me check the pressure.",
        "Hold on let me check the pressure.",
        "Hold on a minute.",
        "Hold on one second.",
        "Hold on a moment, please.",
        "Hold on a bit.",
        "Hold on please.",
        "Okay, hold on, Monday is a holiday.",
    ],
)
def test_hold_on_for_wait_is_no_stop(talk):
    assert left(drafted("Telma", "forty", "40 mg", talk)) == 0


@pytest.mark.parametrize(
    "talk",
    [
        "Stop taking it.",
        "Stop taking this, sugar also.",
        "Stop taking the sugar tablet.",
        "Stop taking this for the pain.",
        "The vomiting has stopped, so stop it.",
        "The one for the pain is stopped.",
        "Your pain, stopped it.",
    ],
)
def test_a_harmless_word_beside_it_does_not_hide_a_stop(talk):
    (line,) = drafted("Telma", "forty", "40 mg", talk)
    assert "change" in line.compared.why


def test_with_several_of_the_strength_each_row_names_all_it_could_be():
    talk = "Telma forty and Losar forty at night."
    medicines = [med("Telma", "forty"), med("Losar", "forty")]
    paper = [printed("Pan", "40 mg"), printed("Nexium", "40 mg"), printed("Pan", "40 mg")]
    found = heard_and_printed(medicines, paper, talk)
    names = [x.compared.other_names for x in found]
    # a name that is printed twice is said once
    assert names == [("Pan 40 mg", "Nexium 40 mg")] * 2 + [("Telma forty", "Losar forty")] * 3
    assert left(found) == 5


@pytest.mark.parametrize(
    ("medicine", "paper"),
    [
        (med("Telma", "forty"), printed("Pan", "20 mg")),
        (med("Telma", "40 mcg"), printed("Pan", "40 mg")),
        (med("Telma"), printed("Pan")),
        (med("Telma"), printed("Pan", "40 mg")),
        (med("Telma", "forty"), printed("Pan")),
        (med("Telma", "forty", "eighty"), printed("Pan", "40 mg")),
        (med("Telma", "forty"), printed("Pan", "40/12.5 mg")),
        (med("Telma", "forty"), printed("Pan", "40/12.5 mg tab")),
        (med("Telma", "forty"), printed("Pan", "40 mg + 5 mg tab")),
        (med("Telma", "forty"), printed("Pan", "40 mg OD, 20 mg at night")),
        (med("Telma", "forty"), printed("Pan", "40 mg/12.5")),
        (med("Telma", "forty"), printed("Pan", "40 mg + 12.5 OD")),
        (med("Telma", "forty"), printed("Pan", "as before OD")),
        (med("Telma", "forty"), printed(None, "40 mg")),  # it has no name to be another one
    ],
)
def test_without_one_strength_and_a_name_on_both_sides_nothing_more_is_asked(medicine, paper):
    heard, printed_only = heard_and_printed([medicine], [paper])
    assert not heard.compared.other_names and not printed_only.compared.other_names
    assert "other_name" not in (*heard.compared.why, *printed_only.compared.why)
    takes = ["paper", "stopped", "ask"] if paper.name else []
    assert (printed_only.needs, ids(printed_only)) == (False, takes)


def test_a_medicine_that_is_on_both_sides_is_not_another_one():
    found = heard_and_printed(
        [med("Telma", "forty")], [printed("Telma", "40 mg"), printed("Pan", "40 mg")]
    )
    assert (left(found), [x.compared.other_names for x in found]) == (0, [(), ()])


def test_nothing_is_another_name_without_a_prescription():
    found = heard_and_printed([med("Telma", "forty"), med("Pan", "forty")], None)
    assert [x.compared.why for x in found] == [("no_paper",)] * 2


@pytest.mark.parametrize(
    ("more", "why"),
    [
        ({"same_day": False}, ("another_day", "other_name")),
        ({"failed": ("names",)}, ("not_all_read", "other_name")),
        ({"text": "Telma forty at night, for the pan."}, ("not_listed", "other_name")),
    ],
)
def test_a_row_that_is_asked_for_another_reason_keeps_it(more, why):
    _, paper, *_ = heard_and_printed([med("Telma", "forty")], [printed("Pan", "40 mg")], **more)
    assert (paper.compared.why, paper.needs) == (why, True)


def test_a_row_that_comes_to_mean_another_name_is_open_again():
    medicines, talk = [med("Telma", "forty")], said("Telma forty at night.")
    first = made(medicines, [printed("Pan", "40 mg")], talk)
    stored = record(first, {}, first[0], answer_for(first[0], "heard", None, None, DAY))
    paper = [printed("Nexium", "40 mg")]
    (heard, _) = answered(made(medicines, paper, talk, stored=stored), stored)
    assert (heard.key != first[0].key, heard.answer) == (True, None)
    assert heard.before == Before("heard", "Telma", "forty", "Telma")


def test_the_settled_lines_say_that_it_may_be_another_name():
    found = made([med("Telma", "forty")], [printed("Pan", "40 mg")], said("Telma forty."))
    stored: dict = {}
    for n, choice in enumerate(("heard", "paper")):
        stored = record(found, stored, found[n], answer_for(found[n], choice, None, None, DAY))
    lines = settle(answered(found, stored), stored)
    assert [(x.name, "other_name" in x.why) for x in lines] == [("Telma", True), ("Pan", True)]
    assert settled_from(json.loads(json.dumps(settled_to_data(lines)))) == lines


def test_an_answer_to_a_row_without_a_line_stays_in_sight_when_the_paper_goes():
    medicines, talk = [med("Telma", "forty")], said("Telma forty at night.")
    found = made(medicines, [printed("Pan", "40 mg")], talk)
    assert found[1].clips == ()  # nobody said its name, so there is nothing to play
    stored = record(found, {}, found[1], answer_for(found[1], "stopped", None, None, DAY))
    after = answered(made(medicines, None, talk, stored=stored), stored)
    (kept,) = only(after, "unplaced")
    assert (kept.needs, kept.clips, kept.kept_about) == (True, (), "Pan 40 mg")
    assert kept.before == Before("stopped", None, "40 mg", "Pan")


# -- how much was understood -----------------------------------------------------------------------


def talked(lines: int, heard: int) -> list[Sentence]:
    return said(*["Some words."] * lines, unheard=tuple(range(heard + 1, lines + 1)))


@pytest.mark.parametrize(
    ("lines", "heard", "mostly"),
    [
        (103, 40, True),
        (103, 68, True),
        (103, 69, False),
        (30, 20, False),  # two thirds are enough
        (30, 19, True),
        (30, 30, False),
        # a short recording is judged in the same way
        (9, 6, False),
        (9, 5, True),
        (2, 1, True),
        (1, 1, False),
        (1, 0, True),
        (0, 0, False),
    ],
)
def test_a_visit_is_mostly_unheard_below_two_thirds_of_its_lines(lines, heard, mostly):
    counted = understood(talked(lines, heard))
    assert (counted.lines, counted.heard, counted.mostly_unheard) == (lines, heard, mostly)
    assert (counted.warning is not None) == mostly


@pytest.mark.parametrize(
    ("lines", "heard", "start"),
    [
        (103, 40, "Arca understood 40 of 103 lines of this visit."),
        (3, 1, "Arca understood 1 of 3 lines of this visit."),
        (1, 0, "Arca understood 0 of 1 line of this visit."),
    ],
)
def test_the_warning_says_how_many_lines_were_understood(lines, heard, start):
    rest = " It understands English only, so medicines may be missing."
    assert understood(talked(lines, heard)).warning == start + rest
