"""The spelling offered from a person's own medicines for a name that was heard oddly. It is only a
question (ADR 0045). The visits are made up."""

import random
from dataclasses import replace

import pytest

from household_vault.visits.note import (
    Answer,
    Line,
    Said,
    Settled,
    added_line,
    answer_for,
    answered,
    mark_of,
    nowhere,
    offers,
    record,
    settled_names,
)
from tests.unit.visits.test_note import DAY, left, made, med, printed, said


def heard(*medicines, paper=None, stored=None, **more) -> list[Line]:
    """The answered lines of a visit in which each medicine is said on a line of its own."""
    meds = [med(name, "forty", at=(n,)) for n, name in enumerate(medicines, 1)]
    talk = said(*(f"Take {name} forty." for name in medicines))
    found = made(meds, paper, talk, stored=stored, **more)
    return answered(found, stored or {})


def row(found: list[Line], name: str) -> Line:
    (one,) = [x for x in found if x.compared and x.compared.heard and x.compared.heard.name == name]
    return one


def offered(found: list[Line], own: list[str]) -> list[str]:
    return list(offers(found, own).values())


def answering(found: list[Line], line: Line, choice: str, text: str | None = None) -> dict:
    return record(found, {}, line, answer_for(line, choice, text, None, DAY))


def test_a_name_heard_oddly_is_offered_in_the_persons_own_spelling():
    found = heard("Telmar")
    assert offers(found, ["Telma"]) == {row(found, "Telmar").key: "Telma"}


@pytest.mark.parametrize("own", [[], ["Ecosprin"]])
def test_nothing_near_is_no_offer(own):
    assert offered(heard("Telmar"), own) == []


def test_a_row_that_is_answered_has_none_and_has_it_again_when_taken_back():
    found = heard("Telmar")
    stored = answering(found, row(found, "Telmar"), "ask")
    assert offered(heard("Telmar", stored=stored), ["Telma"]) == []
    assert offered(heard("Telmar", stored={}), ["Telma"]) == ["Telma"]


def test_a_row_that_needs_no_answer_has_none():
    found = [replace(x, needs=False) for x in heard("Telmar")]
    assert offered(found, ["Telma"]) == []


def test_a_row_with_a_printed_medicine_beside_it_has_none():
    found = heard("Telmar", paper=[printed("Telmarc", "40 mg")])
    assert row(found, "Telmar").compared.paper is not None
    assert offered(found, ["Telma"]) == []


def test_a_row_that_cannot_be_typed_on_has_none():
    found = heard("Telmar")
    found = [replace(x, choices=tuple(c for c in x.choices if c.choice != "typed")) for x in found]
    assert offered(found, ["Telma"]) == []


def test_a_printed_medicine_that_was_not_heard_is_no_row_to_offer_on():
    found = answered(made(paper=[printed("Telmar", "40 mg")], sentences=said("Good.")), {})
    assert offered(found, ["Telma"]) == []


@pytest.mark.parametrize("own", [["Telmar", "Telma"], ["Tab. Telmar", "Telma"]])
def test_a_name_that_is_one_of_their_own_is_left_alone(own):
    assert offered(heard("Telmar"), own) == []


def test_an_own_name_with_a_form_is_offered_as_it_is_written():
    assert offered(heard("Telmar"), ["Tab. Telma"]) == ["Tab. Telma"]


def test_upper_and_lower_case_are_the_same_name():
    assert offered(heard("telmar"), ["TELMA"]) == ["TELMA"]
    assert offered(heard("TELMA"), ["telma"]) == []


def test_of_two_that_are_too_near_each_other_neither_is_offered():
    assert offered(heard("Telmar"), ["Telma", "Telmax"]) == []


def test_the_newest_spelling_of_one_name_is_offered():
    assert offered(heard("Telmar"), ["TELMA", "Telma"]) == ["TELMA"]


@pytest.mark.parametrize(
    "found",
    [
        heard("Telmar", "Telma"),
        heard("Telmar", paper=[printed("Telma", "20 mg")]),
        heard("Telmar", "Telma AM", paper=[printed("Tab. Telma", "40 mg")]),
    ],
    ids=["heard", "printed", "printed with a form"],
)
def test_a_name_that_has_a_row_is_not_offered(found):
    assert offered(found, ["Telma"]) == []


@pytest.mark.parametrize("choice", ["typed", "stopped"])
def test_a_name_added_by_hand_is_not_offered(choice):
    found = heard("Telmar")
    line = added_line("a")
    stored = record(found, {}, line, answer_for(line, choice, "Telma", None, DAY))
    assert offered(heard("Telmar", stored=stored), ["Telma"]) == []


def test_a_name_typed_on_another_row_is_not_offered():
    found = heard("Telmar", "Zyxadrine")
    stored = answering(found, row(found, "Zyxadrine"), "typed", "Telma")
    assert offered(heard("Telmar", "Zyxadrine", stored=stored), ["Telma"]) == []


@pytest.mark.parametrize("choice", ["ask", "mentioned"])
def test_a_name_kept_for_an_earlier_answer_is_not_offered(choice):
    first = heard("Telma")
    stored = answering(first, row(first, "Telma"), choice)
    found = heard("Telmar", stored=stored)
    assert any(x.kept_for for x in found)
    assert offered(found, ["Telma"]) == []


def test_a_name_typed_on_a_line_that_keeps_an_answer_is_not_offered():
    first = heard("Zyxadrine")
    stored = answering(first, row(first, "Zyxadrine"), "typed", "Telma")
    found = heard("Telmar", stored=stored)
    assert offered(found, ["Telma"]) == []


def test_two_rows_that_would_get_the_same_offer_get_none():
    assert offered(heard("Telmar", "Telmaa"), ["Telma"]) == []
    assert offered(heard("Telmar", "Ecosprine"), ["Telma", "Ecosprin"]) == ["Telma", "Ecosprin"]


def test_nor_when_one_of_the_two_is_answered():
    found = heard("Telmar", "Telmaa")
    stored = answering(found, row(found, "Telmaa"), "ask")
    assert offered(heard("Telmar", "Telmaa", stored=stored), ["Telma"]) == []


def settled(choice, name, part="medicine", about=None) -> Settled:
    return Settled(
        part, choice, name, None, about, None, None, None, None, None, None, (), True, 1, ()
    )


@pytest.mark.parametrize(
    ("line", "names"),
    [
        (settled("paper", "Telma"), ["Telma"]),
        (settled("heard", "Telma"), ["Telma"]),
        (settled("typed", "Telma"), ["Telma"]),
        (settled("typed", "Telma", "added"), ["Telma"]),
        (settled("typed", "Telma", "unplaced", "Telmar 40"), ["Telma"]),
        (settled("stopped", "Telma"), ["Telma"]),
        (settled("stopped", "Telma", "unplaced"), ["Telma"]),
        (settled("stopped", "Telma", "doubted"), ["Telma"]),
        (settled("stopped", "Telma", "added"), ["Telma"]),
        (settled("ask", "Telma"), []),
        (settled("mentioned", "Telma"), []),
        (settled("not_medicine", "Telma"), []),
        (settled("not_heard", "Telma"), []),
        (settled("typed", "TSH", "test"), []),
        (settled("typed", "walk daily", "unplaced"), []),
        (settled("keep", None, "test"), []),
        (settled("stopped", None), []),
    ],
)
def test_a_confirmed_visit_gives_the_medicines_that_are_taken_or_stopped(line, names):
    assert settled_names([line]) == names


def test_a_heard_medicine_of_a_confirmed_visit_is_not_named_by_what_was_heard():
    line = replace(settled("typed", "Telma"), heard=Said("Telmar", (), None, None, "new"))
    assert settled_names([line]) == ["Telma"]


@pytest.mark.parametrize(
    ("heard_as", "written", "name"),
    [
        ("Telmar", "Telma 40", "Telma"),
        ("Telmar", "Telma 40 mg", "Telma"),
        ("Calcirole D3", "Calcirol D3 60k", "Calcirol D3"),
        ("Mixtrad 30/70", "Mixtard 30/70", "Mixtard 30/70"),
    ],
)
def test_an_own_name_is_offered_without_a_strength(heard_as, written, name):
    assert offered(heard(heard_as), [written]) == [name]


OWN = ["Telma", "Ecosprin", "Thyronorm", "Atorva", "Glycomet", "Amlong"]
ODD = ["Telmar", "Ecosprine", "Thyronom", "Atorvaa", "Glycomat", "Amlongh"]
NAMES = [*OWN, *ODD]


def drawn(rng: random.Random):
    """A visit with a paper and some answers, and the person's own names."""
    meds = rng.sample(ODD, rng.randint(1, 3)) + rng.sample(OWN, rng.randint(0, 1))
    paper = [printed(n, "40 mg") for n in rng.sample(NAMES, rng.randint(0, 2))] or None
    stored: dict = {}
    for _ in range(rng.randint(0, 3)):
        found = heard(*meds, paper=paper, stored=stored)
        open_ = [x for x in found if x.choices]
        line = rng.choice([*open_, added_line(f"added{rng.randrange(9)}")])
        choice = rng.choice([c.choice for c in line.choices])
        dose = next((c.dose for c in line.choices if c.choice == choice), None)
        text = rng.choice(NAMES) if choice in ("typed", "stopped") else None
        if line.part == "next_visit" and choice == "typed":
            continue
        answer = Answer(choice, text, dose) if choice in ("paper", "heard") else None
        answer = answer or answer_for(line, choice, text, None, DAY)
        stored = record(found, stored, line, answer)
    return meds, paper, stored, rng.sample(OWN, rng.randint(2, 6))


def test_offers_change_nothing_and_name_no_row_that_is_there():
    rng = random.Random(61)
    seen = 0
    for _ in range(400):
        meds, paper, stored, own = drawn(rng)
        found = heard(*meds, paper=paper, stored=stored)
        before = (found, [mark_of(x, stored, found) for x in found], left(found), nowhere(found))
        given = offers(found, own)
        again = heard(*meds, paper=paper, stored=stored)
        assert (
            again,
            [mark_of(x, stored, again) for x in again],
            left(again),
            nowhere(again),
        ) == before
        rows = [x.compared for x in found if x.compared]
        there = [m.name for r in rows for m in (r.heard, r.paper) if m]
        there += [x.about.name for x in found if x.about]
        there += [x.answer.text for x in found if x.answer and x.answer.text]
        for key, name in given.items():
            (line,) = [x for x in found if x.key == key]
            assert line.needs and line.answer is None
            assert name.casefold() not in {n.casefold() for n in there}
        assert len(set(given.values())) == len(given)
        seen += len(given)
    assert seen > 100  # the draw does make offers
