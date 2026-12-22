""" "Last blood test": the newest paper of a kind, picked and answered by code."""

from datetime import date, datetime, timedelta

import pytest

from household_vault.doctypes import AREA, DATE_FIELD, DocType
from household_vault.search.answer import MIN_VECTOR, Answer, NoAnswer, compose, format_date
from household_vault.search.dates import DateRange
from household_vault.search.query import Query
from household_vault.search.retrieve import Searcher
from household_vault.search.sentence import apply_part, render, sentence
from household_vault.search.vectors import VectorIndex
from tests.conftest import HOUSEHOLD, PageText, item_id, line, row
from tests.fakes import FakeEmbedder

TODAY = date(2026, 11, 21)
FILED = datetime(2026, 11, 20, 9, 0).astimezone()


@pytest.fixture
def newest(store, keyword):
    """Files papers and answers a query for the newest of them."""
    searcher = Searcher(store, keyword, VectorIndex(store, FakeEmbedder()))

    class Vault:
        def file(
            self,
            doc_id,
            day,
            kind=DocType.lab_report,
            owner="p1",
            lines=(),
            after=0,
            dated=True,
            printed=True,
            **f,
        ):
            name = DATE_FIELD[kind]
            text = [*lines, f"Date: {format_date(day)}"] if dated and printed else list(lines)
            store.add_document(
                row(
                    doc_id,
                    item_id=item_id(store),
                    doc_type=kind,
                    area=AREA[kind].value,
                    owner=owner,
                    doc_date=day,
                    date_source="document" if dated else "received",
                    fields={**({name: day.isoformat()} if dated else {}), **f},
                    created_at=FILED + timedelta(hours=after),
                ),
                [(owner, "owner")],
                [PageText(page=0, width=1, height=1, lines=[line(t) for t in text])],
            )
            keyword.add(doc_id)
            searcher.vectors.add(doc_id)

        def rows(self, **q):
            return searcher.newest(Query(intent="lookup", newest=True, **q), MIN_VECTOR)

        def ask(self, **q):
            query = Query(intent="lookup", newest=True, **q)
            return compose(query, searcher.newest(query, MIN_VECTOR), store, TODAY)

    return Vault()


LAB = {"types": [DocType.lab_report]}
BILL = {"types": [DocType.utility_bill]}


def test_the_newest_paper_answers_with_its_date_and_page(newest):
    newest.file("old", date(2025, 3, 1))
    newest.file("new", date(2026, 10, 9))
    newest.file("mid", date(2026, 1, 5))
    got = newest.ask(**LAB)
    assert isinstance(got, Answer)
    assert (got.text, got.field, got.document_id, got.page) == ("9 Oct 2026", "date", "new", 0)
    assert got.lines and got.note is None
    assert [r.document_id for r in newest.rows(**LAB)] == ["new", "mid", "old"]


def test_two_of_the_same_date_take_the_later_filed_and_say_so(newest):
    newest.file("b", date(2026, 10, 9), after=2)
    newest.file("a", date(2026, 10, 9), after=1)
    newest.file("c", date(2026, 9, 9), after=3)
    got = newest.ask(**LAB)
    assert (got.document_id, got.note) == ("b", "2 papers have this date. This one was filed last.")


def test_a_paper_with_no_date_is_never_the_last(newest):
    newest.file("undated", date(2026, 11, 19), dated=False, lines=["Blood count"])
    newest.file("dated", date(2026, 2, 2))
    assert newest.ask(**LAB).document_id == "dated"
    assert [r.document_id for r in newest.rows(**LAB)] == ["dated", "undated"]


def test_only_papers_with_no_date_give_no_answer(newest):
    newest.file("undated", date(2026, 11, 19), dated=False, lines=["Blood count"])
    got = newest.ask(**LAB)
    assert isinstance(got, NoAnswer) and got.reason == "newest_unsure" and len(got.closest) == 1


def test_a_newest_paper_whose_date_was_misread_is_offered_and_not_called_missing(newest):
    # The reader took "02/12/2026" for "02/12/202ćł": the date is known, but no line prints it.
    lines = ["Kaveri Power Supply Co.", "Electricity bill", "02/12/202ćł"]
    newest.file("dec", date(2026, 12, 2), kind=DocType.utility_bill, lines=lines, printed=False)
    newest.file("apr", date(2026, 4, 13), kind=DocType.utility_bill, lines=["Electricity"])
    got = newest.ask(**BILL, words="electricity")
    assert isinstance(got, NoAnswer) and got.reason == "newest_unsure"
    assert got.closest[0] == newest.rows(**BILL, words="electricity")[0].rel_path
    assert newest.rows(**BILL, words="electricity")[0].document_id == "dec"


def test_a_detail_of_the_newest_that_is_not_on_its_page_is_still_a_missing_detail(newest):
    newest.file("dec", date(2026, 12, 2), kind=DocType.utility_bill, provider="Kaveri Power")
    got = newest.ask(**BILL, field="provider")
    assert isinstance(got, NoAnswer) and got.reason == "not_on_page"


def test_no_paper_of_the_kind_gives_no_answer(newest):
    newest.file("bill", date(2026, 10, 9), kind=DocType.utility_bill)
    assert newest.ask(**LAB) == NoAnswer("no_documents", [])


def test_a_person_and_a_range_still_narrow_it(newest):
    newest.file("ravi", date(2026, 10, 9), owner="p1")
    newest.file("suresh", date(2026, 4, 9), owner="p4")
    newest.file("suresh-old", date(2025, 4, 9), owner="p4")
    assert newest.ask(**LAB, people=["p4"]).document_id == "suresh"
    before = DateRange(end=date(2025, 12, 31))
    assert newest.ask(**LAB, people=["p4"], range=before).document_id == "suresh-old"


def test_a_water_bill_is_not_the_last_electricity_bill(newest):
    newest.file("water", date(2026, 11, 1), kind=DocType.utility_bill, lines=["Water bill"])
    newest.file("power", date(2026, 10, 1), kind=DocType.utility_bill, provider="BESCOM")
    assert newest.ask(**BILL, words="electricity").document_id == "power"
    assert newest.ask(**BILL).document_id == "water"
    assert newest.ask(**BILL, words="gas") == NoAnswer("no_documents", [])


def test_a_bill_that_prints_internet_banking_is_not_a_broadband_bill(newest):
    act = ["ACT Fibernet", "Broadband plan 100 Mbps"]
    newest.file("act", date(2026, 11, 2), kind=DocType.utility_bill, lines=act)
    newest.file("isp", date(2026, 11, 1), kind=DocType.utility_bill, lines=["Internet charges"])
    pay = ["Bangalore Electricity Supply Company", "Pay by internet banking or on the internet"]
    newest.file("power", date(2026, 12, 5), kind=DocType.utility_bill, lines=pay)
    assert [r.document_id for r in newest.rows(**BILL, words="broadband")] == ["act", "isp"]
    assert newest.ask(**BILL, words="electricity").document_id == "power"


def test_a_detail_of_the_only_paper_of_its_kind_needs_no_date(newest):
    newest.file(
        "pan",
        date(2026, 1, 1),
        kind=DocType.pan,
        dated=False,
        lines=["ABCPR1234F"],
        number="ABCPR1234F",
    )
    got = newest.ask(types=[DocType.pan], field="number")
    assert isinstance(got, Answer) and (got.document_id, got.note) == ("pan", None)
    assert newest.ask(types=[DocType.pan]) is None  # the one paper there is stands below
    newest.file(
        "pan-2",
        date(2026, 1, 1),
        kind=DocType.pan,
        dated=False,
        lines=["ABCPR1234F"],
        number="ABCPR1234F",
    )
    got = newest.ask(types=[DocType.pan], field="number")
    assert isinstance(got, NoAnswer) and got.reason == "newest_unsure"


def test_the_words_of_the_question_must_be_on_the_paper(newest):
    newest.file("lipids", date(2026, 11, 1), lines=["Lipid profile"])
    newest.file("thyroid", date(2026, 5, 1), lines=["Thyroid panel"])
    assert newest.ask(**LAB, words="thyroid").document_id == "thyroid"
    assert isinstance(newest.ask(**LAB, words="dentist"), NoAnswer)


def test_a_field_is_answered_from_the_newest_and_says_which_paper(newest):
    newest.file("old", date(2025, 3, 1), lab="Anand Labs", lines=["Anand Labs"])
    newest.file("new", date(2026, 10, 9), lab="Metro Diagnostics", lines=["Metro Diagnostics"])
    got = newest.ask(**LAB, field="lab")
    assert (got.text, got.document_id) == ("Metro Diagnostics", "new")
    assert got.note == "From the paper dated 9 Oct 2026."
    missing = newest.ask(**LAB, field="doctor")
    assert isinstance(missing, NoAnswer) and missing.reason == "no_field"


def test_a_person_the_household_does_not_hold_gets_no_answer(newest):
    newest.file("ravi", date(2026, 10, 9))
    got = newest.ask(**LAB, unread=["person: Anil"])
    assert isinstance(got, NoAnswer) and got.reason == "unknown_person"


def test_the_sentence_says_it_is_the_newest():
    q = Query(intent="lookup", newest=True, types=[DocType.lab_report], people=["p4"])
    said = sentence(q, HOUSEHOLD, TODAY)
    assert render(said) == "Showing the newest of lab reports for Suresh Rao, dated any time"
    assert [p.slot for p in said.parts] == ["what", "who", "when"]
    assert apply_part(q, "who", "p1", TODAY).newest is True
    q = q.model_copy(update={"role": "expiry", "range": DateRange(end=date(2027, 1, 1))})
    assert render(sentence(q, HOUSEHOLD, TODAY)) == (
        "Showing the newest of lab reports for Suresh Rao that expire by 1 Jan 2027"
    )
