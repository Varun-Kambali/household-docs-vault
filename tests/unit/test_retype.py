"""Changing the type or the person of a paper that is already filed: it is read again as the new
type, waits to be confirmed, and only then moves."""

import json
from datetime import date

import pytest

from household_vault.db import DocumentRow
from household_vault.doctypes import DocType
from household_vault.filing.filer import RelocateError
from household_vault.retype import CARD_IN, CARD_OUT, RetypeError, Retypes, ValueNeeded
from tests.conftest import World, drop, fileable
from tests.fakes import TruthModels

LAB = {"lab": "City Lab", "patient": "Kavita Rao", "date": "2026-05-02", "tests": ["TSH"]}
INVOICE = {"seller": "Croma", "invoice_date": "2026-05-03", "product": "Kettle", "amount": 1499}


class PerType(TruthModels):
    """Answers with the given fields for a type, and with the truth for any other."""

    def __init__(self, answers: dict[DocType, dict], **parts) -> None:
        super().__init__(**parts)
        self.answers = answers
        self.asked: list[DocType] = []

    def fill(self, doc_type, images, ocr_text, sha256):
        truth = super().fill(doc_type, images, ocr_text, sha256)
        self.asked.append(doc_type)
        return json.dumps(self.answers[doc_type]) if doc_type in self.answers else truth


@pytest.fixture
def models() -> PerType:
    return PerType({DocType.lab_report: dict(LAB), DocType.tax_invoice: dict(INVOICE)})


@pytest.fixture
def world(make_world, models) -> World:
    return make_world(models=models)


@pytest.fixture
def retypes(world) -> Retypes:
    return Retypes(world.worker, world.filer, world.store, world.store.household())


@pytest.fixture
def filed(world) -> DocumentRow:
    drop(world.vault, "scan.pdf", fileable(DocType.prescription).data)
    world.drain()
    (doc,) = world.store.documents_of_type(DocType.prescription)
    return doc


def corrections(w: World) -> list[tuple]:
    rows = w.store.conn.execute("select item_id, was, now from type_corrections order by id")
    return [tuple(r) for r in rows]


def test_it_is_read_again_and_moves_only_when_confirmed(world, retypes, filed):
    asked = retypes.ask(filed.id, DocType.lab_report)
    assert (asked.state, asked.doc_type) == ("reading", DocType.lab_report)
    assert world.store.item(filed.item_id).state == "filed"
    world.drain()
    ready = retypes.proposal(filed.id)
    assert (ready.state, ready.owner, ready.needs) == ("ready", "p2", [])
    assert ready.fields["lab"] == "City Lab" and ready.field_kinds["date"] == "date"
    assert world.store.document(filed.id) == filed  # nothing has moved

    moved = retypes.move(filed.id, DocType.lab_report, "p2", {})
    assert (moved.id, moved.doc_type, moved.owner) == (filed.id, DocType.lab_report, "p2")
    assert moved.rel_path == "Kavita Rao/Medical/Reports/2026-05-02 Lab report - City Lab.pdf"
    assert world.vault.exists(moved.rel_path) and not world.vault.exists(filed.rel_path)
    assert retypes.proposal(filed.id) is None


def test_the_fields_of_the_old_type_go_and_reminders_follow_the_new_one(world, retypes, filed):
    world.store.set_notes(filed.id, "Blue folder", "")
    retypes.ask(filed.id, DocType.lab_report)
    world.drain()
    moved = retypes.move(filed.id, DocType.lab_report, "p2", {})
    assert set(moved.fields) == {"lab", "patient", "date", "tests"}
    assert world.store.notes_of(filed.id).paper == "Blue folder"


def test_a_correction_is_recorded_once_with_the_two_types(world, retypes, filed):
    retypes.ask(filed.id, DocType.lab_report)
    world.drain()
    assert corrections(world) == []
    retypes.move(filed.id, DocType.lab_report, "p2", {})
    retypes.move(filed.id, DocType.lab_report, "p1", {})  # the person only: no type to correct
    assert corrections(world) == [(filed.item_id, "prescription", "lab_report")]


def test_a_missing_value_is_asked_for_before_anything_moves(world, retypes, filed, models):
    models.answers[DocType.lab_report]["date"] = None
    retypes.ask(filed.id, DocType.lab_report)
    world.drain()
    assert retypes.proposal(filed.id).needs == ["date"]
    with pytest.raises(ValueNeeded, match="date") as missing:
        retypes.move(filed.id, DocType.lab_report, "p2", {})
    assert missing.value.field == "date"
    with pytest.raises(ValueNeeded) as unusable:
        retypes.move(filed.id, DocType.lab_report, "p2", {"date": "yesterday-ish"})
    assert unusable.value.field == "date"
    assert world.store.document(filed.id) == filed
    moved = retypes.move(filed.id, DocType.lab_report, "p2", {"date": "02/05/2026"})
    assert moved.doc_date == date(2026, 5, 2) and moved.fields["date"] == "2026-05-02"


def test_a_corrected_field_stays_when_the_new_type_has_it(world, retypes, filed, models):
    item = world.store.item(filed.item_id)
    typed = {"date": "2026-01-09", "doctor": "Dr Rao"}
    world.store.update_item(item.id, overrides={**item.overrides, "fields": typed})
    retypes.ask(filed.id, DocType.lab_report)
    world.drain()
    fields = retypes.proposal(filed.id).fields
    assert fields["date"] == "2026-01-09" and "doctor" not in fields
    moved = retypes.move(filed.id, DocType.lab_report, "p2", {})
    assert moved.fields["date"] == "2026-01-09" and moved.doc_date == date(2026, 1, 9)


def test_a_household_type_goes_to_home(world, retypes, filed):
    retypes.ask(filed.id, DocType.tax_invoice)
    world.drain()
    assert retypes.proposal(filed.id).owner == "home"
    moved = retypes.move(filed.id, DocType.tax_invoice, "home", {})
    assert moved.owner == "home" and moved.rel_path.startswith("Home/Purchases/")


def test_a_type_with_no_name_keeps_the_owner(world, retypes, filed, models):
    models.answers[DocType.lab_report]["patient"] = None
    retypes.ask(filed.id, DocType.lab_report)
    world.drain()
    ready = retypes.proposal(filed.id)
    assert ready.owner == filed.owner and ready.needs == ["patient"]


def test_the_right_type_and_the_wrong_person_needs_no_reading(world, retypes, filed, models):
    asked = len(models.asked)
    other = "p2" if filed.owner != "p2" else "p1"
    moved = retypes.move(filed.id, filed.doc_type, other, {})
    assert moved.owner == other and moved.fields == filed.fields
    assert (moved.doc_date, moved.description) == (filed.doc_date, filed.description)
    assert moved.rel_path != filed.rel_path and world.vault.exists(moved.rel_path)
    assert len(models.asked) == asked


def test_the_same_type_and_person_moves_nothing(world, retypes, filed):
    before = len(world.activity.entries())
    assert retypes.move(filed.id, filed.doc_type, filed.owner, {}) == filed
    assert len(world.activity.entries()) == before and corrections(world) == []
    with pytest.raises(RetypeError, match="already"):
        retypes.ask(filed.id, filed.doc_type)


def test_a_person_who_is_not_in_the_household_is_refused(world, retypes, filed):
    with pytest.raises(RetypeError, match="household"):
        retypes.move(filed.id, filed.doc_type, "p9", {})
    assert world.store.document(filed.id) == filed


def test_a_change_to_or_from_a_card_is_refused(world, retypes, filed):
    with pytest.raises(RetypeError) as into:
        retypes.ask(filed.id, DocType.card_front)
    assert str(into.value) == CARD_IN
    world.store.conn.execute("update documents set secret_ref = 'x', doc_type = 'card_front'")
    with pytest.raises(RetypeError) as out:
        retypes.ask(filed.id, DocType.lab_report)
    assert str(out.value) == CARD_OUT
    with pytest.raises(RetypeError):
        retypes.move(filed.id, DocType.lab_report, "p1", {})


@pytest.mark.parametrize("doc_type", [DocType.other, DocType.visit_recording])
def test_only_a_type_that_can_be_filed_is_taken(retypes, filed, doc_type):
    with pytest.raises(RetypeError):
        retypes.ask(filed.id, doc_type)


def test_it_waits_its_turn_behind_a_paper_being_read(world, retypes, filed):
    drop(world.vault, "next.pdf", fileable(DocType.health_policy).data)
    world.worker.scan()
    retypes.ask(filed.id, DocType.lab_report)
    assert retypes.proposal(filed.id).waiting == 1
    world.worker.run_once()  # the health policy
    assert retypes.proposal(filed.id).waiting == 0
    world.drain()
    assert retypes.proposal(filed.id).state == "ready"


def test_it_is_not_counted_as_a_paper_in_the_inbox(world, retypes, filed):
    before = world.worker.progress()
    retypes.ask(filed.id, DocType.lab_report)
    assert world.worker.progress() == before and before.waiting == 0


def test_asking_again_replaces_the_earlier_reading(world, retypes, filed, models):
    retypes.ask(filed.id, DocType.lab_report)
    models.on_fill = lambda: (
        setattr(models, "on_fill", None),
        retypes.ask(filed.id, DocType.tax_invoice),
    )
    world.drain()  # the second choice was made while the first was being read
    ready = retypes.proposal(filed.id)
    assert (ready.state, ready.doc_type) == ("ready", DocType.tax_invoice)
    with pytest.raises(RetypeError, match="again"):
        retypes.move(filed.id, DocType.lab_report, "p2", {})


def test_a_reading_for_other_bytes_is_never_used(world, retypes, filed):
    retypes.ask(filed.id, DocType.lab_report)
    world.drain()
    world.store.conn.execute("update retypes set sha256 = ?", ("f" * 64,))
    with pytest.raises(RetypeError, match="again"):
        retypes.move(filed.id, DocType.lab_report, "p2", {})


def test_moving_before_it_was_read_is_refused(world, retypes, filed):
    with pytest.raises(RetypeError, match="again"):
        retypes.move(filed.id, DocType.lab_report, "p2", {})
    retypes.ask(filed.id, DocType.lab_report)
    with pytest.raises(RetypeError, match="again"):
        retypes.move(filed.id, DocType.lab_report, "p2", {})


@pytest.mark.parametrize("when", ["before reading", "after reading"])
def test_a_file_edited_in_drive_is_refused(world, retypes, filed, when):
    retypes.ask(filed.id, DocType.lab_report)
    if when == "after reading":
        world.drain()
    world.vault.write_atomic(filed.rel_path, b"%PDF-1.4 written over")
    world.drain()
    if when == "before reading":
        failed = retypes.proposal(filed.id)
        assert failed.state == "failed" and "Drive" in failed.problem
    else:
        with pytest.raises(RelocateError, match="Nothing was changed"):
            retypes.move(filed.id, DocType.lab_report, "p2", {})
    assert world.store.document(filed.id) == filed


def test_a_reading_that_fails_says_so_and_leaves_the_paper_filed(world, retypes, filed, models):
    models.on_fill = lambda: (_ for _ in ()).throw(RuntimeError("no"))
    retypes.ask(filed.id, DocType.lab_report)
    world.drain()
    failed = retypes.proposal(filed.id)
    assert failed.state == "failed" and failed.problem
    assert world.store.item(filed.item_id).state == "filed"
    assert world.store.document(filed.id) == filed


def test_a_reader_that_is_down_is_waited_for(world, retypes, filed, models, clock):
    models.down_first = 1
    retypes.ask(filed.id, DocType.lab_report)
    world.drain()
    held = retypes.proposal(filed.id)
    assert held.state == "reading" and "Ollama" in held.problem
    clock.advance(seconds=60)
    world.drain()
    ready = retypes.proposal(filed.id)
    assert ready.state == "ready" and ready.problem is None


def test_a_restart_reads_it_again(world, retypes, filed):
    retypes.ask(filed.id, DocType.lab_report)
    assert world.store.claim_next(world.clock()).kind == "retype"  # and the app stops here
    world.worker.start_up()
    world.drain()
    assert retypes.proposal(filed.id).state == "ready"


def test_dropping_the_change_leaves_the_paper_alone(world, retypes, filed):
    retypes.ask(filed.id, DocType.lab_report)
    retypes.drop(filed.id)
    world.drain()
    assert retypes.proposal(filed.id) is None and world.store.document(filed.id) == filed


def test_an_undo_ends_the_change_and_filing_again_keeps_the_answers(world, retypes, filed):
    retypes.ask(filed.id, DocType.lab_report)
    world.drain()
    retypes.move(filed.id, DocType.lab_report, "p1", {})
    retypes.ask(filed.id, DocType.tax_invoice)
    held = world.actions.undo_document(filed.id)
    world.drain()
    assert retypes.proposal(filed.id) is None
    world.actions.retry(held.id)
    world.drain()
    (again,) = world.store.documents_of_type(DocType.lab_report)
    assert again.owner == "p1" and again.rel_path.startswith("Ravi Kumar Rao/Medical/Reports/")


def test_a_locked_pdf_asks_for_its_password_and_does_not_keep_it(make_world, clock):
    models = PerType({DocType.life_policy: {"policy_number": "L-1", "end_date": "2030-01-01"}})
    w = make_world(models=models)
    locked = fileable(DocType.health_policy, "locked")
    drop(w.vault, "locked.pdf", locked.data)
    w.drain()
    (item,) = w.store.items(["asked"])
    w.actions.unlock(item.id, locked.doc.password)
    w.drain()
    (doc,) = w.store.documents_of_type(DocType.health_policy)
    retypes = Retypes(w.worker, w.filer, w.store, w.store.household())
    assert retypes.ask(doc.id, DocType.life_policy).state == "locked"
    with pytest.raises(RetypeError, match="did not open"):
        retypes.ask(doc.id, DocType.life_policy, password="not-this-one")
    assert retypes.proposal(doc.id).state == "locked"
    # The password is in memory only, so a stop before the reading asks for it again.
    retypes.ask(doc.id, DocType.life_policy, password=locked.doc.password)
    w.worker.retype_passwords.clear()
    w.drain()
    assert retypes.proposal(doc.id).state == "locked"
    retypes.ask(doc.id, DocType.life_policy, password=locked.doc.password)
    w.drain()
    assert retypes.proposal(doc.id).state == "ready" and w.worker.retype_passwords == {}
    dump = "\n".join(w.store.conn.iterdump())
    assert locked.doc.password not in dump and "not-this-one" not in dump
