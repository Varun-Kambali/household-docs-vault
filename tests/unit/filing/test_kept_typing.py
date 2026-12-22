"""What a person typed on a paper (its notes, their own reminders, Done and Snooze) outlives an
Undo: it is kept by the paper's content and put back when that content is filed again."""

from datetime import date
from uuid import uuid4

import pytest

from household_vault.db import DocumentRow
from household_vault.doctypes import DocType
from household_vault.reminders.compute import custom_key
from tests.conftest import World, drop, fileable
from tests.fakes import TruthModels

DUE = date(2027, 3, 1)


def _filed(w: World, doc_type: DocType = DocType.health_policy, name: str = "p.pdf") -> DocumentRow:
    drop(w.vault, name, fileable(doc_type).data)
    w.drain()
    (doc,) = w.store.documents_of_type(doc_type)
    return doc


def _type_on(w: World, doc: DocumentRow) -> None:
    w.store.set_notes(doc.id, "Blue folder, top shelf", "The insurer's site, Kavita's login")
    called = w.store.add_custom_reminder(doc.id, DUE, "Call the agent")
    paid = w.store.add_custom_reminder(doc.id, date(2027, 4, 1), "Pay")
    w.store.set_reminder_state(custom_key(doc.id, date(2027, 4, 1), paid), "done", None)
    w.store.set_reminder_state(custom_key(doc.id, DUE, called), "snoozed", date(2027, 3, 5))
    w.store.set_reminder_state(f"{doc.id}:policy_renewal::2027-05-01", "done", None)


def _typed_on(w: World, doc_id: str) -> dict:
    """Everything typed on a paper, with its own ids left out so two filings can be compared."""
    notes = w.store.notes_of(doc_id)
    own = [c for c in w.store.custom_reminders() if c.document_id == doc_id]
    title = {custom_key(doc_id, c.due, c.id): c.title for c in own}
    return {
        "paper": notes.paper,
        "login": notes.login,
        "own": sorted((c.due, c.title) for c in own),
        "marks": sorted(
            (title.get(key, key.removeprefix(doc_id)), s.state, s.until)
            for key, s in w.store.reminder_states().items()
            if key.startswith(f"{doc_id}:")
        ),
    }


def _kept(w: World) -> int:
    return w.store.conn.execute("select count(*) from kept_typing").fetchone()[0]


def test_filing_the_paper_again_brings_back_what_was_typed(world):
    doc = _filed(world)
    _type_on(world, doc)
    before = _typed_on(world, doc.id)
    held = world.actions.undo_document(doc.id)
    assert _typed_on(world, doc.id)["own"] == [] and world.store.reminder_states() == {}
    world.actions.retry(held.id)
    world.drain()
    (again,) = world.store.documents_of_type(DocType.health_policy)
    assert again.id != doc.id and _typed_on(world, again.id) == before
    assert _kept(world) == 0


def test_answering_differently_after_the_undo_keeps_it_too(world):
    doc = _filed(world, DocType.prescription)
    _type_on(world, doc)
    held = world.actions.undo_document(doc.id)
    world.actions.answer(held.id, "person", "p3")
    world.drain()
    (again,) = world.store.documents_of_type(DocType.prescription)
    assert again.owner == "p3"
    assert world.store.notes_of(again.id).paper == "Blue folder, top shelf"


def test_the_same_file_sent_again_brings_it_back(world):
    doc = _filed(world)
    _type_on(world, doc)
    held = world.actions.undo_document(doc.id)
    world.vault.unlink(held.rel_path)  # taken out of Inbox by hand
    world.store.update_item(held.id, state="gone")
    again = _filed(world, name="sent-again.pdf")
    assert world.store.notes_of(again.id).paper == "Blue folder, top shelf"


def test_discarding_after_the_undo_drops_it(world):
    doc = _filed(world)
    _type_on(world, doc)
    held = world.actions.undo_document(doc.id)
    assert _kept(world) > 0
    world.actions.answer(held.id, "discard", "discard")
    assert _kept(world) == 0


def test_discarding_a_second_copy_keeps_it_for_the_first(make_world):
    w = make_world(models=TruthModels())
    doc = _filed(w, DocType.prescription)
    _type_on(w, doc)
    held = w.actions.undo_document(doc.id)
    w.worker.engines.models.patch = {"patient": "Anita Sharma"}
    drop(w.vault, "again.pdf", fileable(DocType.prescription).data)
    w.drain()
    (second,) = w.store.items(["asked"])
    w.actions.answer(second.id, "discard", "discard")
    w.worker.engines.models.patch = {}
    w.actions.retry(held.id)
    w.drain()
    (again,) = w.store.documents_of_type(DocType.prescription)
    assert w.store.notes_of(again.id).paper == "Blue folder, top shelf"


def test_two_filed_copies_of_one_file_keep_their_own(world):
    data = fileable(DocType.tax_invoice).data
    drop(world.vault, "a.pdf", data)
    drop(world.vault, "b.pdf", data)
    world.drain()
    (copy,) = world.store.items(["asked"])
    world.actions.answer(copy.id, "copy", "keep_both")
    world.drain()
    one, two = world.store.documents_of_type(DocType.tax_invoice)
    world.store.set_notes(one.id, "Drawer", "")
    world.store.set_notes(two.id, "Office", "")
    held = [world.actions.undo_document(d.id) for d in (one, two)]
    for item in held:
        world.actions.answer(item.id, "copy", "keep_both")
        world.drain()
    papers = {world.store.notes_of(d.id).paper for d in world.store.documents_of_type(one.doc_type)}
    assert papers == {"Drawer", "Office"}


def test_each_of_two_undone_copies_gets_its_own_notes_back(world):
    data = fileable(DocType.tax_invoice).data
    drop(world.vault, "a.pdf", data)
    drop(world.vault, "b.pdf", data)
    world.drain()
    (copy,) = world.store.items(["asked"])
    world.actions.answer(copy.id, "copy", "keep_both")
    world.drain()
    one, two = world.store.documents_of_type(DocType.tax_invoice)
    world.store.set_notes(one.id, "Drawer", "")
    world.store.set_notes(two.id, "Office", "")
    first, _ = (world.actions.undo_document(d.id) for d in (one, two))
    world.actions.answer(first.id, "copy", "keep_both")
    world.drain()
    (back,) = world.store.documents_of_type(DocType.tax_invoice)
    assert back.item_id == one.item_id
    assert world.store.notes_of(back.id).paper == "Drawer"


@pytest.mark.parametrize("state", ["reading", "filing", "moving", "queued", "held"])
def test_discarding_a_copy_keeps_what_the_first_still_needs(world, state):
    doc = _filed(world)
    _type_on(world, doc)
    held = world.actions.undo_document(doc.id)
    second = world.store.add_item(held.sha256, "copy.pdf", None, world.clock())
    world.store.update_item(second.id, state="asked")
    world.store.update_item(held.id, state=state)  # the worker may have it just now
    world.actions.answer(second.id, "discard", "discard")
    assert _kept(world) == 1


def test_discarding_photos_sent_twice_keeps_what_the_undone_paper_needs(world):
    """Photos are filed as a PDF, so after an Undo the paper is known by the PDF's content and
    the photos sent again by their own."""
    doc = _filed(world)
    photos = "a" * 64
    world.store.update_item(doc.item_id, sha256=photos, origin="upload", rel_path=None)
    _type_on(world, doc)
    world.actions.undo_document(doc.id)
    second = world.store.add_item(photos, "photos.pdf", None, world.clock(), "upload")
    world.store.update_item(second.id, state="asked")
    world.actions.answer(second.id, "discard", "discard")
    assert _kept(world) == 2  # under both contents


def test_a_paper_with_nothing_typed_keeps_nothing(world):
    world.actions.undo_document(_filed(world).id)
    assert _kept(world) == 0


def test_a_note_typed_after_filing_again_is_never_replaced(world):
    doc = _filed(world)
    _type_on(world, doc)
    held = world.actions.undo_document(doc.id)
    world.actions.retry(held.id)
    world.drain()
    (again,) = world.store.documents_of_type(DocType.health_policy)
    world.store.set_notes(again.id, "Moved to the bank locker", "")
    world.filer.recover()
    world.drain()
    assert world.store.notes_of(again.id).paper == "Moved to the bank locker"


def test_a_stop_in_the_middle_of_the_undo_loses_nothing(world, monkeypatch):
    doc = _filed(world)
    _type_on(world, doc)
    before = _typed_on(world, doc.id)
    move = world.vault.move

    def moved_then_stopped(src, dst):
        move(src, dst)
        raise KeyboardInterrupt

    monkeypatch.setattr(world.vault, "move", moved_then_stopped)
    with pytest.raises(KeyboardInterrupt):
        world.actions.undo_document(doc.id)
    monkeypatch.undo()
    assert _typed_on(world, doc.id) == before  # still filed as far as the database knows
    world.filer.recover()
    (held,) = world.store.items(["held"])
    world.actions.retry(held.id)
    world.drain()
    (again,) = world.store.documents_of_type(DocType.health_policy)
    assert _typed_on(world, again.id) == before


def test_photos_sent_again_after_an_undo_bring_it_back(world, tmp_path):
    """Photos from a phone are filed as one PDF, so the content before the Undo (the photos) and
    after it (the PDF) differ: either one filed again counts as the same paper."""
    from household_vault import typed

    item = world.store.add_item("a" * 64, "photos.pdf", None, world.clock())
    doc = _filed(world)
    world.store.set_notes(doc.id, "Blue folder", "")
    typed.keep(world.store, doc.id, {"a" * 64, doc.sha256})
    assert _kept(world) == 2
    new = uuid4().hex
    world.store.add_document(
        DocumentRow(**{**doc.__dict__, "id": new, "item_id": item.id}), [("p1", "owner")], []
    )
    assert typed.restore(world.store, new, {"a" * 64})
    assert world.store.notes_of(new).paper == "Blue folder" and _kept(world) == 0
