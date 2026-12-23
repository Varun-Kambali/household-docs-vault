"""Remove a filed paper from its own page: its file goes to Drive's trash, and Arca forgets it."""

from datetime import timedelta

import pytest

from household_vault.access.who import ASKING, Who
from household_vault.vaultroot import VaultPathError
from tests.unit.api.conftest import _file
from tests.unit.api.test_own_papers import KAVITA, KAVITAS, RAVI, world

__all__ = ["world"]

YES = {"confirm": True}
LATER = "This paper is being worked on. Nothing was changed. Try again in a moment."


def path_of(world, doc):
    return world.state.vault.root / world.mac.get(f"/v1/documents/{doc}").json()["rel_path"]


def test_the_file_its_record_and_everything_arca_knew_about_it_go(world):
    doc = world.paper_of(KAVITA)
    file, item = path_of(world, doc), world.mac.get(f"/v1/documents/{doc}").json()["item_id"]
    world.mac.put(f"/v1/documents/{doc}/notes", json={"paper": "In the blue file", "login": ""})
    record = next(world.state.vault.root.rglob(f"{doc}*.json"))
    r = world.phone(KAVITA).post(f"/v1/documents/{doc}/remove", json=YES)
    assert r.status_code == 200, r.text
    assert not file.exists() and not record.exists()
    assert world.mac.get(f"/v1/documents/{doc}").status_code == 404
    store = world.state.store
    with store.lock:
        kept = store.conn.execute("select count(*) from kept_typing").fetchone()[0]
        words = store.conn.execute(
            "select count(*) from documents where id = ?", (doc,)
        ).fetchone()[0]
    assert (kept, words) == (0, 0)
    assert (store.item(item).state, store.item(item).document_id) == ("discarded", None)
    assert list(world.state.vault.root.glob("Inbox/*")) == []


def test_activity_says_what_was_removed_and_by_whom(world):
    doc = world.paper_of(KAVITA)
    about = world.mac.get(f"/v1/documents/{doc}").json()
    world.phone(KAVITA).post(f"/v1/documents/{doc}/remove", json=YES)
    entry = world.newest()
    assert (entry["step"], entry["outcome"]) == ("discarded", "removed")
    assert entry["detail"] == f"Removed {about['description']}. Its file is in Drive's trash."
    assert (entry["by_name"], entry["file"]) == ("Kavita Rao", about["rel_path"])
    assert entry["actions"] == []


def test_it_has_to_be_confirmed(world):
    doc = world.paper_of(KAVITA)
    for body in ({}, {"confirm": False}):
        r = world.mac.post(f"/v1/documents/{doc}/remove", json=body)
        assert r.status_code == 409
    assert path_of(world, doc).exists()


def test_someone_elses_paper_stays(world):
    doc = world.paper_of(KAVITA)
    r = world.phone(RAVI).post(f"/v1/documents/{doc}/remove", json=YES)
    assert (r.status_code, r.json()["detail"]) == (403, KAVITAS)
    assert path_of(world, doc).exists()


def test_a_second_tap_finds_it_gone_and_touches_nothing_else(world):
    doc = world.paper_of(KAVITA)
    assert world.mac.post(f"/v1/documents/{doc}/remove", json=YES).status_code == 200
    left = sorted(p for p in world.state.vault.root.rglob("*") if p.is_file())
    assert world.mac.post(f"/v1/documents/{doc}/remove", json=YES).status_code == 404
    assert sorted(p for p in world.state.vault.root.rglob("*") if p.is_file()) == left


def test_a_file_that_was_edited_in_drive_is_not_deleted(world):
    doc = world.paper_of(KAVITA)
    file = path_of(world, doc)
    file.write_bytes(b"%PDF-1.4 my own changes")
    r = world.mac.post(f"/v1/documents/{doc}/remove", json=YES)
    assert r.status_code == 409 and "was changed in Drive" in r.json()["detail"]
    assert file.read_bytes() == b"%PDF-1.4 my own changes"
    assert world.mac.get(f"/v1/documents/{doc}").status_code == 200


def test_a_file_already_gone_from_drive_is_cleared_from_arca(world):
    doc = world.paper_of(KAVITA)
    path_of(world, doc).unlink()
    assert world.mac.post(f"/v1/documents/{doc}/remove", json=YES).status_code == 200
    assert world.newest()["detail"].endswith("Its file was no longer in Drive.")
    assert world.mac.get(f"/v1/documents/{doc}").status_code == 404


def test_with_drive_away_nothing_is_forgotten(world):
    doc, root = world.paper_of(KAVITA), world.state.vault.root
    away = root.rename(root.with_name("away"))
    try:
        r = world.mac.post(f"/v1/documents/{doc}/remove", json=YES)
        assert r.status_code == 503
    finally:
        away.rename(root)
    assert world.mac.get(f"/v1/documents/{doc}").status_code == 200
    assert path_of(world, doc).exists()


def test_a_paper_being_worked_on_is_left_alone(world):
    doc = world.paper_of(KAVITA)
    item = world.mac.get(f"/v1/documents/{doc}").json()["item_id"]
    world.state.store.update_item(item, state="moving")
    r = world.mac.post(f"/v1/documents/{doc}/remove", json=YES)
    assert (r.status_code, r.json()["detail"]) == (409, LATER)


def test_a_delete_that_fails_leaves_the_paper_filed(world, monkeypatch):
    doc = world.paper_of(KAVITA)
    file = path_of(world, doc)

    def no(rel):
        raise VaultPathError("no")

    with monkeypatch.context() as m:
        m.setattr(world.state.vault, "unlink", no)
        assert world.mac.post(f"/v1/documents/{doc}/remove", json=YES).status_code == 409
    got = world.mac.get(f"/v1/documents/{doc}").json()
    assert file.exists() and world.state.store.item(got["item_id"]).state == "filed"
    assert world.mac.post(f"/v1/documents/{doc}/remove", json=YES).status_code == 200


@pytest.mark.parametrize("file_gone", [False, True])
def test_a_stop_halfway_is_finished_at_the_next_start_and_still_says_who(
    world, monkeypatch, file_gone
):
    doc = world.paper_of(KAVITA)
    file, filer = path_of(world, doc), world.state.filer

    def stopped(*_args):
        raise SystemExit

    with monkeypatch.context() as m:
        m.setattr(filer, "_finish_remove", stopped)
        asking = ASKING.set(Who("Android phone", KAVITA, "Kavita Rao"))
        try:
            with pytest.raises(SystemExit):
                filer.remove(doc)
        finally:
            ASKING.reset(asking)
    if file_gone:
        file.unlink()
    filer.recover()
    assert not file.exists() and world.state.store.document(doc) is None
    assert (world.newest()["by_name"], world.newest()["by_device"]) == (
        "Kavita Rao",
        "Android phone",
    )


def test_a_file_edited_in_drive_during_a_stop_is_kept_and_said(world, monkeypatch):
    doc = world.paper_of(KAVITA)
    file, filer = path_of(world, doc), world.state.filer

    def stopped(*_args):
        raise SystemExit

    with monkeypatch.context() as m:
        m.setattr(filer, "_finish_remove", stopped)
        with pytest.raises(SystemExit):
            filer.remove(doc)
    file.write_bytes(b"%PDF-1.4 my own changes")
    filer.recover()
    assert file.read_bytes() == b"%PDF-1.4 my own changes"
    kept = world.state.store.document(doc)
    assert kept is not None
    assert world.state.store.item(kept.item_id).state == "filed"
    assert world.newest()["outcome"] == "not_removed"
    assert "was changed in Drive" in world.newest()["detail"]


@pytest.mark.parametrize("unlinked", [False, True])
def test_drive_going_away_in_the_middle_is_said_and_finished_later(world, monkeypatch, unlinked):
    doc, vault = world.paper_of(KAVITA), world.state.vault
    file, real, away = path_of(world, doc), vault.unlink, []

    def unlink(rel):
        if unlinked:
            real(rel)
        away.append(rel)
        raise OSError(5, "io")

    def sha256(rel, _sha=vault.sha256):
        if away:
            raise OSError(5, "io")
        return _sha(rel)

    with monkeypatch.context() as m:
        m.setattr(vault, "unlink", unlink)
        m.setattr(vault, "sha256", sha256)
        r = world.mac.post(f"/v1/documents/{doc}/remove", json=YES)
    assert r.status_code == 409, r.text
    assert r.json()["detail"] == (
        "Drive stopped answering in the middle. Arca finishes removing this paper by itself."
    )
    assert world.state.filer.unfinished  # the worker goes on with it, with no restart
    world.state.filer.recover()
    assert not file.exists() and world.state.store.document(doc) is None


def test_a_removed_paper_is_not_found_by_its_words(world):
    doc = world.paper_of(KAVITA)
    store = world.state.store
    count = "select count(*) from search_text where document_id = ?"
    assert store.conn.execute(count, (doc,)).fetchone()[0] > 0
    world.mac.post(f"/v1/documents/{doc}/remove", json=YES)
    assert store.conn.execute(count, (doc,)).fetchone()[0] == 0


def test_the_same_paper_added_again_is_read_and_filed_as_new(world):
    doc = world.paper_of(KAVITA)
    world.mac.put(f"/v1/documents/{doc}/notes", json={"paper": "In the blue file", "login": ""})
    world.mac.post(f"/v1/documents/{doc}/remove", json=YES)
    _file(world.state, "aadhaar-1-photo")
    again = world.paper_of(KAVITA)
    assert again != doc
    assert world.mac.get(f"/v1/documents/{again}/notes").json() == {"paper": "", "login": ""}


def test_a_reminder_on_it_goes_with_it(world):
    doc = world.paper_of(KAVITA)
    due = (world.state.clock().date() + timedelta(days=20)).isoformat()
    assert world.mac.post("/v1/reminders", json={"document_id": doc, "due": due}).status_code == 200
    world.mac.post(f"/v1/documents/{doc}/remove", json=YES)
    left = world.mac.get("/v1/coming-up?days=60").json()["reminders"]
    assert [r for r in left if r["document_id"] == doc] == []
