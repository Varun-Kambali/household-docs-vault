"""Adding, renaming and removing people: the household file, the database and the folders in the
vault agree after every change and after a stop between any two of them."""

import json
import os

import pytest

from household_vault.db import Store
from household_vault.doctypes import DocType
from household_vault.filing.cardness import mark_card
from household_vault.household_book import HouseholdBook, PeopleError
from household_vault.people import Household, PersonEntry, load_household
from household_vault.summary.checklist import load_checklist, save_checklist
from tests.conftest import World, drop, fileable
from tests.unit.filing.crash import Kill, Killed, user_files

PAPERS = (DocType.prescription, DocType.health_policy, DocType.lab_report)


@pytest.fixture
def path(tmp_path):
    return tmp_path / "app" / "household.json"


@pytest.fixture
def book(world, path) -> HouseholdBook:
    path.parent.mkdir()
    path.write_text(world.filer.household.model_dump_json(), encoding="utf-8")
    return HouseholdBook(world.filer, world.store, world.filer.household, path, world.clock)


def restarted(world: World, path) -> HouseholdBook:
    """As the app does at a start: the file is read, then the worker finishes what was left."""
    household = world.filer.household
    household.people = world.store.household().people
    book = HouseholdBook(world.filer, world.store, household, path, world.clock)
    book.read_file()
    world.worker.start_up()
    return book


@pytest.fixture
def papers(world) -> dict[str, list[str]]:
    """Papers of several people, by the owner's id."""
    for n, doc_type in enumerate(PAPERS):
        drop(world.vault, f"{n}.pdf", fileable(doc_type).data)
    world.drain()
    return owners(world.store)


def owners(store: Store) -> dict[str, list[str]]:
    out: dict[str, list[str]] = {}
    for row in store.conn.execute("select id, owner from documents order by id"):
        out.setdefault(row["owner"], []).append(row["id"])
    return out


def agree(world: World, path) -> bool:
    names = [p.name for p in world.filer.household.people]
    return (
        names
        == [p.name for p in world.store.household().people]
        == [p.name for p in load_household(path).people]
    )


def test_a_new_person_gets_an_id_that_was_never_used(world, book, path):
    added = book.add("  Meera   Rao ", ["Meera R", "meera r", ""])
    assert (added.name, added.aliases) == ("Meera Rao", ["Meera R"])
    assert agree(world, path)
    book.remove(added.id)
    again = book.add("Meera Rao", [])
    assert int(again.id[1:]) == int(added.id[1:]) + 1
    assert agree(world, path)


def test_the_first_person_of_an_empty_household(make_world, tmp_path, store):
    store.set_household(Household())
    store.conn.execute("delete from people where id <> 'home'")  # as on a new Mac
    w = make_world()
    path = tmp_path / "new" / "household.json"  # no folder and no file yet
    book = HouseholdBook(w.filer, w.store, w.filer.household, path, w.clock)
    assert book.add("Asha", []).id == "p1"
    assert [p.name for p in load_household(path).people] == ["Asha"]
    assert oct(path.stat().st_mode & 0o777) == "0o600"


@pytest.mark.parametrize(
    ("name", "words"),
    [
        ("   ", "Type a name."),
        ("...", "letters"),
        ("Dr.", "letters"),
        ("x" * 61, "60"),
        ("home", "whole household"),
        ("INBOX", "folder Arca uses"),
        ("Needs a look", "folder Arca uses"),
        ("_system", "folder Arca uses"),
        ("Secrets.kdbx", "folder Arca uses"),
    ],
)
def test_a_name_that_cannot_be_used_says_why(world, book, path, name, words):
    before = path.read_text()
    with pytest.raises(PeopleError, match=words):
        book.add(name, [])
    with pytest.raises(PeopleError, match=words):
        book.change("p2", name, [])
    assert path.read_text() == before and agree(world, path)


def test_two_people_never_share_a_name_or_a_folder(world, book):
    first = world.filer.household.by_id("p1")
    with pytest.raises(PeopleError, match=first.name):
        book.add(first.name.upper(), [])
    with pytest.raises(PeopleError, match=first.name):
        book.add("Someone Else", [first.name])
    with pytest.raises(PeopleError, match=first.name):
        book.change("p2", f"Mr. {first.name}", [])
    book.add("A/B", [])
    with pytest.raises(PeopleError, match="A/B"):  # both would be the folder "A B"
        book.add("A:B", [])


def test_names_that_differ_in_a_vowel_sign_are_two_people(world, book, path):
    one, two = book.add("ರಾಮ", []), book.add("ರಮಾ", [])
    three, four = book.add("राम", []), book.add("रमा", [])
    assert len({one.id, two.id, three.id, four.id}) == 4 and agree(world, path)


def test_a_rename_moves_every_paper_to_the_new_folder(world, book, papers, path):
    assert papers["p2"]
    old = world.filer.household.by_id("p2").name
    others = {p for p in user_files(world.vault) if not p.startswith(f"{old}/")}
    changed = book.change("p2", "Kavya Rao", [old])
    assert (changed.id, changed.aliases) == ("p2", [old])
    assert world.vault.exists(world.store.document(papers["p2"][0]).rel_path)
    assert book.people()[1].moving == len(papers["p2"])
    world.drain()
    assert book.people()[1].moving == 0 and agree(world, path)
    for doc_id in papers["p2"]:
        doc = world.store.document(doc_id)
        assert doc.rel_path.startswith("Kavya Rao/") and world.vault.exists(doc.rel_path)
    assert not world.vault.exists(old)  # with its What we have page, and empty
    assert world.vault.exists("Kavya Rao/Kavya Rao - What we have.pdf")
    assert others <= set(user_files(world.vault))


def test_only_an_empty_old_folder_goes(world, book, papers):
    old = world.filer.household.by_id("p2").name
    world.vault.mkdirs(f"{old}/Holiday")
    world.vault.write_atomic(f"{old}/Holiday/mine.txt", b"put here by hand")
    world.vault.write_atomic(f"{old}/.DS_Store", b"Finder's own")
    book.change("p2", "Kavya Rao", [])
    world.drain()
    assert [p for p in user_files(world.vault) if p.startswith(f"{old}/")] == [
        f"{old}/.DS_Store",
        f"{old}/Holiday/mine.txt",
    ]


def test_finders_own_file_does_not_keep_an_empty_folder(world, book, papers):
    old = world.filer.household.by_id("p2").name
    world.vault.write_atomic(f"{old}/.DS_Store", b"Finder's own")
    book.change("p2", "Kavya Rao", [])
    world.drain()
    assert not world.vault.exists(old)


def test_a_change_of_the_other_names_moves_nothing(world, book, papers, path):
    before = user_files(world.vault)
    book.change("p2", world.filer.household.by_id("p2").name, ["K. Rao", "Kavi"])
    assert book.people()[1].moving == 0
    world.drain()
    assert user_files(world.vault) == before and agree(world, path)


def test_a_change_of_capitals_only_keeps_the_papers_where_they_are(world, book, papers):
    old = world.filer.household.by_id("p2").name
    kept = {d: world.store.document(d).rel_path for d in papers["p2"]}
    book.change("p2", old.upper(), [])
    world.drain()
    assert {d: world.store.document(d).rel_path for d in papers["p2"]} == kept
    assert all("(2)" not in p for p in user_files(world.vault))


def test_two_renames_in_a_row_end_in_the_last_name(world, book, papers):
    old = world.filer.household.by_id("p2").name
    book.change("p2", "Kavya Rao", [])
    world.worker.run_once()
    book.change("p2", "Kaveri Rao", [])
    world.drain()
    tops = {world.store.document(d).rel_path.split("/")[0] for d in papers["p2"]}
    assert tops == {"Kaveri Rao"}
    assert not world.vault.exists(old) and not world.vault.exists("Kavya Rao")


def test_a_rename_and_back_again(world, book, papers):
    old = world.filer.household.by_id("p2").name
    before = user_files(world.vault)
    book.change("p2", "Kavya Rao", [])
    world.worker.run_once()
    book.change("p2", old, [])
    world.drain()
    assert user_files(world.vault) == before and not world.vault.exists("Kavya Rao")


@pytest.mark.parametrize("point", ["file", "moves"])
def test_a_stop_during_a_rename_is_finished_at_the_next_start(world, book, papers, path, point):
    with pytest.MonkeyPatch.context() as mp:
        kill = Kill(mp)
        if point == "file":  # the file is written, the database is not
            kill.before(world.store, "set_household")
        else:  # in the middle of the database's half
            kill.after(world.store, "queue_move")
        with pytest.raises(Killed):
            book.change("p2", "Kavya Rao", [])
    book = restarted(world, path)
    world.drain()
    assert agree(world, path) and world.filer.household.by_id("p2").name == "Kavya Rao"
    assert all(world.store.document(d).rel_path.startswith("Kavya Rao/") for d in papers["p2"])


def everyones_papers_to(world: World, book: HouseholdBook, person: str) -> list[str]:
    for doc_type in (DocType.life_policy, DocType.vehicle_policy, DocType.tax_invoice, *PAPERS):
        drop(world.vault, f"{doc_type}.pdf", fileable(doc_type).data)
    world.drain()
    for other in owners(world.store):
        if other not in (person, "home"):
            book.move_papers(other, person)
    world.drain()
    return owners(world.store)[person]


@pytest.mark.parametrize("nth", [1, 2, 3])
def test_a_stop_halfway_through_the_papers_goes_on(world, book, path, nth):
    mine = everyones_papers_to(world, book, "p2")
    assert len(mine) >= 4
    book.change("p2", "Kavya Rao", [])
    with pytest.MonkeyPatch.context() as mp:
        Kill(mp).after(world.vault, "move", nth=nth)
        with pytest.raises(Killed):
            world.drain()
    restarted(world, path)
    world.drain()
    assert all(world.store.document(d).rel_path.startswith("Kavya Rao/") for d in mine)
    assert len({world.store.document(d).rel_path for d in mine}) == len(mine)
    assert all(world.vault.exists(world.store.document(d).rel_path) for d in mine)
    assert world.store.moves_by_owner() == {} and world.store.old_folders() == {}


def test_a_paper_whose_filing_was_cut_off_follows_the_new_name(world, book, papers, path):
    """The file is in the old folder and its record is not written; then the name changes."""
    p2 = [k for k, v in papers.items() if k == "p2"]
    assert p2
    drop(world.vault, "life.pdf", fileable(DocType.life_policy).data)
    with pytest.MonkeyPatch.context() as mp:
        Kill(mp).before(world.filer, "_commit")
        with pytest.raises(Killed):
            world.drain()
    data = json.loads(path.read_text())
    for person in data["people"]:
        person["name"] += " New"
    path.write_text(json.dumps(data))
    restarted(world, path)
    world.drain()
    (doc,) = world.store.documents_of_type(DocType.life_policy)
    assert doc.rel_path.split("/")[0].endswith(" New") and world.vault.exists(doc.rel_path)
    assert all(p.split("/")[0].endswith(" New") for p in user_files(world.vault))


def test_the_question_of_a_waiting_paper_names_the_people_of_now(world, book):
    world.worker.engines.models.patch = {"patient": "Nobody Known"}
    drop(world.vault, "rx.pdf", fileable(DocType.prescription).data)
    world.drain()
    added = book.add("Meera Rao", [])
    book.change("p2", "Kavya Rao", [])
    book.remove("p3")
    world.drain()
    (item,) = world.store.items(["asked"])
    choices = {o["value"]: o["label"] for o in item.question["options"]}
    assert choices[added.id] == "Meera Rao" and choices["p2"] == "Kavya Rao"
    assert "p3" not in choices and choices["home"] == "Home"


def test_a_person_removed_while_their_paper_is_read(world, book, monkeypatch):
    from household_vault import worker as worker_module

    real = worker_module.decide

    def decided(*a, **k):
        out = real(*a, **k)
        if out.owner in {p.id for p in world.filer.household.people}:
            book.remove(out.owner)
        return out

    monkeypatch.setattr(worker_module, "decide", decided)
    drop(world.vault, "rx.pdf", fileable(DocType.prescription).data)
    world.drain()
    (item,) = world.store.items(["asked"])
    assert item.question["answer_kind"] == "person" and world.store.papers_by_owner() == {}


def test_an_edit_of_the_file_by_hand_wins_at_a_start(world, book, papers, path):
    data = json.loads(path.read_text())
    data["people"][1]["name"] = "Kavya Rao"
    path.write_text(json.dumps(data))
    restarted(world, path)
    world.drain()
    assert agree(world, path)
    assert all(world.store.document(d).rel_path.startswith("Kavya Rao/") for d in papers["p2"])


def test_an_edit_of_the_file_by_hand_is_not_lost_by_a_change_in_the_app(world, book, path):
    data = json.loads(path.read_text())
    data["people"][0]["aliases"] = ["By Hand"]
    path.write_text(json.dumps(data))
    book.add("Meera Rao", [])
    assert load_household(path).people[0].aliases == ["By Hand"] and agree(world, path)


def test_a_file_that_cannot_be_read_is_left_alone(world, book, path):
    path.write_text("{ half an edit")
    with pytest.raises(PeopleError, match=r"household\.json"):
        book.add("Meera Rao", [])
    assert path.read_text() == "{ half an edit"


def test_a_change_that_cannot_be_saved_changes_nothing(world, book, path, monkeypatch):
    before = path.read_text()
    monkeypatch.setattr(
        world.store, "set_household", lambda *_: (_ for _ in ()).throw(OSError("disk"))
    )
    with pytest.raises(OSError):
        book.add("Meera Rao", [])
    assert path.read_text() == before
    assert "Meera Rao" not in [p.name for p in world.filer.household.people]


def test_a_paper_edited_in_drive_stays_and_is_named(world, book, papers):
    old = world.filer.household.by_id("p2").name
    doc = world.store.document(papers["p2"][0])
    world.vault.write_atomic(doc.rel_path, b"%PDF-1.4 edited by hand")
    book.change("p2", "Kavya Rao", [])
    world.drain()
    assert world.store.document(doc.id).rel_path == doc.rel_path and world.vault.exists(old)
    assert book.people()[1].moving == 0
    said = [e for e in world.activity.entries() if e.outcome == "not_moved"]
    assert [e.file for e in said] == [doc.rel_path] and doc.description in said[0].detail


def test_a_paper_waits_while_the_vault_folder_is_away(world, book, papers):
    book.change("p2", "Kavya Rao", [])
    world.vault.mode = "app"
    away = world.vault.root.with_name("away")
    os.rename(world.vault.root, away)
    world.drain()
    assert book.people()[1].moving == len(papers["p2"])
    os.rename(away, world.vault.root)
    world.clock.advance(seconds=3600)
    world.drain()
    assert book.people()[1].moving == 0
    assert all(world.store.document(d).rel_path.startswith("Kavya Rao/") for d in papers["p2"])


def test_a_person_with_papers_is_not_removed_until_they_have_moved(world, book, papers, path):
    old = world.filer.household.by_id("p2").name
    many = len(papers["p2"])
    with pytest.raises(PeopleError, match=f"{many} paper"):
        book.remove("p2")
    assert book.move_papers("p2", "home") == many
    with pytest.raises(PeopleError):
        book.remove("p2")
    world.drain()
    assert all(world.store.document(d).owner == "home" for d in papers["p2"])
    assert all(world.store.document(d).rel_path.startswith("Home/") for d in papers["p2"])
    book.remove("p2")
    world.drain()
    assert agree(world, path) and "p2" not in [p.id for p in world.store.household().people]
    assert not world.vault.exists(old)
    linked = world.store.conn.execute(
        "select count(*) from document_people where person_id = 'p2'"
    ).fetchone()[0]
    assert linked == 0


def test_a_moved_paper_stays_with_its_new_person_after_an_undo(world, book, papers):
    book.move_papers("p2", "p1")
    world.drain()
    held = world.actions.undo_document(papers["p2"][0])
    world.actions.retry(held.id)
    world.drain()
    assert world.store.document(world.store.item(held.id).document_id).owner == "p1"


@pytest.mark.parametrize(("person", "to"), [("p2", "p2"), ("p2", "p99"), ("p99", "p1")])
def test_papers_only_move_between_people_who_are_there(book, papers, person, to):
    with pytest.raises(PeopleError):
        book.move_papers(person, to)


def test_papers_are_not_moved_to_a_person_who_is_being_removed(world, book, papers):
    book.move_papers("p2", "p1")
    p1 = len(papers.get("p1", []))
    if p1:
        book.move_papers("p1", "home")
    with pytest.raises(PeopleError, match="paper"):
        book.remove("p1")


def test_a_choice_made_meanwhile_is_not_undone_by_the_move(world, book, papers):
    """Someone files one of the papers under another person while the rest wait to move."""
    from household_vault.retype import Retypes

    book.move_papers("p2", "home")
    doc = world.store.document(papers["p2"][0])
    Retypes(world.worker, world.filer, world.store, world.filer.household).move(
        doc.id, doc.doc_type, "p1", {}
    )
    world.drain()
    assert world.store.document(doc.id).owner == "p1"


def test_removing_everyone_leaves_home(world, book, path):
    for person in list(world.filer.household.people):
        book.remove(person.id)
    assert world.store.household().people == [] and agree(world, path)
    drop(world.vault, "rx.pdf", fileable(DocType.prescription).data)
    world.drain()
    (item,) = world.store.items(["asked"])
    assert [o["value"] for o in item.question["options"]] == ["home"]


def test_a_removed_person_leaves_no_checklist(world, book):
    save_checklist(world.store, {"p3": [DocType.pan], "p1": [DocType.pan]})
    book.remove("p3")
    assert load_checklist(world.store) == {"p1": [DocType.pan]}


def test_a_paper_that_was_to_go_to_a_removed_person_asks_again(world, book):
    world.worker.engines.models.patch = {"patient": "Nobody Known"}
    drop(world.vault, "rx.pdf", fileable(DocType.prescription).data)
    world.drain()
    (item,) = world.store.items(["asked"])
    world.actions.answer(item.id, "person", "p3")  # queued, not filed yet
    book.remove("p3")
    world.drain()
    (item,) = world.store.items(["asked"])
    assert item.question["answer_kind"] == "person" and "owner" not in item.overrides


def test_a_paper_that_prints_a_new_persons_name_files_itself(world, book):
    world.worker.engines.models.patch = {"patient": "Meera Rao"}
    drop(world.vault, "rx.pdf", fileable(DocType.prescription).data)
    world.drain()
    assert len(world.store.items(["asked"])) == 1
    added = book.add("Meera Rao", [])
    world.drain()
    (doc,) = world.store.documents_of_type(DocType.prescription)
    assert doc.owner == added.id and doc.rel_path.startswith("Meera Rao/")


def test_a_paper_read_while_its_person_is_renamed_goes_to_the_new_folder(world, book, monkeypatch):
    """The decision was made with the old name; the folder is the one of now."""
    from household_vault import worker as worker_module

    real = worker_module.decide

    def decided(*a, **k):
        out = real(*a, **k)
        if world.filer.household.by_id("p2").name != "Kavya Rao":
            book.change("p2", "Kavya Rao", ["Kavita Rao"])
        return out

    monkeypatch.setattr(worker_module, "decide", decided)
    drop(world.vault, "rx.pdf", fileable(DocType.prescription).data)
    world.drain()
    (doc,) = world.store.documents_of_type(DocType.prescription)
    assert doc.rel_path.startswith("Kavya Rao/")
    assert {p.split("/")[0] for p in user_files(world.vault)} == {"Kavya Rao"}


def test_a_second_rename_during_a_move_moves_that_paper_again(world, book, papers, monkeypatch):
    real = world.filer.relocate
    names = iter(["Kaveri Rao"])

    def relocate(*a, **k):
        out = real(*a, **k)
        for name in names:
            book.change("p2", name, [])  # the job of this paper is still running
        return out

    monkeypatch.setattr(world.filer, "relocate", relocate)
    book.change("p2", "Kavya Rao", [])
    world.drain()
    tops = {world.store.document(d).rel_path.split("/")[0] for d in papers["p2"]}
    assert tops == {"Kaveri Rao"} and world.store.moves_by_owner() == {}


def test_a_name_that_someone_else_takes_over(world, book, papers):
    """p2 leaves a name and p3 takes it before the papers have moved."""
    old = world.filer.household.by_id("p2").name
    book.change("p2", "Kavya Rao", [])
    book.change("p3", old, [])
    world.drain()
    assert all(world.store.document(d).rel_path.startswith("Kavya Rao/") for d in papers["p2"])
    assert world.store.old_folders() == {}


def test_the_page_of_someone_who_took_over_a_name_stays(world, book):
    old = world.filer.household.by_id("p2").name
    save_checklist(world.store, {"p3": [DocType.pan]})  # so p3 has a page
    book.change("p2", "Kavya Rao", [])
    book.change("p3", old, [])
    world.drain()
    assert world.vault.exists(f"{old}/{old} - What we have.pdf")


def test_a_move_that_keeps_failing_is_given_up_and_said(world, book, papers, monkeypatch):
    monkeypatch.setattr(world.vault, "move", lambda *_: (_ for _ in ()).throw(OSError("full")))
    book.change("p2", "Kavya Rao", [])
    for _ in range(12):
        world.drain()
        world.clock.advance(seconds=700)
    assert book.people()[1].moving == 0
    said = [e.detail for e in world.activity.entries() if e.outcome == "not_moved"]
    assert len(said) == len(papers["p2"]) and all("stays where it is" in d for d in said)
    assert all(world.vault.exists(world.store.document(d).rel_path) for d in papers["p2"])


def test_the_raw_photo_of_a_card_stays_where_it_is(world, book, papers):
    """The same bytes were seen as a bank card after this paper was filed."""
    doc = world.store.document(papers["p2"][0])
    item = world.store.item(doc.item_id)
    mark_card(world.store, item)
    book.change("p2", "Kavya Rao", [])
    world.drain()
    assert world.store.document(doc.id).rel_path == doc.rel_path
    said = [e.detail for e in world.activity.entries() if e.outcome == "not_moved"]
    assert len(said) == 1 and "bank card" in said[0]


def test_the_people_with_their_papers(world, book, papers):
    rows = {p.id: p for p in book.people()}
    assert {i: r.papers for i, r in rows.items() if r.papers} == {
        k: len(v) for k, v in papers.items() if k != "home"
    }
    assert isinstance(rows["p2"].aliases, list)
    with pytest.raises(PeopleError, match="not in the household"):
        book.change("p99", "Nobody", [])
    with pytest.raises(PeopleError, match="not in the household"):
        book.remove("p99")
    assert PersonEntry(id="p9", name="x").aliases == []
