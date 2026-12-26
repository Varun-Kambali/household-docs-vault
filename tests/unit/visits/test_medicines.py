"""What was heard against what the prescription prints. All people and visits are made up."""

import random
import re
from collections import Counter
from decimal import Decimal

import pytest

from household_vault.schemas.medical import Medicine
from household_vault.visits.draft import Change, Dose, Pick, SpokenMedicine, draft
from household_vault.visits.hear import Sentence
from household_vault.visits.medicines import Compared, compare, number_said, offer


def said(*lines: str, unheard: tuple[int, ...] = ()) -> list[Sentence]:
    return [Sentence(i, i * 4.0, i * 4.0 + 3, t, i not in unheard) for i, t in enumerate(lines)]


def spoken(
    name: str,
    *doses: str,
    at: int = 0,
    change: Change = "new",
    doubt: bool = False,
    claimed: Change | None = None,
) -> SpokenMedicine:
    return SpokenMedicine(
        name,
        tuple(Dose(d, at, doubt) for d in doses),
        None,
        None,
        change,
        claimed or change,
        (at,),
    )


def printed(name: str | None, dose: str | None = None) -> Medicine:
    return Medicine(name=name, dose=dose)


def lines_for(heard: list[SpokenMedicine]) -> list[Sentence]:
    """One line for each, naming it and its strengths."""
    return said(*(" ".join([m.name, *(d.words for d in m.doses)]) + "." for m in heard))


def run(
    heard: list[SpokenMedicine],
    paper: list[Medicine] | None,
    *,
    sentences: list[Sentence] | None = None,
    unplaced: tuple[int, ...] = (),
    same_day: bool = True,
    complete: bool = True,
) -> list[Compared]:
    if sentences is None:
        heard = [
            SpokenMedicine(
                m.name,
                tuple(Dose(d.words, i, d.doubt) for d in m.doses),
                m.timing,
                m.duration,
                m.change,
                m.claimed,
                (i,),
            )
            for i, m in enumerate(heard)
        ]
        sentences = lines_for(heard)
    picks = [Pick("medicines", (i,), sentences[i].text) for i in unplaced]
    return compare(
        heard,
        paper,
        sentences=sentences,
        unplaced=picks,
        same_day=same_day,
        complete=complete,
    )


def shown(rows: list[Compared]) -> list[tuple[str, str | None, str | None, bool]]:
    return [
        (
            r.state,
            r.heard.name if r.heard else None,
            r.paper.name if r.paper else None,
            r.ask,
        )
        for r in rows
    ]


@pytest.mark.parametrize(
    ("words", "value"),
    [
        ("forty", "40"),
        ("40", "40"),
        ("zero point five", "0.5"),
        ("one and a half", "1.5"),
        ("six fifty", "650"),
        ("one hundred forty", "140"),
        ("a few", None),
        ("one forty", None),
        ("forty, eighty", None),
        ("about forty", None),
        ("", None),
        ("120/10", None),
    ],
)
def test_number_said(words: str, value: str | None) -> None:
    assert number_said(words) == (None if value is None else Decimal(value))


def test_two_doses_said_for_one_medicine_are_asked() -> None:  # S17
    heard = [spoken("Telma", "forty", "eighty")]
    (row,) = run(heard, [printed("Telma", "80 mg")])
    assert (row.state, row.ask) == ("close", True)
    assert row.heard is not None
    assert [d.words for d in row.heard.doses] == ["forty", "eighty"]
    assert "doses" in row.why


def test_the_same_name_and_dose_is_not_asked() -> None:  # S21
    (row,) = run([spoken("Telma", "forty")], [printed("Tab. Telma", "40 mg")])
    assert (row.state, row.ask, row.why, row.sentences) == ("same", False, (), (0,))


def test_another_dose_is_shown_and_asked() -> None:  # S22
    (row,) = run([spoken("Telma", "40")], [printed("Telma", "80 mg")])
    assert (row.state, row.ask, row.why) == ("close", True, ("strength",))
    assert row.heard is not None
    assert row.paper == printed("Telma", "80 mg")


@pytest.mark.parametrize(
    ("heard", "paper"),
    [
        ("Moxikind-CV", "Moxikind"),
        ("Allegra", "Allegra-M"),
        ("Pan", "Pan-D"),
        ("Telma", "Telma H"),
        ("Dolo", "Dolo Plus"),
        ("Glycomet SR", "Glycomet"),
        ("Cetrizine", "Cetirizine"),
    ],
)
def test_a_similar_name_is_never_joined_silently(heard: str, paper: str) -> None:  # S23
    (row,) = run([spoken(heard, "5 mg")], [printed(paper, "5 mg")])
    assert (row.state, row.ask, row.why) == ("close", True, ("name",))
    assert row.heard is not None and row.paper is not None


@pytest.mark.parametrize(
    ("heard", "paper"),
    [
        ("Ciplar LA", "Ciplar-LA"),
        ("ciplar-la", "CiplarLA"),
        ("Telma", "Telma tablets"),
        ("Calpol", "Syrup Calpol"),
    ],
)
def test_spaces_hyphens_case_and_forms_are_no_difference(heard: str, paper: str) -> None:
    (row,) = run([spoken(heard, "20")], [printed(paper, "20 mg")])
    assert row.state == "same"


def test_cefixime_and_cefuroxime_are_never_the_same() -> None:
    for a, b in [("Cefixime", "Cefuroxime"), ("Amlodipine", "Amiloride")]:
        rows = run([spoken(a, "200 mg")], [printed(b, "200 mg")])
        assert all(r.state != "same" for r in rows)
        assert any(r.heard and r.ask for r in rows)


def test_a_brand_and_its_generic_name_are_both_asked() -> None:  # S24
    rows = run([spoken("Crocin", "650")], [printed("Paracetamol", "650 mg")])
    assert shown(rows) == [
        ("only_heard", "Crocin", None, True),
        ("only_paper", None, "Paracetamol", True),
    ]
    assert [r.why for r in rows] == [("not_on_paper", "other_name"), ("other_name",)]
    assert [r.other_names for r in rows] == [("Paracetamol 650 mg",), ("Crocin 650",)]
    assert rows[1].sentences == ()


def test_in_another_strength_they_are_two_medicines() -> None:
    rows = run([spoken("Crocin", "500")], [printed("Paracetamol", "650 mg")])
    assert [(r.state, r.ask, r.other_names) for r in rows] == [
        ("only_heard", True, ()),
        ("only_paper", False, ()),
    ]
    assert rows[1].why == ()


def test_without_a_prescription_every_medicine_is_asked() -> None:  # S25
    rows = run([spoken("Telma", "40"), spoken("Amlong", "5")], None)
    assert [(r.state, r.ask, r.why) for r in rows] == [("no_paper", True, ("no_paper",))] * 2


def test_an_empty_prescription_is_not_no_prescription() -> None:
    (row,) = run([spoken("Telma", "40")], [])
    assert (row.state, row.why) == ("only_heard", ("not_on_paper",))


@pytest.mark.parametrize(
    ("heard", "paper", "same"),
    [
        ("500 mg", "0.5 g", True),
        ("1 gm", "1000 mg", True),
        ("50 mcg", "0.05 mg", True),
        ("50 mcg", "50 \u00b5g", True),
        ("fifty", "50 mcg", True),
        ("500", "500", True),
        ("500 mg", "500", True),
        ("120/10", "120/10 mg", True),
        ("0.1 percent", "0.1%", True),
        ("60000 units", "60000 IU", True),
        ("4 ml", "4 mg", False),
        ("50 mcg", "50 mg", False),
        ("500", "0.5 g", False),
        ("120", "120/10 mg", False),
        ("120/10", "10/120 mg", False),
        ("40/12.5", "40/12.5 mg", True),
        ("40/12.5", "40 mg/12.5 mg", True),
        ("40/12.5", "40 mg-12.5", True),
        ("40 mg/12.5 mg", "40/12.50", True),
        ("80/12.5", "40/12.5 mg", False),
        ("40/12.5", "80 mg/12.5 mg", False),
        ("40/12.5", "40/12 mg", False),
        ("40/12.5", "40 mg", False),
        ("2.5/12.5", "2.5 mg/12.5 mg", True),
        ("2.5/12.5", "5/12.5 mg", False),
        ("500 mg", None, False),
        ("500 mg", "500 mg twice", False),
        ("one forty", "140 mg", True),  # the paper settles which of the two was said
        ("one twenty", "120 mg", True),
        ("one twenty", "20 mg", False),
        ("one forty", "40 mg", False),
        ("one forty by five", "140/5 mg", True),
        ("140/5", "one forty by five", False),  # 140, or one of the 40
        ("650 tablet", "650 mg", True),
        ("six fifty tablet", "650 mg", True),
        ("500 capsules", "500 mg", False),
        ("500 capsule", "500 mg", True),
        ("five drops", "5 ml", False),
        ("two puffs", "2", False),
        ("500 tablet daily", "500 mg", False),
        ("650 tablets 5", "650/5 mg", False),
    ],
)
def test_strengths(heard: str, paper: str | None, same: bool) -> None:
    (row,) = run([spoken("Dolo", heard)], [printed("Dolo", paper)])
    assert (row.state == "same") is same
    assert row.why == (() if same else ("strength",))


def test_same_needs_every_condition() -> None:
    paper = [printed("Telma", "40 mg")]
    good = spoken("Telma", "40")
    lines = said("Telma 40 daily.")
    assert run([good], paper, sentences=lines)[0].state == "same"
    assert run([spoken("Telma", "40", change="continued")], paper)[0].state == "same"
    cases: list[tuple[SpokenMedicine, str]] = [
        (spoken("Telma"), "no_dose"),
        (spoken("Telma", "40", "80"), "doses"),
        (spoken("Telma", "40", doubt=True), "doubt"),
        (spoken("Telma", "20"), "strength"),
        (spoken("Telma", "40", change="stopped"), "change"),
        (spoken("Telma", "40", change="mentioned", claimed="new"), "change"),
    ]
    for medicine, why in cases:
        (row,) = run([medicine], paper, sentences=lines)
        assert (row.state, row.ask) == ("close", True), why
        assert why in row.why
    (row,) = run([good], paper, sentences=lines, unplaced=(0,))
    assert (row.state, row.why) == ("close", ("unplaced",))
    (row,) = run([good], paper, sentences=lines, same_day=False)
    assert (row.state, row.why) == ("close", ("another_day",))


def test_a_doubted_dose_that_matches_the_paper_is_still_asked() -> None:
    (row,) = run([spoken("Telma", "40", doubt=True)], [printed("Telma", "40 mg")])
    assert (row.state, row.ask, row.why) == ("close", True, ("doubt",))


def test_an_unplaced_line_counts_however_far_after_its_own() -> None:
    lines = said("Telma 40 daily.", "Walk more.", "Eat less salt.", "Sleep well.", "Make it 80.")
    (row,) = run([spoken("Telma", "40")], [printed("Telma", "40")], sentences=lines, unplaced=(4,))
    assert (row.why, row.sentences) == (("unplaced",), (0, 4))


def test_an_unplaced_line_after_another_medicine_is_not_this_ones() -> None:
    lines = said("Telma 40 daily.", "Amlong 5 at night.", "Make it 10.")
    heard = [spoken("Telma", "40"), spoken("Amlong", "5", at=1)]
    paper = [printed("Telma", "40"), printed("Amlong", "5")]
    rows = run(heard, paper, sentences=lines, unplaced=(2,))
    assert [r.state for r in rows] == ["same", "close"]


def test_an_unplaced_line_naming_the_next_medicine_still_doubts_the_one_before() -> None:
    lines = said("Telma 40 daily.", "No, not Amlong, make it 80.")
    heard = [spoken("Telma", "40"), spoken("Amlong", "5", at=1)]
    rows = run(heard, [printed("Telma", "40")], sentences=lines, unplaced=(1,))
    assert rows[0].why == ("unplaced",)


def test_an_unplaced_line_that_names_the_medicine_counts_wherever_it_is() -> None:
    lines = said("Stop the Telmaa now.", "Amlong 5.", "Telma 40 daily.")
    (row,) = run(
        [spoken("Telma", "40", at=2)], [printed("Telma", "40")], sentences=lines, unplaced=(0,)
    )
    assert (row.why, row.sentences) == (("unplaced", "other_line"), (0, 2))


def test_an_unplaced_line_before_the_medicine_that_does_not_name_it_is_not_its_own() -> None:
    lines = said("Make it 80.", "Telma 40 daily.")
    heard = [spoken("Telma", "40", at=1)]
    (row,) = run(heard, [printed("Telma", "40")], sentences=lines, unplaced=(0,))
    assert row.state == "same"


def test_a_line_after_any_mention_of_the_name_follows_it() -> None:
    lines = said("Telma 40 daily.", "Amlong 5.", "About the Telma now.", "Make it 80.")
    heard = [spoken("Telma", "40"), spoken("Amlong", "5", at=1)]
    rows = run(heard, [printed("Telma", "40")], sentences=lines, unplaced=(3,))
    assert rows[0].why == ("unplaced",)


def test_a_different_name_and_strength_give_both_reasons() -> None:
    (row,) = run([spoken("Pan", "40")], [printed("Pan-D", "20")])
    assert row.why == ("name", "strength")


def test_a_row_of_a_similar_name_is_kept_beside_two_strengths_that_match() -> None:
    heard = [spoken("Glycomet", "500")]
    paper = [printed("Glycomet", "500"), printed("Glycomet SR", "500")]
    rows = run(heard, paper)
    assert [(r.state, r.paper.name if r.paper else None) for r in rows] == [
        ("same", "Glycomet"),
        ("close", "Glycomet SR"),
    ]


def test_an_older_prescription_settles_nothing() -> None:
    paper = [printed("Telma", "40 mg"), printed("Shelcal", "500 mg")]
    rows = run([spoken("Telma", "40")], paper, same_day=False)
    assert shown(rows) == [
        ("close", "Telma", "Telma", True),
        ("only_paper", None, "Shelcal", True),
    ]
    assert rows[1].why == ("another_day",)


def test_a_paper_medicine_the_draft_left_out_is_asked_not_called_unheard() -> None:
    lines = said("Telma 40.", "And Ecosprin seventy five after lunch.")
    rows = run(
        [spoken("Telma", "40")],
        [printed("Telma", "40"), printed("Ecosprin", "75")],
        sentences=lines,
    )
    assert shown(rows)[1] == ("close", None, "Ecosprin", True)
    assert (rows[1].why, rows[1].sentences) == (("not_listed",), (1,))


@pytest.mark.parametrize(
    "line", ["Take Ekosprin daily.", "Take Eco sprin daily.", "Take Ecosprin-AV daily."]
)
def test_a_near_spelling_in_a_line_is_heard(line: str) -> None:
    (row,) = run([], [printed("Ecosprin", "75")], sentences=said("Hello.", line))
    assert (row.state, row.ask, row.sentences) == ("close", True, (1,))


def test_the_lines_to_play_are_the_ones_that_name_it() -> None:
    (row,) = run([], [printed("Cetzine", "5")], sentences=said("Take a", "Cetzine at night."))
    assert row.sentences == (1,)


def test_a_refused_medicine_is_paired_with_its_paper_row() -> None:
    lines = said("Start Zita twenty.")
    (row,) = run([], [printed("Zita", "20")], sentences=lines, unplaced=(0,))
    assert shown([row]) == [("close", None, "Zita", True)]
    assert row.sentences == (0,)


def test_a_paper_medicine_in_a_doubted_line_is_asked() -> None:
    lines = said("Some Zita perhaps.", unheard=(0,))
    (row,) = run([], [printed("Zita", "20")], sentences=lines)
    assert (row.state, row.ask, row.sentences) == ("close", True, (0,))


def test_a_paper_row_without_a_name_is_asked() -> None:
    (row,) = run([], [printed(None, "20 mg")])
    assert (row.state, row.ask, row.why) == ("only_paper", True, ("no_name",))


def test_two_strengths_on_both_sides_are_two_rows_that_match() -> None:
    heard = [spoken("Glycomet", "500", "1000")]
    paper = [printed("Glycomet", "1000 mg"), printed("Glycomet", "500 mg")]
    rows = run(heard, paper)
    assert [(r.state, r.paper.dose if r.paper else None) for r in rows] == [
        ("same", "500 mg"),
        ("same", "1000 mg"),
    ]
    assert [[d.words for d in r.heard.doses] for r in rows if r.heard] == [["500"], ["1000"]]


@pytest.mark.parametrize(
    ("doses", "paper"),
    [
        (("500",), ("500 mg", "1000 mg")),
        (("500", "1000", "250"), ("500 mg", "1000 mg")),
        (("500", "1000"), ("500 mg",)),
        (("500",), ("500 mg", "500 mg")),
        (("500", "1000"), ("500 mg", "850 mg")),
        (("500", "500 mg"), ("500 mg", "1000 mg")),
    ],
)
def test_a_strength_missing_or_extra_asks_every_row_of_the_name(
    doses: tuple[str, ...], paper: tuple[str, ...]
) -> None:
    rows = run([spoken("Glycomet", *doses)], [printed("Glycomet", d) for d in paper])
    assert len(rows) == len(paper)
    assert all(r.ask and r.state == "close" and "strength" in r.why for r in rows)
    assert [r.heard is not None for r in rows].count(True) == 1


@pytest.mark.parametrize("name", ["Telma", "Telmaa"])  # and one that only comes near
@pytest.mark.parametrize("doses", [("forty",), ("forty", "eighty")])
def test_a_heard_medicine_stands_beside_the_printed_row_of_its_strength(
    name: str, doses: tuple[str, ...]
) -> None:
    paper = [printed("Telma", d) for d in ("120 mg", "80 mg", "40 mg")]
    one, other = (run([spoken(name, *doses)], order) for order in (paper, paper[::-1]))
    assert one[0].heard and one[0].paper and one[0].paper.dose == "40 mg"
    assert one[0] == other[0]
    assert sorted(map(repr, one)) == sorted(map(repr, other))
    assert all(r.ask for r in one)


@pytest.mark.parametrize("other", [("sixty",), ()])
def test_without_such_a_row_the_first_that_is_left_is_taken(other: tuple[str, ...]) -> None:
    heard = [spoken("Telma", *other), spoken("Telma", "forty")]
    rows = run(heard, [printed("Telma", "40 mg"), printed("Telma", "80 mg")])
    assert [(r.paper.dose, r.ask) for r in rows if r.paper] == [("80 mg", True), ("40 mg", True)]
    rows = run(heard[:1], [printed("Telma", "40 mg"), printed("Telma", "80 mg")])
    assert [(r.heard is not None, r.paper and r.paper.dose) for r in rows] == [
        (True, "40 mg"),
        (False, "80 mg"),
    ]


def test_one_doubt_among_two_strengths_asks_both() -> None:
    medicine = SpokenMedicine(
        "Glycomet", (Dose("500", 0, False), Dose("1000", 0, True)), None, None, "new", "new", (0,)
    )
    paper = [printed("Glycomet", "500"), printed("Glycomet", "1000")]
    rows = run([medicine], paper, sentences=said("Glycomet 500 and 1000."))
    assert [r.why for r in rows] == [("doubt",), ("doubt",)]


def test_one_name_heard_as_two_medicines_is_asked() -> None:
    heard = [spoken("Ciplar LA", "20"), spoken("CiplarLA", "20")]
    rows = run(heard, [printed("Ciplar-LA", "20")])
    assert [(r.state, r.ask) for r in rows] == [("close", True), ("only_heard", True)]
    assert all("doses" in r.why for r in rows)


def test_the_closest_names_are_paired_first_and_each_once() -> None:
    heard = [spoken("Cetzine", "5"), spoken("Cetzin", "5")]
    rows = run(heard, [printed("Cetzin", "10"), printed("Cetzine", "10")])
    assert [(r.heard.name, r.paper.name) for r in rows if r.heard and r.paper] == [
        ("Cetzine", "Cetzine"),
        ("Cetzin", "Cetzin"),
    ]


# The ten unseen made-up visits, their medicines written by hand: name, strengths said, change.
_VISITS: dict[str, tuple[list[tuple[str, tuple[str, ...], Change]], list[tuple[str, str]]]] = {
    "diabetes": (
        [
            ("Glycomet", ("500", "1000"), "continued"),
            ("Amaryl", (), "stopped"),
            ("Zita", ("20",), "new"),
            ("Atorva", ("10",), "continued"),
        ],
        [("Glycomet", "500 mg"), ("Glycomet", "1000 mg"), ("Atorva", "20 mg")],
    ),
    "ear": (
        [("Moxikind-CV", ("4 ml",), "new"), ("Calpol", ("6 ml",), "new")],
        [("Moxikind", "4 ml"), ("Calpol", "6 ml"), ("Cetzine", "5 ml")],
    ),
    "migraine": (
        [("Ciplar-LA", ("20",), "new"), ("Naprosyn", ("500 mg",), "new")],
        [("Ciplar-LA", "40 mg"), ("Naprosyn", "500 mg")],
    ),
    "skin": (
        [("Tacroz", ("0.1", "0.03"), "new"), ("Allegra", ("120",), "new")],
        [("Tacroz", "0.1%"), ("Tacroz", "0.03%"), ("Allegra-M", "120/10 mg")],
    ),
}


def test_the_six_planted_differences_are_all_asked_or_shown() -> None:
    seen: dict[str, list[tuple[str, str | None, str | None, bool]]] = {}
    for visit, (meds, paper) in _VISITS.items():
        rows = run([spoken(n, *d, change=c) for n, d, c in meds], [printed(n, d) for n, d in paper])
        seen[visit] = shown(rows)
    assert ("close", "Atorva", "Atorva", True) in seen["diabetes"]
    assert ("only_heard", "Zita", None, True) in seen["diabetes"]
    assert ("close", "Moxikind-CV", "Moxikind", True) in seen["ear"]
    assert ("only_paper", None, "Cetzine", False) in seen["ear"]
    assert ("close", "Ciplar-LA", "Ciplar-LA", True) in seen["migraine"]
    assert ("close", "Allegra", "Allegra-M", True) in seen["skin"]
    unasked = [(v, row[1]) for v, rows in seen.items() for row in rows if row[0] == "same"]
    assert unasked == [
        ("diabetes", "Glycomet"),
        ("diabetes", "Glycomet"),
        ("ear", "Calpol"),
        ("migraine", "Naprosyn"),
        ("skin", "Tacroz"),
        ("skin", "Tacroz"),
    ]


def test_no_row_is_ever_dropped_or_doubled() -> None:
    names = ["Telma", "Telma H", "Pan", "Pan-D", "Dolo", "Cetzine", "Zita", "Tab. Telma"]
    doses = ["40", "80", "500 mg"]
    rng = random.Random(5)
    for _ in range(400):
        heard = [
            spoken(
                n,
                *rng.sample(doses, rng.randint(0, 3)),
                change=rng.choice(["new", "stopped"]),
                doubt=rng.random() < 0.3,
            )
            for n in rng.sample(names, rng.randint(0, 5))
        ]
        paper = [
            printed(rng.choice([*names, None]), rng.choice([*doses, None]))
            for _ in range(rng.randint(0, 5))
        ]
        given = rng.choice([paper, paper, None])
        rows = run(heard, given, same_day=rng.random() < 0.8)
        assert sorted(id(r.paper) for r in rows if r.paper) == sorted(map(id, given or []))
        # a heard medicine is split only into its own strengths, each shown once
        got = Counter((r.heard.name, d.words) for r in rows if r.heard for d in r.heard.doses)
        assert got == Counter((m.name, d.words) for m in heard for d in m.doses)
        assert {r.heard.name for r in rows if r.heard} == {m.name for m in heard}
        for r in rows:
            assert r.ask is bool(r.why)
            assert r.ask or r.state in ("same", "only_paper")
            assert r.state != "same" or not r.ask
        heard_rows = [r.heard is not None for r in rows]
        assert heard_rows == sorted(heard_rows, reverse=True)


@pytest.mark.parametrize(
    ("name", "known", "out"),
    [
        ("Cetrizine", ["Cetirizine", "Telma"], "Cetirizine"),
        ("Telma", ["Telma H", "Telma"], "Telma"),
        ("Telma", ["Telma", "telma"], "Telma"),
        ("Crocin", ["Paracetamol"], None),
        ("Telma", [], None),
    ],
)
def test_offer(name: str, known: list[str], out: str | None) -> None:
    assert offer(name, known) == out


def test_an_offer_between_two_names_is_no_offer() -> None:
    assert offer("Cetzin", ["Cetzine", "Cetzina"]) is None
    assert offer("Cefuxime", ["Cefixime", "Cefuroxime"]) is None


@pytest.mark.parametrize("name", ["Dolo 650", "Dolo Plus", "Dolo 650 mg Tablet"])
def test_a_printed_suffix_or_strength_does_not_hide_a_heard_name(name: str) -> None:
    (row,) = run([], [printed(name, "650 mg")], sentences=said("Take Dolo if it hurts."))
    assert (row.state, row.ask, row.why) == ("close", True, ("not_listed",))


def through(
    lines: list[str],
    meds: list[dict[str, object]],
    paper: list[Medicine],
    *,
    names: list[str] | None = None,
    unheard: tuple[int, ...] = (),
) -> list[Compared]:
    """Through `draft`, with a made-up model answer, then `compare`."""
    sentences = said(*lines, unheard=unheard)
    full = [{"timing": None, "duration": None, "change": "new", **m} for m in meds]
    all_names = names if names is not None else [m["name"] for m in meds]
    answers = {"medicines": full, "names": all_names}
    result = draft(
        sentences, lambda system, user, schema: {"found": answers.get(schema["title"], [])}
    )
    return compare(
        result.medicines,
        paper,
        sentences=sentences,
        unplaced=result.unplaced,
        same_day=True,
        complete=not {"medicines", "names"} & set(result.failed),
    )


def one_med(name: str, *doses: str, at: tuple[int, ...] = (0,)) -> dict[str, object]:
    return {"name": name, "doses": list(doses), "sentences": list(at)}


@pytest.mark.parametrize(
    "printed_name",
    [
        "Crocin Advance",
        "Pan-DSR",
        "Omez-DSR",
        "Seroflo Rotacap",
        "Foracort Rotacap",
        "Budecort Respules",
        "Lantus Solostar",
        "NovoRapid FlexPen",
        "Amoxicillin Clavulanate",
        "Insulin Glargine",
        "Calcium Carbonate",
    ],
)
def test_a_longer_printed_name_is_not_called_unheard(printed_name: str) -> None:
    first = re.split(r"[ -]", printed_name)[0]
    lines = [f"Take {first} if there is fever."]
    (row,) = through(lines, [], [printed(printed_name, "500 mg")], names=[first])
    assert (row.state, row.ask, row.sentences) == ("close", True, (0,))


def test_a_name_that_goes_on_is_one_row_with_both() -> None:
    (row,) = run([spoken("Crocin", "500")], [printed("Crocin Advance", "500 mg")])
    assert (row.state, row.why) == ("close", ("name",))


@pytest.mark.parametrize(
    ("line", "name"),
    [
        ("Come in, come in, sit.", "Omez"),
        ("Is that an issue?", "Pan"),
        ("Can I ask you something?", "Candid"),
        ("Come back then.", "Aten"),
    ],
)
def test_an_everyday_word_is_not_a_short_printed_name(line: str, name: str) -> None:
    (row,) = run([], [printed(name, "20 mg")], sentences=said(line))
    assert (row.state, row.ask, row.sentences) == ("only_paper", False, ())


def test_the_careful_search_keeps_the_near_spelling_of_a_short_name() -> None:
    lines = said("Telma 40 daily.", "Walk.", "Telna from tomorrow.")
    (row,) = run([spoken("Telma", "40")], [printed("Telma", "40")], sentences=lines, unplaced=(2,))
    assert row.why == ("unplaced",)


@pytest.mark.parametrize(
    ("line", "heard", "strength", "names"),
    [
        ("Take Telma H forty once a day.", "Telma", "forty", ["Telma H"]),
        ("Take Telma forty H once a day.", "Telma", "forty", ["Telma"]),
        ("Take Dolo six fifty plus twice a day.", "Dolo", "six fifty", ["Dolo"]),
        ("Take Pan-D forty before breakfast.", "Pan", "forty", ["Pan-D"]),
        ("Give Moxikind CV four ml twice a day.", "Moxikind", "four ml", ["Moxikind CV"]),
        ("Take Ecosprin AV seventy five at night.", "Ecosprin", "seventy five", ["Ecosprin AV"]),
        ("Then Taxim O two hundred, twice a day.", "Taxim", "two hundred", ["Taxim"]),
        ("Take Telma forty mg H daily.", "Telma", "forty mg", ["Telma"]),
    ],
)
def test_a_suffix_the_model_left_off_is_asked(
    line: str, heard: str, strength: str, names: list[str]
) -> None:
    paper = [printed(heard, str(number_said(strength.removesuffix(" mg").removesuffix(" ml"))))]
    (row,) = through([line], [one_med(heard, strength)], paper, names=names)
    assert (row.state, row.why, row.sentences) == ("close", ("name",), (0,))


@pytest.mark.parametrize(
    "line",
    [
        "Take Telma forty a day.",
        "Take Telma forty, H is for the other one.",
        "Take Telma forty. H comes later.",
        "Take Telma 40 g daily.",
        "Take Telma 1 gm daily.",
    ],
)
def test_what_is_no_suffix(line: str) -> None:
    found = re.search(r"forty|40|1", line)
    assert found
    number = found[0]
    (row,) = run([spoken("Telma", number)], [printed("Telma", number)], sentences=said(line))
    assert row.why == ()


def test_the_suffix_of_another_heard_medicine_is_its_own() -> None:
    lines = said("Pan forty in the morning.", "Pan D forty at night.")
    heard = [spoken("Pan", "40"), spoken("Pan D", "40", at=1)]
    rows = run(heard, [printed("Pan", "40"), printed("Pan-D", "40")], sentences=lines)
    assert [r.why for r in rows] == [(), ()]


@pytest.mark.parametrize(("heard", "paper"), [("Dolo+", "Dolo"), ("Dolo", "Dolo+")])
def test_a_plus_sign_is_part_of_the_name(heard: str, paper: str) -> None:
    (row,) = run([spoken(heard, "650")], [printed(paper, "650")])
    assert (row.state, row.why) == ("close", ("name",))


@pytest.mark.parametrize("name", ["-", "?", "...", ""])
def test_a_printed_name_of_signs_only_is_asked(name: str) -> None:
    (row,) = run([], [printed(name, "20 mg")])
    assert (row.state, row.ask, row.why) == ("only_paper", True, ("no_name",))


_FILLER = ("Walk half an hour every day.", "Eat less salt.", "Sleep on time.")


@pytest.mark.parametrize(
    ("last", "unheard"),
    [
        ("So from tomorrow the Telmaa eighty.", ()),
        ("Telma eighty from tomorrow.", (4,)),
        ("Telma, eighty from tomorrow.", (4,)),
    ],
)
def test_another_number_after_the_name_is_asked_wherever_it_is(
    last: str, unheard: tuple[int, ...]
) -> None:  # the model gives only the first strength
    lines = ["Take Telma forty once a day.", *_FILLER, last]
    (row,) = through(lines, [one_med("Telma", "forty")], [printed("Telma", "40")], unheard=unheard)
    assert (row.why, row.sentences) == (("other_line",), (0, 4))


def test_the_old_row_is_asked_when_both_spellings_are_listed() -> None:
    lines = ["Take Telma forty once a day.", *_FILLER, "So from tomorrow the Telmaa eighty."]
    meds = [one_med("Telma", "forty"), one_med("Telmaa", "eighty", at=(4,))]
    rows = through(lines, meds, [printed("Telma", "40")])
    assert [r.ask for r in rows] == [True, True]


def test_the_same_number_said_again_is_not_another() -> None:
    lines = said("Telma 40 daily.", "Yes, the Telma forty.")
    (row,) = run([spoken("Telma", "40 mg")], [printed("Telma", "40")], sentences=lines)
    assert row.why == ()


def test_a_number_in_the_name_is_not_another_strength() -> None:
    lines = said("Uprise D3 sixty thousand weekly.")
    (row,) = run(
        [spoken("Uprise D3", "60000")], [printed("Uprise D3", "60000 IU")], sentences=lines
    )
    assert row.why == ()


@pytest.mark.parametrize(
    "lines",
    [
        ["Take Telma forty.", "No, make it eighty."],
        ["Take Telma forty. No, make it eighty, once a day."],
        ["You are on Telma forty, we go up to Telma eighty from Monday."],
        ["Telma forty stays, but we increase it to eighty from Monday."],
    ],
)
def test_an_old_and_a_new_strength_both_printed_are_asked(lines: list[str]) -> None:  # S17
    meds = [one_med("Telma", "forty", "eighty", at=tuple(range(len(lines))))]
    rows = through(lines, meds, [printed("Telma", "40 mg"), printed("Telma", "80 mg")])
    assert [(r.state, r.ask) for r in rows] == [("close", True)] * 2
    assert all("doses" in r.why for r in rows)


def test_an_unfinished_draft_asks_every_row() -> None:
    heard = [spoken("Telma", "40"), spoken("Zita", "20")]
    paper = [printed("Telma", "40"), printed("Shelcal", "500")]
    rows = run(heard, paper, complete=False)
    assert [(r.state, r.ask) for r in rows] == [
        ("close", True),
        ("only_heard", True),
        ("only_paper", True),
    ]
    assert all("not_all_read" in r.why for r in rows)
    assert all("not_all_read" in r.why for r in run(heard, None, complete=False))


@pytest.mark.parametrize(
    ("lines", "why"),
    [
        (("Telma 40.", "H is the next letter."), ()),
        (("Telma 40", "H daily."), ("name",)),
        (("Telma 40 daily.", "And Telma H at night."), ("name",)),
        (("Telma 40+ daily.",), ("name",)),
    ],
)
def test_a_suffix_is_looked_for_where_the_name_goes_on(
    lines: tuple[str, ...], why: tuple[str, ...]
) -> None:
    (row,) = run([spoken("Telma", "40")], [printed("Telma", "40")], sentences=said(*lines))
    assert row.why == why
    assert row.sentences == ((0, 1) if "And Telma H at night." in lines else (0,))


def test_a_word_of_change_says_nothing_about_a_single_strength() -> None:
    lines = said("No, not today, Telma 40 daily.")
    (row,) = run([spoken("Telma", "40")], [printed("Telma", "40")], sentences=lines)
    assert row.why == ()


def test_only_a_short_name_needs_the_closer_match() -> None:
    (row,) = run([], [printed("Ecosprin", "75")], sentences=said("Take Ekospren daily."))
    assert (row.state, row.ask) == ("close", True)


def test_one_or_two_first_letters_are_not_a_name() -> None:
    (row,) = run([], [printed("D Cold Total", "5")], sentences=said("Vitamin D daily."))
    assert (row.state, row.ask) == ("only_paper", False)


@pytest.mark.parametrize("own", [(0, 2), (0,)])
def test_a_word_of_change_between_the_medicines_lines_is_seen(own: tuple[int, ...]) -> None:
    lines = ["Take Telma forty.", "No.", "Make it eighty."]
    meds = [one_med("Telma", "forty", "eighty", at=own)]
    rows = through(lines, meds, [printed("Telma", "40 mg"), printed("Telma", "80 mg")])
    assert [r.state for r in rows] == ["close", "close"]
    assert all("doses" in r.why for r in rows)


@pytest.mark.parametrize(
    "last",
    [
        "And stop the Telmaa.",
        "No, not the Telmaa any longer.",
        "Actually, about that Telmaa.",
        "Avoid the Telmaa till Monday.",
        "The Telmaa is not to be taken till Monday.",
    ],
)
def test_a_line_that_is_not_its_own_and_stops_or_changes_it_is_asked(last: str) -> None:
    lines = ["Take Telma forty once a day.", "Eat less salt.", last]
    (row,) = through(lines, [one_med("Telma", "forty")], [printed("Telma", "40")])
    assert ("other_line" in row.why, row.sentences) == (True, (0, 2))


def test_a_line_that_only_names_it_again_asks_nothing() -> None:
    lines = ["Take Telma forty once a day.", "Eat less salt.", "Is the Telmaa with you?"]
    (row,) = through(lines, [one_med("Telma", "forty")], [printed("Telma", "40")])
    assert row.why == ()


@pytest.mark.parametrize(
    "suffix", ["MV", "BL", "Beta", "CP", "GP", "EZ", "Spas", "RD", "Gold", "Advance", "Neo"]
)
@pytest.mark.parametrize(
    "line", ["Take Zorvit {} ten once a day.", "Take Zorvit ten {} once a day."]
)
def test_any_word_not_known_to_be_harmless_may_be_part_of_the_name(line: str, suffix: str) -> None:
    (row,) = run(
        [spoken("Zorvit", "10")], [printed("Zorvit", "10")], sentences=said(line.format(suffix))
    )
    assert (row.why, row.sentences) == (("name",), (0,))


@pytest.mark.parametrize(
    "after",
    [
        "once a day",
        "at night",
        "whenever it hurts",
        "for cough",
        "percent cream",
        "tablet",
        "in both eyes",
        "because of that",
        "helps you",
        "after breakfast",
        "x",
    ],
)
def test_an_ordinary_word_after_the_strength_asks_nothing(after: str) -> None:
    lines = said(f"Take Zorvit ten {after}.")
    (row,) = run([spoken("Zorvit", "10")], [printed("Zorvit", "10")], sentences=lines)
    assert row.why == (("name",) if after == "x" else ())


@pytest.mark.parametrize(
    ("heard", "paper"),
    [
        ("two tablets", "2 mg"),
        ("ten tablets", "10 mg"),
        ("four tablets", "4 mg"),
        ("two capsules", "2 mg"),
        ("two tablet", "2 mg"),
    ],
)
def test_a_count_of_tablets_is_no_strength(heard: str, paper: str) -> None:
    (row,) = run([spoken("Glimepiride", heard)], [printed("Glimepiride", paper)])
    assert (row.ask, row.why) == (True, ("strength",))


@pytest.mark.parametrize(
    ("line", "name", "heard_as"),
    [("Stop the Telna from today.", "Telma", "Telna"), ("Take Omes twenty mg.", "Omez", "Omes")],
)
def test_an_unplaced_line_keeps_the_looser_match_for_a_short_name(
    line: str, name: str, heard_as: str
) -> None:
    (row,) = through([line], [], [printed(name, "20 mg")], names=[heard_as])
    assert (row.state, row.ask, row.sentences) == ("close", True, (0,))


@pytest.mark.parametrize(
    ("lines", "own"),
    [
        (("Take Telma forty once a day.", "Walk daily.", "And stop the Telmaa."), (0, 2)),
        (("Take Telma forty in the morning. And stop the Telmaa.",), (0,)),
        (("Take Telma forty once a day.", "And stop the Telmaa, please."), (0, 1)),
    ],
)
def test_a_stop_under_another_spelling_is_asked_in_an_own_line(
    lines: tuple[str, ...], own: tuple[int, ...]
) -> None:
    (row,) = through(list(lines), [one_med("Telma", "forty", at=own)], [printed("Telma", "40")])
    assert "other_line" in row.why
    assert own[-1] in row.sentences


def test_a_stop_in_another_sentence_of_the_line_is_not_the_other_spellings() -> None:
    lines = said("Telma 40 daily. Is the Telmaa with you? Stop smoking.")
    (row,) = run([spoken("Telma", "40")], [printed("Telma", "40")], sentences=lines)
    assert row.why == ()


def test_a_word_of_change_one_line_after_the_last_own_line_is_seen_and_played() -> None:
    lines = said(
        "Telma forty in the morning and Telma eighty at night.", "No, sorry, only the eighty."
    )
    heard = [spoken("Telma", "forty", "eighty")]
    rows = run(heard, [printed("Telma", "40"), printed("Telma", "80")], sentences=lines)
    assert [(r.why, r.sentences) for r in rows] == [(("doses",), (0, 1))] * 2


def test_the_line_that_holds_the_word_of_change_is_played() -> None:
    lines = ["Take Telma forty.", "No.", "Make it eighty."]
    meds = [one_med("Telma", "forty", "eighty", at=(0, 2))]
    rows = through(lines, meds, [printed("Telma", "40 mg"), printed("Telma", "80 mg")])
    assert [r.sentences for r in rows] == [(0, 1, 2)] * 2


@pytest.mark.parametrize(
    "line",
    [
        "Take Telma AM forty.",
        "Take Telma am forty.",
        "Take Telma forty AM.",
        "Take Telma forty am daily.",
        "Take Telma AT forty.",
        "Take Telma at forty.",
        "Take Telma forty AT once a day.",
        "Take Telma forty at once a day.",
        "Take Telma A M forty.",
        "Take Telma a m forty.",
        "Take Telma forty A.M. daily.",
        "Take Telma forty A in the morning.",
        "Take Telma forty a in the morning.",
        "Take Telma A forty.",
        "Take Telma a forty.",
        "Take Telma Me forty.",
        "Take Telma at forty mg.",
        "Take Telma forty see daily.",
    ],
)
def test_a_word_that_ends_a_real_name_is_asked_however_it_is_written(line: str) -> None:
    (row,) = run([spoken("Telma", "40")], [printed("Telma", "40")], sentences=said(line))
    assert row.why == ("name",)


@pytest.mark.parametrize(
    ("name", "line"),
    [
        ("Arpimune", "Start Arpimune ME forty."),
        ("Rablet", "Start Rablet IT forty."),
        ("Rablet", "Start Rablet forty it."),
        ("Lipicure", "Start Lipicure AS forty."),
        ("Humalog", "Start Humalog Mix forty."),
        ("Humalog", "Start Humalog mix forty."),
        ("Montek", "Take Montek forty by ten by five daily."),
        ("Montek", "Take Montek forty per 10 daily."),
    ],
)
def test_the_real_names_the_review_found_are_asked(name: str, line: str) -> None:
    (row,) = run([spoken(name, "40")], [printed(name, "40")], sentences=said(line))
    assert "name" in row.why


def test_a_strength_that_has_a_second_part_in_its_line_is_asked() -> None:
    line = said("Take Montek forty by ten tablet daily.")
    (row,) = run([spoken("Montek", "40")], [printed("Montek", "40")], sentences=line)
    assert (row.ask, row.why) == (True, ("other_line",))


@pytest.mark.parametrize(
    "after",
    [
        "at night",
        "at bedtime",
        "at 9 pm",
        "at the same time",
        "a day",
        "a week",
        "a tablet daily",
        "per day",
        "by mouth",
        "Monday to Friday",
        "OK",
        "doctor",
        "Tablet daily",
        "if needed",
    ],
)
def test_a_plain_phrase_after_the_strength_stays_quiet(after: str) -> None:
    (row,) = run(
        [spoken("Telma", "40")],
        [printed("Telma", "40")],
        sentences=said(f"Take Telma forty {after}."),
    )
    assert row.why == ()


def test_a_capital_that_only_starts_a_line_is_no_suffix() -> None:
    lines = said("Take Telma forty", "After food.")
    (row,) = run([spoken("Telma", "40")], [printed("Telma", "40")], sentences=lines)
    assert row.why == ()


@pytest.mark.parametrize("line", ["Get an HbA1c done.", "Come on Monday, can I help."])
def test_a_place_made_of_harmless_words_is_no_place_of_a_name(line: str) -> None:
    lines = said("Take Pan forty once a day.", line)
    (row,) = run([spoken("Pan", "40")], [printed("Pan", "40")], sentences=lines)
    assert row.why == ()


def test_a_near_name_with_a_suffix_is_still_asked_beside_harmless_words() -> None:
    lines = said("Take Telma forty once a day.", "Then Telna H from Monday.")
    (row,) = run([spoken("Telma", "40")], [printed("Telma", "40")], sentences=lines)
    assert "name" in row.why


@pytest.mark.parametrize(
    "number", ["200/6", "1/2", "0.5", "1/0", "12.", "1,000", "40/5", "40/12.5", "9:30", "."]
)
def test_no_odd_number_stops_the_comparison(number: str) -> None:
    lines = [
        f"Take Telma forty at {number} twice a day.",
        f"Keep it at {number} tablet.",
        f"Take it by {number} and make it {number} a glass of water.",
        f"Make it {number} katori and Telma {number} from Monday.",
        f"It met at {number} last week.",
    ]
    meds = [one_med("Telma", "forty", at=(0,)), one_med("Met", number, at=(4,))]
    assert through(lines, meds, [printed("Telma", "40 mg"), printed("Met", number)])


@pytest.mark.parametrize("line", ["Take an D forty from Monday.", "Take an b forty from Monday."])
def test_a_single_letter_after_a_harmless_word_is_still_a_name_going_on(line: str) -> None:
    lines = said("Take Pan forty once a day.", line)
    (row,) = run([spoken("Pan", "40")], [printed("Pan", "40")], sentences=lines)
    assert "name" in row.why


def test_a_word_off_the_list_is_still_harmless_as_a_place() -> None:
    lines = said("Take Met forty once a day.", "Let me see.")
    (row,) = run([spoken("Met", "40")], [printed("Met", "40")], sentences=lines)
    assert row.why == ()


@pytest.mark.parametrize(
    "lines",
    [
        ["Take Telma forty.", "Make it eighty tablet."],
        ["Take Telma forty.", "From Monday make it eighty tablet."],
        ["Take Telma forty.", "Take eighty tablet from Monday."],
        ["Take Telma forty.", "Take eighty capsule from Monday."],
    ],
)
def test_a_number_over_ten_before_one_tablet_is_a_strength_in_any_line(lines: list[str]) -> None:
    (row,) = through(lines, [one_med("Telma", "forty", at=(0,))], [printed("Telma", "40 mg")])
    assert row.ask


@pytest.mark.parametrize("line", ["Take one tablet.", "Thirty tablets in all.", "Buy ten tablet."])
def test_a_count_of_tablets_in_another_line_asks_nothing(line: str) -> None:
    lines = ["Take Telma forty.", line]
    (row,) = through(lines, [one_med("Telma", "forty", at=(0,))], [printed("Telma", "40 mg")])
    assert row.why == ()
