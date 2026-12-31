"""The name offered from a person's own medicines where a second listen wrote it and the first did
not. It is only a question (ADR 0045). The visits are made up."""

import random
import time
from dataclasses import replace

import pytest

from household_vault.visits.hear import Sentence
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
    found = made(meds, paper, talk(*medicines), stored=stored, **more)
    return answered(found, stored or {})


def talk(*medicines):
    return said(*(f"Take {name} forty." for name in medicines))


def row(found: list[Line], name: str) -> Line:
    (one,) = [x for x in found if x.compared and x.compared.heard and x.compared.heard.name == name]
    return one


def again(*words, start=0.0, end=100.0) -> list[dict]:
    """What a second listen wrote of one stretch."""
    return [{"from": start, "to": end, "words": " ".join(words)}]


def offered(found: list[Line], own: list[str], *second: str, first=None) -> list[str]:
    """The names offered when the second listen wrote every own name, or else `second`."""
    words = second or [f"Take {name} now." for name in own]
    sentences = first or talk(
        *(x.compared.heard.name for x in found if x.compared and x.compared.heard)
    )
    return list(offers(found, own, again(*words), sentences).values())


def answering(found: list[Line], line: Line, choice: str, text: str | None = None) -> dict:
    return record(found, {}, line, answer_for(line, choice, text, None, DAY))


def test_a_name_the_second_listen_wrote_is_offered_on_the_row():
    found = heard("Telmar")
    given = offers(found, ["Telma"], again("Take Telma forty."), talk("Telmar"))
    assert given == {row(found, "Telmar").key: "Telma"}


@pytest.mark.parametrize(
    "second",
    ["Take Telmar forty.", "Take Telmaa forty.", "Take Telmanorm forty.", "Tel. Ma."],
)
def test_only_a_name_that_stands_there_as_whole_words(second):
    assert offered(heard("Telmar"), ["Telma AM"], second) == []
    assert offered(heard("Telmar"), ["Ecosprin"], second) == []


def test_a_name_of_two_words_or_one_written_apart_stands_there():
    assert offered(heard("Clopitap"), ["Clopitab"], "The clopi tab, seventy five.") == ["Clopitab"]


def test_without_a_second_listen_there_is_no_offer():
    assert offers(heard("Telmar"), ["Telma"], [], talk("Telmar")) == {}


def test_only_the_second_listen_of_the_rows_own_stretch_counts():
    found = heard("Telmar")  # said from second 2 to second 4
    elsewhere = again("Take Telma forty.", start=20.0, end=30.0)
    assert offers(found, ["Telma"], elsewhere, talk("Telmar")) == {}
    there = again("Take Telma forty.", start=0.0, end=6.0)
    assert list(offers(found, ["Telma"], there, talk("Telmar")).values()) == ["Telma"]


def test_a_name_the_first_listen_wrote_there_is_not_offered():
    first = [*talk("Telmar"), *said("", "Telma was before.")[1:]]
    assert offered(heard("Telmar"), ["Telma"], first=first) == []
    far = [*talk("Telmar"), Sentence(2, 200.0, 202.0, "Telma was before.", True)]
    found = heard("Telmar")
    near = again("Take Telma forty.", start=0.0, end=6.0)
    assert list(offers(found, ["Telma"], near, far).values()) == ["Telma"]


@pytest.mark.parametrize("change", ["stopped", "mentioned"])
def test_a_row_heard_as_stopped_or_only_talked_about_has_none(change):
    found = [
        replace(x, compared=replace(x.compared, heard=replace(x.compared.heard, change=change)))
        if x.compared
        else x
        for x in heard("Telmar")
    ]
    assert offered(found, ["Telma"]) == []


@pytest.mark.parametrize("why", ["change", "other_line"])
def test_nor_one_that_is_asked_about_a_change(why):
    found = [
        replace(x, compared=replace(x.compared, why=(*x.compared.why, why))) if x.compared else x
        for x in heard("Telmar")
    ]
    assert offered(found, ["Telma"]) == []


@pytest.mark.parametrize(
    ("heard_as", "own"),
    [
        ("Augmentin Duo", "Augmentin"),
        ("Augmentin", "Augmentin Duo"),
        ("Uprise D3", "Uprise"),
        ("Pan", "Pan-D"),
        ("Pan-D", "Pan"),
        ("Telma AN", "Telma AM"),
        ("Ecosprin", "Thyronorm"),
    ],
)
def test_names_that_are_not_most_alike_whole_are_not_offered(heard_as, own):
    assert offered(heard(heard_as), [own]) == []


@pytest.mark.parametrize(
    ("heard_as", "own"),
    [("Atorvastatin", "Rosuvastatin"), ("Clopilet", "Clopitab")],
)
def test_a_look_alike_is_offered_only_where_the_second_listen_writes_it(heard_as, own):
    assert offered(heard(heard_as), [own], f"Take {heard_as} forty.") == []
    assert offered(heard(heard_as), [own], f"Take {own} forty.") == [own]


@pytest.mark.parametrize("own", [["Telmar", "Telma"], ["Tab. Telmar", "Telma"]])
def test_a_name_that_is_one_of_their_own_is_left_alone(own):
    assert offered(heard("Telmar"), own) == []


def test_an_own_name_with_a_form_is_offered_as_it_is_written():
    assert offered(heard("Telmar"), ["Tab. Telma"], "Take Telma forty.") == ["Tab. Telma"]


def test_upper_and_lower_case_are_the_same_name():
    assert offered(heard("telmar"), ["TELMA"]) == ["TELMA"]
    assert offered(heard("TELMA"), ["telma"]) == []


def test_of_two_names_left_for_one_row_neither_is_offered():
    assert offered(heard("Telmar"), ["Telma", "Telmax"]) == []


def test_one_name_owned_twice_is_offered_as_written_newest():
    assert offered(heard("Telmar"), ["TELMA", "Telma"]) == ["TELMA"]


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
    assert offered(heard(heard_as), [written], f"Take {name} now.") == [name]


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


def test_a_long_stretch_takes_no_time_to_read():
    rows = ["Telmar", "Glycomat", "Rosavel", "Ecosprine", "Pantosid"]
    own = [*OWN, "Rozavel", "Pantocid", "Shelcal", "Cilacar", "Metolar", "Febutaz", "Zyloric"]
    own += ["Dytor", "Losar"]
    found = heard(*rows)
    chat = "so you walk every morning and then come back to me in two weeks and we will see "
    second = again(chat * 60, "Take Telma forty.")
    assert len(own) == 15 and len(second[0]["words"].split()) >= 1000
    began = time.perf_counter()
    given = offers(found, own, second, talk(*rows))
    assert time.perf_counter() - began < 2
    assert list(given.values()) == ["Telma"]


@pytest.mark.parametrize(
    ("first", "second"),
    [
        ("Telmar forty is not needed now.", "Telma forty is not needed now."),
        ("And top Telmar forty from today.", "And stop Telma forty from today."),
        ("And stop Telmar forty from today.", "And top Telma forty from today."),
        ("Telmar forty we stop from today.", "Telma forty we stop from today."),
        # said twice by the second listen, once with a stop
        ("Take Telmar forty.", "Take Telma forty. No, stop the Telma."),
        # the name written in pieces
        ("Stop the Tel mar ji.", "Take Telma forty."),
    ],
)
def test_no_offer_where_the_sentence_around_the_name_speaks_of_a_stop(first, second):
    sentences = [Sentence(1, 2.0, 4.0, first, True)]
    found = heard("Telmar")
    assert offered(found, ["Telma"], second, first=sentences) == []


@pytest.mark.parametrize(
    ("first", "names"),
    [("Stop the Tilmor forty.", []), ("Take the Tilmor forty.", ["Telma"])],
)
def test_where_the_heard_name_is_not_found_all_the_rows_lines_are_asked(first, names):
    sentences = [Sentence(1, 2.0, 4.0, first, True)]
    assert offered(heard("Telmar"), ["Telma"], "Take Telma forty.", first=sentences) == names


def test_a_stop_in_the_next_sentence_about_another_medicine_keeps_the_offer():
    sentences = [Sentence(1, 2.0, 4.0, "Take Telmar forty. Stop the Glycomet.", True)]
    second = "Take Telma forty. Stop the Glycomet."
    assert offered(heard("Telmar"), ["Telma"], second, first=sentences) == ["Telma"]


@pytest.mark.parametrize(
    ("heard_as", "own", "second"),
    [
        # a few capitals that follow are part of another medicine's name
        ("Pen", ["Pan"], "Take Pan D forty."),
        ("Telmar", ["Telma"], "Take Telma AM forty."),
        ("Pen", ["Pan"], "Take Pan-D forty."),
        # so is the rest of a longer name of the person's own
        ("Telmar", ["Telma", "Telma Yam"], "Take Telma yam forty."),
        ("Pen", ["Pan", "Pan-D"], "Take Pan D forty."),
    ],
)
def test_the_beginning_of_a_longer_name_is_not_that_name(heard_as, own, second):
    assert offered(heard(heard_as), own, second) in ([], own[1:])


@pytest.mark.parametrize(
    "second",
    [
        "Take Telma, AM and night.",
        "Take Telma MG forty.",
        "Take Telma OK.",
        "Take Telma now.",
        "Take Telma AM forty. Then Telma forty at night.",
    ],
)
def test_a_name_followed_by_something_else_is_still_that_name(second):
    assert offered(heard("Telmar"), ["Telma"], second) == ["Telma"]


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
        second = again(*(f"Take {name} now." for name in rng.sample(OWN, rng.randint(1, 6))))
        given = offers(found, own, second, talk(*meds))
        after = heard(*meds, paper=paper, stored=stored)
        assert (
            after,
            [mark_of(x, stored, after) for x in after],
            left(after),
            nowhere(after),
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
