"""Scoring for the word-list test: what became of each medicine that was spoken."""

import pytest

from spikes.transcription.names import base_name, invented, judge, short_list

KNOWN = ["Atorvastatin", "Rosuvastatin", "Cefixime", "Cefuroxime", "Telma", "Dolo", "Zyrcold"]


@pytest.mark.parametrize(
    ("spoken", "base"),
    [
        ("Atorvastatin 10", "atorvastatin"),
        ("Dolo 650 tablet", "dolo"),
        ("Gelusil tablet", "gelusil"),
        ("Pantop DSR 40", "pantop dsr"),
        ("500 mg", ""),
        ("antibiotic", ""),
        ("Cipla Limited", ""),
        ("Triolmezest 40mg", "triolmezest"),
        ("Nebicard T 5mg by 40mg", "nebicard t"),
        ("Duolin 50 microgram by 500 microgram", "duolin"),
        ("Lulifin 1% weight by weight", "lulifin"),
        ("anti-diabetic drugs", ""),
        ("alpha glucosidase inhibitors", ""),
        ("monitor temperature every 6 hours and record it", ""),
    ],
)
def test_the_name_is_kept_without_its_dose_form_or_company(spoken: str, base: str) -> None:
    assert base_name(spoken) == base


def test_a_name_written_right_is_exact() -> None:
    assert judge("atorvastatin", "take Atorvastatin ten at night", KNOWN) == "exact"


def test_a_misspelling_with_one_clear_neighbour_can_be_matched() -> None:
    assert judge("atorvastatin", "take atovastatin at night", KNOWN) == "matchable"


def test_a_name_heard_as_two_words_can_be_matched() -> None:
    assert judge("zyrcold", "Zir cold syrup twice a day", KNOWN) == "matchable"


def test_another_real_medicine_in_its_place_is_a_swap() -> None:
    assert judge("cefixime", "start cefuroxime tonight", KNOWN) == "swapped"


def test_a_spelling_between_two_medicines_is_not_matched_for_the_owner() -> None:
    assert judge("abcdex", "start abcdey tonight", ["Abcdex", "Abcdez"]) == "unsure"


def test_a_name_that_is_not_there_is_lost() -> None:
    assert judge("telma", "drink more water and walk daily", KNOWN) == "lost"


def test_another_spoken_medicine_nearby_does_not_make_a_lost_name_a_swap() -> None:
    assert judge("zyrcold", "take Telma daily", KNOWN) == "lost"


def test_a_short_name_inside_a_longer_word_is_not_exact() -> None:
    assert judge("dolo", "the dolomites are far", KNOWN) != "exact"


def test_names_from_the_list_that_nobody_said_are_invented() -> None:
    truth = "take Telma in the morning"
    got = "take Telma in the morning and Cefixime at night"
    assert invented(truth, got, ["Telma", "Cefixime", "Dolo"]) == ["cefixime"]


def test_a_short_list_holds_the_right_names_and_the_same_fillers_every_time() -> None:
    first = short_list(["telma"], KNOWN, size=4, seed="clip-1")
    assert "Telma" in first and len(first) == 4
    assert first == short_list(["telma"], KNOWN, size=4, seed="clip-1")


def test_a_list_can_leave_the_right_names_out() -> None:
    assert "Telma" not in short_list(["telma"], KNOWN, size=6, seed="x", with_right=False)
