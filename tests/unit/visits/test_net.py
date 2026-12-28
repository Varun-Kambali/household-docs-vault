"""Whether anybody is asked about a line that can end, change or replace a medicine without naming
it: on a medicine's row, or as a line of its own under what was heard and not placed. The paper
agrees with what was heard, so nothing else asks. No model: each answer is one it can give."""

from datetime import date

import pytest

from household_vault.schemas.medical import Medicine
from household_vault.visits.note import answered, lines
from tests.draft_answers import medicine, one, said
from tests.ends_unnamed import SENTENCES

DAY = date(2026, 11, 18)
TWO = {"Losar fifty in the morning.": "Losar", "Telma forty at night.": "Telma"}


def who_asks(*talk, after=TWO):
    """Who asks a person something: the names of the medicine rows, and the words of the lines
    under what was heard and not placed. `after` holds the lines that name a medicine first, each
    with its name; the word after the name is the strength."""
    given = [medicine(n, i, doses=[t.split()[1]]) for i, (t, n) in enumerate(after.items(), 1)]
    for one_ in given:
        one_["change"] = "continued"
    sentences = said(*after, *talk)
    draft = one(sentences, *given)
    paper = [Medicine(name=m["name"], dose=m["doses"][0]) for m in given]
    found = lines(draft, paper, sentences=sentences, same_day=True, day=DAY, own=[], stored={})
    asking = [x for x in answered(found, {}) if x.needs and x.answer is None]
    rows = [x.about.name for x in asking if x.part == "medicine"]
    return rows, [x.words for x in asking if x.part == "unplaced"]


def test_nothing_is_asked_when_only_the_medicines_are_said():
    assert who_asks() == ([], [])


@pytest.mark.xfail(reason="only the rules for known phrases ask so far")
@pytest.mark.parametrize("text", SENTENCES)
def test_a_line_that_ends_or_changes_a_medicine_without_its_name_is_asked(text):
    assert who_asks(text) != ([], [])
