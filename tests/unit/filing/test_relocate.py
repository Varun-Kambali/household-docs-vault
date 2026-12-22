"""Moving a paper that is already filed (another type, another person, a new folder name): it
stays one file and one row with the same id, and keeps what was typed on it."""

import dataclasses
import os
from datetime import date

import pytest
from vault_synth.household import HOUSEHOLD

from household_vault.activity import Step
from household_vault.doctypes import Area, DocType
from household_vault.filing import records
from household_vault.filing.filer import Filer, RelocateError
from household_vault.filing.records import read_record
from household_vault.search.index import KeywordIndex
from household_vault.vaultroot import INBOX
from tests.conftest import World, drop, fileable
from tests.unit.filing.crash import (
    Kill,
    Killed,
    fresh_filer,
    hidden_files,
    no_links,
    records_on_disk,
    sha,
    user_files,
)
from tests.unit.filing.samples import DECISION, READING, card_reading, reading_with_box
from tests.unit.filing.test_filer import CARD_DECISION, make_item

DATA = b"%PDF-1.4 a lab report filed as a policy"
LAB = dataclasses.replace(
    DECISION,
    owner="p2",
    linked=["p2"],
    area=Area.medical,
    folder="Kavita Rao/Medical/Reports",
    doc_date=date(2026, 5, 2),
    description="Lab report - City Lab",
)
LAB_READING = reading_with_box(
    text="City Lab haemoglobin", doc_type=DocType.lab_report, fields={"lab": "City Lab"}
)
LAB_PATH = "Kavita Rao/Medical/Reports/2026-05-02 Lab report - City Lab.pdf"


@pytest.fixture
def filer(vault, store, activity, clock) -> Filer:
    return Filer(vault, store, activity, HOUSEHOLD, clock)


@pytest.fixture
def filed(filer, vault, store):
    record = filer.file(make_item(vault, store, "scan.pdf", DATA), READING, DECISION)
    for job in iter(lambda: store.claim_next(filer.clock()), None):
        store.finish(job.id, "done")
    return store.document(record.id)


def jobs(store) -> set[str]:
    rows = store.conn.execute("select kind from jobs where state = 'queued'")
    return {r[0] for r in rows}


def snapshot(vault, store) -> tuple:
    dump = [tuple(r) for r in store.conn.execute("select * from documents order by id")]
    items = [tuple(r) for r in store.conn.execute("select * from items order by id")]
    return dump, items, user_files(vault), [vault.read_bytes(p) for p in records_on_disk(vault)]


def test_the_file_the_record_and_the_row_move_together(filer, vault, store, filed):
    moved = filer.relocate(filed, LAB, LAB_READING)
    assert (moved.id, moved.created_at) == (filed.id, filed.created_at)
    assert (moved.rel_path, moved.doc_type, moved.owner, moved.area) == (
        LAB_PATH,
        DocType.lab_report,
        "p2",
        "medical",
    )
    assert user_files(vault) == [LAB_PATH] and vault.sha256(LAB_PATH) == sha(DATA)
    record = read_record(vault, filed.id)
    assert record.rel_path == LAB_PATH and record.fields == {"lab": "City Lab"}
    assert records.record_rows(record)[0] == store.document(filed.id) == moved
    assert store.people_of(filed.id) == [("p2", "owner")]
    assert [ln.text for ln in store.lines_of(filed.id)] == ["City Lab haemoglobin"]
    item = store.item(filed.item_id)
    assert (item.state, item.target, item.pending) == ("filed", None, None)
    assert item.document_id == filed.id


def test_what_was_typed_on_it_stays(filer, store, filed):
    store.set_notes(filed.id, "Blue folder", "Portal login")
    store.add_custom_reminder(filed.id, date(2027, 3, 1), "Repeat the test")
    store.set_reminder_state(f"{filed.id}:policy_renewal::2027-04-01", "done", None)
    filer.relocate(filed, LAB, LAB_READING)
    assert store.notes_of(filed.id).paper == "Blue folder"
    assert [c.title for c in store.custom_reminders()] == ["Repeat the test"]
    assert list(store.reminder_states()) == [f"{filed.id}:policy_renewal::2027-04-01"]


def test_without_a_new_reading_the_fields_and_lines_stay(filer, store, filed):
    other = dataclasses.replace(DECISION, owner="p2", linked=["p2"], folder="Kavita Rao/Insurance")
    lines = store.lines_of(filed.id)
    moved = filer.relocate(filed, other, None)
    assert moved.rel_path == "Kavita Rao/Insurance/2026-04-01 Health policy - Star Health.pdf"
    assert moved.fields == filed.fields and store.lines_of(filed.id) == lines
    assert moved.doc_type is DocType.health_policy


def test_the_same_folder_and_name_leaves_the_file_where_it_is(filer, vault, store, filed):
    fixed = reading_with_box(fields={"insurer": "Star Health", "policy_number": "SH-1"})
    moved = filer.relocate(filed, DECISION, fixed)
    assert moved.rel_path == filed.rel_path and user_files(vault) == [filed.rel_path]
    assert moved.fields["policy_number"] == "SH-1"
    assert read_record(vault, filed.id).fields["policy_number"] == "SH-1"


def test_a_numbered_name_is_kept_in_the_same_folder(filer, vault, store, filed):
    second = filer.file(make_item(vault, store, "b.pdf", b"%PDF-1.4 b"), READING, DECISION)
    assert second.rel_path.endswith("Star Health (2).pdf")
    assert filer.relocate(store.document(second.id), DECISION, READING).rel_path == second.rel_path


def test_a_taken_name_gets_a_free_one(filer, vault, store, filed):
    there = filer.file(make_item(vault, store, "lab.pdf", b"%PDF-1.4 lab"), LAB_READING, LAB)
    moved = filer.relocate(filed, LAB, LAB_READING)
    assert moved.rel_path == "Kavita Rao/Medical/Reports/2026-05-02 Lab report - City Lab (2).pdf"
    assert vault.sha256(there.rel_path) == sha(b"%PDF-1.4 lab")


@pytest.mark.parametrize("change", ["edited", "removed"])
def test_a_file_changed_in_drive_is_refused(filer, vault, store, filed, change):
    if change == "edited":
        vault.write_atomic(filed.rel_path, b"%PDF-1.4 written over")
    else:
        vault.unlink(filed.rel_path)
    before = snapshot(vault, store)
    with pytest.raises(RelocateError, match="Nothing was changed"):
        filer.relocate(filed, LAB, LAB_READING)
    assert snapshot(vault, store) == before


def test_what_cannot_be_moved_is_refused(filer, vault, store, filed):
    before = snapshot(vault, store)
    with pytest.raises(RelocateError, match="not filed any more"):
        filer.relocate(dataclasses.replace(filed, id="nope"), LAB, LAB_READING)
    with pytest.raises(ValueError):  # a decision that still asks something
        filer.relocate(filed, dataclasses.replace(LAB, outcome="ask"), LAB_READING)
    with pytest.raises(RelocateError, match="not in the household any more"):
        filer.relocate(filed, dataclasses.replace(LAB, owner="p9"), LAB_READING)
    with pytest.raises(RelocateError, match="card"):  # a paper never becomes a card
        filer.relocate(filed, CARD_DECISION, card_reading())
    assert snapshot(vault, store) == before


def test_a_card_moves_to_a_new_folder_but_never_changes_type(filer, vault, store):
    item = make_item(vault, store, "card.jpg", b"raw card photo", kind="jpeg")
    record = filer.file_new(item, b"masked", "jpg", card_reading(), CARD_DECISION, "ref-1")
    with pytest.raises(RelocateError, match="card"):
        filer.relocate(store.document(record.id), LAB, LAB_READING)
    other = dataclasses.replace(CARD_DECISION, owner="p2", linked=["p2"], folder="Kavita Rao/Cards")
    moved = filer.relocate(store.document(record.id), other, None)
    assert moved.rel_path.startswith("Kavita Rao/Cards/") and moved.secret_ref == "ref-1"
    assert vault.read_bytes(moved.rel_path) == b"masked"


def test_search_finds_the_new_words_only_and_the_indexes_are_queued(filer, store, filed):
    index = KeywordIndex(store)
    assert index.search("Star", limit=5)
    filer.relocate(filed, LAB, LAB_READING)
    assert not index.search("Star", limit=5)
    assert {h.document_id for h in index.search("haemoglobin", limit=5)} == {filed.id}
    assert jobs(store) == {"embed", "summary"}


def test_old_vectors_go_with_the_old_lines(filer, store, filed):
    store.conn.execute(
        "insert into vectors (document_id, page, first, last, model, dims, vec)"
        " values (?, 0, 0, 0, 'm', 1, x'00000000')",
        (filed.id,),
    )
    epoch = store.vectors_epoch
    filer.relocate(filed, LAB, LAB_READING)
    assert store.conn.execute("select count(*) from vectors").fetchone()[0] == 0
    assert store.vectors_epoch > epoch


def test_the_answers_given_are_kept_for_a_later_undo(filer, store, filed):
    filer.relocate(filed, LAB, LAB_READING, answers={"doc_type": "lab_report", "owner": "p2"})
    filer.undo(filed.id)
    assert store.item(filed.item_id).overrides == {"doc_type": "lab_report", "owner": "p2"}


def test_the_move_is_said_only_when_asked_to(filer, store, filed):
    before = len(filer.activity.entries())
    moved = filer.relocate(filed, LAB, LAB_READING, said="Moved to Kavita Rao/Medical/Reports")
    latest = filer.activity.entries()[0]
    assert (latest.step, latest.detail, latest.file) == (
        Step.filed,
        "Moved to Kavita Rao/Medical/Reports",
        LAB_PATH,
    )
    filer.relocate(moved, DECISION, READING)
    assert len(filer.activity.entries()) == before + 1


MODES = pytest.mark.parametrize("drive", [False, True], ids=["apfs", "drive"])
POINTS = {
    "before_move": lambda k, vault, filer: k.before(vault, "move"),
    "between_link_and_unlink": lambda k, vault, filer: k.after(vault, "_place"),
    "after_move": lambda k, vault, filer: k.after(vault, "move"),
    "after_record": lambda k, vault, filer: k.after(records, "write_record"),
    "before_the_row": lambda k, vault, filer: k.before(filer.store, "replace_document"),
    "before_the_jobs": lambda k, vault, filer: k.before(filer.store, "enqueue_summary"),
}


@MODES
@pytest.mark.parametrize("point", list(POINTS))
def test_a_stop_anywhere_ends_in_one_file_and_one_row(filer, vault, store, filed, point, drive):
    store.set_notes(filed.id, "Blue folder", "")
    with pytest.MonkeyPatch.context() as mp:
        if drive:
            no_links(mp)
        POINTS[point](Kill(mp), vault, filer)
        with pytest.raises(Killed):
            filer.relocate(filed, LAB, LAB_READING, answers={"owner": "p2"}, said="Moved")
    # The Inbox name the paper once came in under is free: a new file there is a new paper.
    assert store.item_at(f"{INBOX}/scan.pdf") is None
    again = fresh_filer(vault, store, HOUSEHOLD)
    assert again.recover() == [filed.item_id] and again.recover() == []
    doc = store.document(filed.id)
    assert doc.rel_path == LAB_PATH and user_files(vault) == [LAB_PATH]
    assert records.record_rows(read_record(vault, filed.id))[0] == doc
    assert len(records_on_disk(vault)) == 1 and not hidden_files(vault)
    assert store.item(filed.item_id).state == "filed"
    assert store.item(filed.item_id).overrides == {"owner": "p2"}
    assert store.notes_of(filed.id).paper == "Blue folder"


@pytest.mark.parametrize("point", ["after_record", "before_the_row", "before_the_jobs"])
def test_a_stop_while_only_the_fields_change_keeps_the_file(filer, vault, store, filed, point):
    fixed = reading_with_box(fields={"insurer": "Star Health", "policy_number": "SH-1"})
    with pytest.MonkeyPatch.context() as mp:
        POINTS[point](Kill(mp), vault, filer)
        with pytest.raises(Killed):
            filer.relocate(filed, DECISION, fixed)
    fresh_filer(vault, store, HOUSEHOLD).recover()
    assert user_files(vault) == [filed.rel_path] and vault.sha256(filed.rel_path) == sha(DATA)
    assert store.document(filed.id).fields["policy_number"] == "SH-1"


def test_a_name_taken_during_the_stop_gets_a_free_one(filer, vault, store, filed):
    with pytest.MonkeyPatch.context() as mp:
        Kill(mp).before(vault, "move")
        with pytest.raises(Killed):
            filer.relocate(filed, LAB, LAB_READING)
    vault.write_atomic(LAB_PATH, b"put there by hand")
    fresh_filer(vault, store, HOUSEHOLD).recover()
    doc = store.document(filed.id)
    assert doc.rel_path == LAB_PATH.replace(".pdf", " (2).pdf")
    assert read_record(vault, filed.id).rel_path == doc.rel_path
    assert vault.read_bytes(LAB_PATH) == b"put there by hand"


def test_a_file_replaced_during_the_stop_leaves_the_paper_as_it_was(filer, vault, store, filed):
    with pytest.MonkeyPatch.context() as mp:
        Kill(mp).before(vault, "move")
        with pytest.raises(Killed):
            filer.relocate(filed, LAB, LAB_READING)
    vault.write_atomic(filed.rel_path, b"written over during the stop")
    fresh_filer(vault, store, HOUSEHOLD).recover()
    assert store.document(filed.id) == filed
    assert store.item(filed.item_id).state == "filed"
    assert vault.read_bytes(filed.rel_path) == b"written over during the stop"


def test_a_move_that_fails_leaves_everything_as_it_was(filer, vault, store, filed, monkeypatch):
    before = snapshot(vault, store)
    monkeypatch.setattr(vault, "move", lambda *_: (_ for _ in ()).throw(OSError("disk")))
    with pytest.raises(OSError, match="disk"):
        filer.relocate(filed, LAB, LAB_READING)
    after = snapshot(vault, store)
    assert after[0] == before[0] and after[2:] == before[2:]
    item = store.item(filed.item_id)
    assert (item.state, item.target, item.pending) == ("filed", None, None)


@pytest.mark.parametrize("change", ["owner", "doc_type", "rel_path"])
def test_a_move_decided_for_what_it_was_before_is_refused(filer, vault, store, filed, change):
    """Two phones: the second one's choice was made while the first one's move was under way."""
    was = {"owner": "p3", "doc_type": DocType.tax_invoice, "rel_path": "Home/old.pdf"}
    seen = dataclasses.replace(filed, **{change: was[change]})
    before = snapshot(vault, store)
    with pytest.raises(RelocateError, match="just now"):
        filer.relocate(seen, LAB, LAB_READING)
    assert snapshot(vault, store) == before


def stopped(filer, vault, filed, point="after_move"):
    with pytest.MonkeyPatch.context() as mp:
        POINTS[point](Kill(mp), vault, filer)
        with pytest.raises(Killed):
            filer.relocate(filed, LAB, LAB_READING, said="Changed")


@pytest.mark.parametrize("point", ["before_move", "after_move", "after_record"])
def test_a_start_without_the_vault_folder_keeps_the_move_to_finish(
    filer, vault, store, filed, point
):
    stopped(filer, vault, filed, point)
    away = vault.root.with_name("away")
    os.rename(vault.root, away)
    again = fresh_filer(vault, store, HOUSEHOLD)
    assert again.recover() == [] and again.unfinished
    assert store.item(filed.item_id).state == "moving"
    os.rename(away, vault.root)
    assert again.recover() == [filed.item_id] and not again.unfinished
    assert store.document(filed.id).rel_path == LAB_PATH and user_files(vault) == [LAB_PATH]


def test_a_filing_is_not_given_up_while_the_vault_folder_is_away(filer, vault, store):
    """Given up, the paper would be read again and filed a second time."""
    item = make_item(vault, store, "scan.pdf", DATA)
    with pytest.MonkeyPatch.context() as mp:
        Kill(mp).after(vault, "copy_verified")
        with pytest.raises(Killed):
            filer.file(item, READING, DECISION)
    away = vault.root.with_name("away")
    os.rename(vault.root, away)
    again = fresh_filer(vault, store, HOUSEHOLD)
    assert again.recover() == [] and store.item(item.id).state == "filing"
    os.rename(away, vault.root)
    assert again.recover() == [item.id] and store.item(item.id).state == "filed"
    assert len(user_files(vault)) == 1


def test_a_moved_file_edited_during_the_stop_is_still_found(filer, vault, store, filed):
    stopped(filer, vault, filed)
    vault.write_atomic(LAB_PATH, b"edited in Drive during the stop")
    fresh_filer(vault, store, HOUSEHOLD).recover()
    doc = store.document(filed.id)
    assert (doc.rel_path, doc.doc_type) == (LAB_PATH, DocType.lab_report)
    assert read_record(vault, filed.id).rel_path == LAB_PATH
    assert store.item(filed.item_id).state == "filed"


def test_a_moved_file_removed_during_the_stop_is_said(filer, vault, store, filed):
    stopped(filer, vault, filed)
    vault.unlink(LAB_PATH)
    fresh_filer(vault, store, HOUSEHOLD).recover()
    assert store.document(filed.id) == filed and store.item(filed.item_id).state == "filed"
    latest = filer.activity.entries()[0]
    assert (latest.step, latest.file) == (Step.gone, filed.rel_path)
    assert latest.detail == (
        "This paper was being moved when the app stopped, and its file is not there any more."
        " Look for it in Drive's trash."
    )


def test_a_new_folder_removed_during_the_stop_is_made_again(filer, vault, store, filed):
    stopped(filer, vault, filed, "before_move")
    os.rmdir(vault.path(LAB_PATH.rpartition("/")[0]))
    assert fresh_filer(vault, store, HOUSEHOLD).recover() == [filed.item_id]
    assert store.document(filed.id).rel_path == LAB_PATH and user_files(vault) == [LAB_PATH]


def once(real, error):
    """Fails the first time only, as a full disk or a slip of Drive does."""
    calls = []

    def step(*a, **k):
        calls.append(1)
        if len(calls) == 1:
            raise error
        return real(*a, **k)

    return step


FAILS = pytest.mark.parametrize(
    ("where", "name"), [("records", "write_record"), ("store", "replace_document")]
)


@FAILS
@pytest.mark.parametrize("same_place", [False, True], ids=["moved", "fields only"])
def test_an_error_after_the_file_moved_puts_everything_back(
    filer, vault, store, filed, monkeypatch, where, name, same_place
):
    obj = records if where == "records" else store
    store.set_notes(filed.id, "Blue folder", "")
    before = snapshot(vault, store)
    monkeypatch.setattr(obj, name, once(getattr(obj, name), OSError(28, "No space left")))
    fixed = reading_with_box(fields={"insurer": "Star Health", "policy_number": "SH-1"})
    to = (DECISION, fixed) if same_place else (LAB, LAB_READING)
    with pytest.raises(OSError, match="No space"):
        filer.relocate(filed, *to)
    after = snapshot(vault, store)
    assert after[0] == before[0] and after[2:] == before[2:]
    item = store.item(filed.item_id)
    assert (item.state, item.target, item.pending) == ("filed", None, None)
    assert not filer.unfinished
    assert filer.relocate(filed, *to).fields == to[1].fields  # and it can be tried again


@FAILS
def test_what_cannot_be_put_back_is_finished_soon(
    filer, vault, store, filed, monkeypatch, where, name
):
    obj = records if where == "records" else store
    real = vault.move
    monkeypatch.setattr(obj, name, once(getattr(obj, name), OSError(28, "No space left")))
    monkeypatch.setattr(
        vault,
        "move",
        lambda src, dst: (
            (_ for _ in ()).throw(OSError("away")) if src == LAB_PATH else real(src, dst)
        ),
    )
    with pytest.raises(RelocateError, match="finished by itself"):
        filer.relocate(filed, LAB, LAB_READING)
    assert filer.unfinished and store.item(filed.item_id).state == "moving"
    assert filer.recover() == [filed.item_id] and not filer.unfinished
    assert store.document(filed.id).rel_path == LAB_PATH


def test_a_recovery_that_fails_is_tried_again_and_said_once(
    filer, vault, store, filed, monkeypatch
):
    stopped(filer, vault, filed, "before_move")
    again = fresh_filer(vault, store, HOUSEHOLD)
    before = len(again.activity.entries())
    with pytest.MonkeyPatch.context() as mp:
        mp.setattr(vault, "move", lambda *_: (_ for _ in ()).throw(OSError("busy")))
        assert again.recover() == [] and again.unfinished
        assert again.recover() == [] and again.unfinished
    assert len(again.activity.entries()) == before + 1
    assert again.recover() == [filed.item_id] and not again.unfinished


def test_the_moved_file_is_not_taken_for_a_new_one(world: World):
    drop(world.vault, "rx.pdf", fileable(DocType.prescription).data)
    world.drain()
    (doc,) = world.store.documents_of_type(DocType.prescription)
    items = world.store.conn.execute("select count(*) from items").fetchone()[0]
    world.filer.relocate(doc, LAB, LAB_READING)
    world.drain()
    assert world.store.conn.execute("select count(*) from items").fetchone()[0] == items
    drop(world.vault, "rx.pdf", b"%PDF-1.4 another paper with the old name")
    world.drain()
    assert world.store.conn.execute("select count(*) from items").fetchone()[0] == items + 1
