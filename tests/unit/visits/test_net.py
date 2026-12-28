"""Whether anybody is asked about a line that can end, change or replace a medicine: on a medicine's
row, or as a line of its own under what was heard and not placed. The paper agrees with what was
heard, so nothing else asks. No model: each answer is one it can give."""

import re
from dataclasses import replace
from datetime import date

import pytest

from household_vault.schemas.medical import Medicine
from household_vault.visits import note
from household_vault.visits.draft import Draft, Pick
from household_vault.visits.hear import Sentence
from household_vault.visits.note import Answer, Line, answered, lines, record, take_back
from tests.draft_answers import medicine, one, said
from tests.ends_unnamed import SENTENCES
from tests.must_ask import VISITS

DAY = date(2026, 11, 18)
LOSAR = "Losar fifty in the morning."
TELMA = "Telma forty at night."
_MEDICINE = re.compile(r"(Losar|Telma AM|Telma|Amlong|Fish Oil) (fifty|forty|eighty|five|hundred)")


def visit(*talk: str, unheard=(), stored=None, claimed=None) -> list[Line]:
    """The lines of a visit in which the model finds each medicine that is said with a strength.
    `claimed` holds what it says of one beside "continued"."""
    where: dict[tuple[str, str], int] = {}
    for n, text in enumerate(talk, 1):
        for name, dose in _MEDICINE.findall(text):
            where.setdefault((name, dose), n)
    given = [
        medicine(name, n, doses=[dose], change=(claimed or {}).get(name, "continued"))
        for (name, dose), n in where.items()
    ]
    sentences = said(*talk, unsure=unheard)
    draft = one([s for s in sentences if s.heard], *given)
    paper = [Medicine(name=name, dose=dose) for name, dose in where]
    found = lines(draft, paper, sentences=sentences, same_day=True, day=DAY, stored=stored or {})
    return answered(found, stored or {})


def who_asks(*talk: str, **more) -> tuple[list[str], list[str]]:
    """Who asks a person something: the medicines, by name, and the words of the other lines."""
    asking = [x for x in visit(*talk, **more) if x.needs and x.answer is None]
    rows = [x.about.name for x in asking if x.part == "medicine"]
    return rows, [x.words for x in asking if x.part in ("unplaced", "doubted")]


def asked_about(text: str) -> bool:
    """Whether anybody is asked about the last line of a visit written with " / "."""
    talk = text.split(" / ")
    return any(
        clip.number == len(talk)
        for x in visit(*talk)
        if x.needs and x.answer is None
        for clip in x.clips
    )


def test_nothing_is_asked_when_only_the_medicines_are_said():
    assert who_asks(LOSAR, TELMA) == ([], [])


@pytest.mark.parametrize("text", VISITS)
def test_a_line_that_can_end_or_change_a_medicine_is_asked(text):
    assert asked_about(text)


def test_such_a_line_is_one_question_with_a_stop_among_its_answers():
    found = visit(LOSAR, TELMA, "We leave it for now.")
    (line,) = [x for x in found if x.part == "unplaced"]
    assert ([c.words for c in line.clips], line.needs) == (["We leave it for now."], True)
    assert [c.choice for c in line.choices] == ["nothing", "stopped", "typed", "ask"]
    assert [x.compared.heard.change for x in found if x.part == "medicine"] == ["continued"] * 2
    assert who_asks(LOSAR, TELMA, "We leave it for now.") == ([], ["We leave it for now."])


@pytest.mark.parametrize(
    "text",
    [
        # food, drink, tests, movement and other things
        "Reduce the salt.",
        "Cut down on the rice at night.",
        "Cut the oil, and reduce the rice too.",
        "Walk for half an hour daily.",
        "Drink half a glass of milk.",
        "You can change the diet now.",
        "Cancel the appointment.",
        "Remove your shoes please.",
        "No need for a scan.",
        "You don't need an operation now.",
        "Drink water instead of juice.",
        # what the body does
        "The pain will reduce.",
        "The swelling has reduced a little.",
        "If the fever is lower, come for the test.",
        "Your sugar is higher than last time.",
        "Your BP has increased.",
        "It was on the higher side.",
        # a dose, a count
        "Take half a tablet at night.",
        "One drop in both eyes.",
        # the opposite of a stop
        "Do not change it.",
        "Never reduce it on your own.",
        "No need to change it.",
        "There is no change in your current medicines.",
        "Do not stop your current medicines.",
        "Continue your current medicines for a month.",
        "Finish the whole course.",
        "No need to worry.",
        "You can leave now.",
    ],
)
def test_a_line_that_cannot_be_of_a_medicine_is_quiet(text):
    assert who_asks(LOSAR, TELMA, text) == ([], [])


@pytest.mark.parametrize(
    "text",
    [
        "Reduce the salt, and the tablet too.",
        "The pain will reduce, then leave it.",
        "Your BP is lower, so reduce it.",
        "Your BP is lower. We leave it for now.",
        "The dose is higher than this.",
        "Take only half a tablet.",
        "From now half a tablet.",
        "No, change it.",
        "Reduce the dose, not the salt.",
        "Cancel the appointment and the tablet.",
    ],
)
def test_a_harmless_thing_does_not_hide_what_else_is_said(text):
    assert asked_about(f"{LOSAR} / {TELMA} / {text}")


def test_a_word_of_a_medicines_name_is_no_food_here_either():
    assert who_asks("Fish Oil five at night.", "Reduce the oil.")[1] == ["Reduce the oil."]


def test_nothing_is_asked_before_the_first_medicine_is_named():
    assert who_asks("I finished it last month.", LOSAR) == ([], [])
    assert who_asks(LOSAR, "I finished it last month.") == ([], ["I finished it last month."])


def test_where_no_medicine_is_named_only_a_word_for_one_is_asked_about():
    assert who_asks("Come in.", "We reduce it.") == ([], [])
    assert who_asks("Come in.", "We reduce the tablet.") == ([], ["We reduce the tablet."])


@pytest.mark.parametrize("text", ["Stop both.", "Stop it.", "Change both to Amlong five."])
def test_a_line_that_a_row_asks_about_is_not_asked_twice(text):
    rows, others = who_asks(LOSAR, TELMA, text)
    assert rows and others == []


def test_what_is_said_of_a_medicine_that_is_stopped_already_goes_with_its_row():
    talk = (LOSAR, "Stop it.", "In its place Telma forty at night.")
    assert who_asks(*talk) == (["Losar"], [])
    (losar,) = [x for x in visit(*talk) if x.needs]
    assert [c.number for c in losar.clips if c.main] == [1, 2, 3]


def _with_the_line(paper="fifty") -> tuple[Draft, list[Medicine], list[Sentence]]:
    """The model takes the line for Losar's own, and no rule asks about it on Losar's row."""
    sentences = said(LOSAR, "We leave it for now.")
    draft = one(sentences, medicine("Losar", 1, 2, doses=["fifty"], change="continued"))
    return draft, [Medicine(name="Losar", dose=paper)], sentences


def _found(draft, paper, sentences, stored):
    found = lines(draft, paper, sentences=sentences, same_day=True, day=DAY, stored=stored)
    return answered(found, stored)


def test_a_line_on_a_row_that_does_not_ask_is_asked_until_the_row_is_answered():
    visit_ = _with_the_line()
    row, line = _found(*visit_, {})
    assert (row.needs, line.part, line.needs) == (False, "unplaced", True)
    stored = record([row, line], {}, row, Answer("stopped", None, "fifty"))
    (row,) = _found(*visit_, stored)
    assert row.answer.choice == "stopped"
    stored = take_back([row], stored, row)
    assert [(x.part, x.needs) for x in _found(*visit_, stored)] == [("medicine", True)]


def test_an_answer_to_such_a_line_stays_when_a_row_asks_later():
    draft, paper, sentences = _with_the_line()
    found = _found(draft, paper, sentences, {})
    stored = record(found, {}, found[1], Answer("stopped", "Losar", None))
    other = [Medicine(name="Losar", dose="25 mg")]
    row, line = _found(draft, other, sentences, stored)
    assert (row.needs, line.key) == (True, found[1].key)
    assert line.answer == Answer("stopped", "Losar", None)


def test_a_row_that_asks_shows_such_a_line_among_the_first():
    talk = (LOSAR, "We leave it for now.", "Walk daily.")
    sentences = said(*talk)
    draft = one(sentences, medicine("Losar", 1, 2, 3, doses=["fifty"], change="continued"))
    (row,) = _found(draft, None, sentences, {})
    assert [(c.number, c.main) for c in row.clips] == [(1, True), (2, True), (3, False)]


def test_a_line_whose_next_visit_is_asked_is_asked_about_as_well():
    text = "Leave it for now, come after two weeks."
    sentences = said(LOSAR, text)
    draft = one(sentences, medicine("Losar", 1, doses=["fifty"], change="continued"))
    draft = replace(draft, picks=[Pick("next_visit", (2,), "after two weeks")])
    found = _found(draft, [Medicine(name="Losar", dose="fifty")], sentences, {})
    assert [x.part for x in found if x.needs] == ["unplaced", "next_visit"]


def test_what_was_found_is_dropped_with_the_recording():
    visit(LOSAR, "We leave it for now.")
    assert note._may_end.cache_info().currsize
    note.forget()
    assert note._may_end.cache_info().currsize == 0


# Of the sixty sentences that no list was made for: the others go by without a question
ASKED_OF_THE_SIXTY = [
    "We will close this tablet now.",
    "Let us get rid of the night one.",
    "We can remove the evening one.",
    "Keep it aside for now.",
    "Put that one away.",
    "Let's cut it out.",
    "You are finished with that one.",
    "Take only half of it.",
    "Cut the dose.",
    "Break it in two and take one piece.",
    "Go down to one at night.",
    "We will double it.",
    "Take two instead of one.",
    "From now one, not two.",
    "This new one does the same job.",
    "You will get a different medicine in its place.",
    "One tablet will now do the work of these two.",
]


def test_how_many_of_the_sixty_are_asked():
    asked = [text for text in SENTENCES if who_asks(LOSAR, TELMA, text) != ([], [])]
    assert asked == ASKED_OF_THE_SIXTY
