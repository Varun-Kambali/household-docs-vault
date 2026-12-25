"""Visits and their sentences in the database."""

import dataclasses
from datetime import date

import pytest

from household_vault.doctypes import DocType
from household_vault.search.index import KeywordIndex
from household_vault.visits.hear import Sentence
from household_vault.visits.store import Visits
from tests.conftest import add_doc, row

SAID = [
    Sentence(1, 0.0, 4.5, "Take zyxadrine at night.", True),
    Sentence(3, 6.0, 7.25, "Any silly.", False),
]


def _recording(store, doc_id="r1", owner="p1"):
    add_doc(store, doc_id, "visit_recording", {"patient": "x", "date": "2026-11-01"}, [], owner)


@pytest.fixture
def visits(store):
    _recording(store)
    return Visits(store)


def test_a_new_visit_waits_and_takes_its_owner_and_day_from_the_recording(visits):
    visit = visits.start("r1")
    assert (visit.recording, visit.owner, visit.day) == ("r1", "p1", date(2026, 11, 1))
    assert (visit.state, visit.trouble, visit.draft, visit.answers) == ("waiting", None, {}, {})
    assert (visit.noisy, visit.left_out, visit.day_known) == (False, [], False)
    assert (visit.prescription, visit.note, visit.confirmed_by, visit.confirmed_at) == (
        None,
        None,
        None,
        None,
    )
    assert visits.of_recording("r1") == visit


def test_starting_again_gives_the_visit_that_is_there(visits):
    assert visits.start("r1") == visits.start("r1")


def test_a_paper_that_is_no_recording_of_ours_has_no_visit(visits):
    assert visits.of_recording("nothing") is None
    with pytest.raises(KeyError):
        visits.start("nothing")


def test_what_is_saved_comes_back(visits, store, now):
    _recording(store, "p", "p1")
    visit = dataclasses.replace(
        visits.start("r1"),
        state="confirmed",
        trouble="crashed",
        draft={"medicines": ["a"]},
        answers={"1": "yes"},
        noisy=True,
        left_out=[(1.5, 20.0)],
        day_known=True,
        prescription="p",
        note="p",
        confirmed_by="Ravi",
        confirmed_at=now,
    )
    assert visits.save(visit) == visit
    assert visits.of_recording("r1") == visit


def test_saving_a_visit_that_is_gone_brings_nothing_back(visits, store):
    visit = visits.start("r1")
    store.remove_document("r1")
    with pytest.raises(KeyError):
        visits.save(visit)


def test_sentences_are_replaced_and_keep_their_numbers(visits):
    visit = visits.start("r1")
    visits.set_sentences(visit.id, SAID)
    visits.set_sentences(visit.id, SAID)
    assert visits.sentences(visit.id) == SAID


def test_a_card_number_said_aloud_is_masked(visits):
    number = "4111 1111 1111 1111"  # the usual test number
    visit = visits.start("r1")
    visits.set_sentences(visit.id, [Sentence(1, 0.0, 1.0, f"pay with {number}", True)])
    assert number not in visits.sentences(visit.id)[0].text


def test_the_owner_follows_the_paper_while_the_recording_is_there(visits, store):
    visit = visits.start("r1")
    store.replace_document(row("r1", owner="p2", doc_type=DocType.visit_recording), [], None)
    assert visits.of_recording("r1").owner == "p2"
    assert visits.get(visit.id).owner == "p2"


def test_a_visit_nobody_confirmed_goes_with_its_recording(visits, store):
    visit = visits.start("r1")
    visits.set_sentences(visit.id, SAID)
    store.remove_document("r1")
    assert visits.get(visit.id) is None
    assert store.conn.execute("select count(*) from sentences").fetchone()[0] == 0


def test_a_confirmed_visit_stays_without_recording_transcript_or_draft(visits, store, tmp_path):
    visit = visits.start("r1")
    visits.set_sentences(visit.id, SAID)
    said = {"words": "Zyxadrine at night"}
    visits.save(dataclasses.replace(visit, state="confirmed", draft=said, answers={"b": 2}))
    store.replace_document(
        row("r1", owner="p2", doc_type=DocType.visit_recording, doc_date=date(2026, 10, 3)),
        [],
        None,
    )
    store.remove_document("r1")
    left = visits.get(visit.id)
    assert (left.recording, left.owner, left.day) == (None, "p2", date(2026, 10, 3))
    assert (left.state, left.draft, left.answers) == ("confirmed", {}, {"b": 2})
    assert visits.sentences(visit.id) == []
    files = list((tmp_path / "db").glob("vault.db*"))
    assert files
    assert not any(b"Zyxadrine at night" in f.read_bytes() for f in files)


def test_a_note_or_prescription_that_goes_is_forgotten(visits, store):
    _recording(store, "note")
    visit = visits.save(dataclasses.replace(visits.start("r1"), prescription="note", note="note"))
    store.remove_document("note")
    left = visits.get(visit.id)
    assert (left.prescription, left.note) == (None, None)


def test_the_transcript_is_not_in_search(visits, store):
    visit = visits.start("r1")
    visits.set_sentences(visit.id, SAID)
    index = KeywordIndex(store)
    index.rebuild()
    for table in ("search_text", "lines", "vectors"):
        rows = store.conn.execute(f"select * from {table}").fetchall()
        assert not any("zyxadrine" in str(v) for r in rows for v in r)
    assert not index.search("zyxadrine")
