"""The name offered from a person's own medicines, over the API (ADR 0045). The visits and the
people are made up."""

from dataclasses import replace
from datetime import date
from pathlib import Path
from typing import Any

from household_vault.visits.draft import Draft, Pick
from household_vault.visits.hear import Sentence
from tests.unit.api import test_visits_api
from tests.unit.api.test_own_papers import KAVITA, RAVI
from tests.unit.api.test_visits_api import Visit, med, named
from tests.visit_world import file_visit

TALK = [Sentence(1, 0.0, 3.0, "Take Telmar forty.", True)]
BEFORE = date(2026, 9, 1)
world = test_visits_api.world  # the fixture


def listened_again(world: Visit, words: str) -> None:
    visit = world.stored()
    again = [{"from": 0.0, "to": 5.0, "words": words}]
    kept = {**visit.draft, "again": again, "again_for": visit.owner}
    world.visits.save(replace(visit, draft=kept))


def heard(world: Visit, name: str = "Telmar", strength: str = "forty") -> dict[str, Any]:
    text = f"Take {name} {strength}."
    world.drafted(Draft([], [med(name, strength, 1)], []), [Sentence(1, 0.0, 3.0, text, True)])
    listened_again(world, "Take Telma forty.")
    return named(world.get(), name)


def paper(world: Visit, doc_id: str, *medicines: tuple[str, str], **more: Any) -> None:
    world.prescription(doc_id, *medicines, **{"day": BEFORE, **more})


def another(world: Visit, sound: bytes, owner: str = RAVI) -> str:
    """A second recording, filed and in use from now on."""
    doc_id = str(file_visit(world.world, owner=owner, sound=sound).document_id)
    world.use(doc_id)
    return doc_id


def confirmed(world: Visit, choice: str, **more: Any) -> None:
    """A visit of its own in which Telma is answered like this."""
    key = heard(world, "Telma")["key"]
    assert world.answer(key, choice, **more).status_code == 200
    done = world.confirm(world.settle()["seen"])
    assert done.status_code == 200, done.text


def test_the_name_of_an_earlier_paper_is_offered(world):
    paper(world, "rx", ("Telma", "40 mg"))
    row = heard(world)
    assert (row["offer"], row["needs"], row["answer"]) == ("Telma", True, None)
    others = [x for x in world.get()["lines"] if x["key"] != row["key"]]
    assert others and all(x["offer"] is None for x in others)


def test_accepted_it_is_typed_and_stands_in_the_note_once(world):
    paper(world, "rx", ("Telma 40", "40 mg"))
    row = heard(world)
    r = world.answer(row["key"], "typed", text=row["offer"], dose=row["heard"]["doses"][0])
    assert r.status_code == 200, r.text
    assert named(r.json(), "Telmar")["offer"] is None
    back = world.answer(row["key"], None).json()
    assert named(back, "Telmar")["offer"] == "Telma"
    world.answer(row["key"], "typed", text="Telma", dose="forty")
    done = world.confirm(world.settle()["seen"])
    assert done.status_code == 200, done.text
    taken = [(x["name"], x["dose"]) for x in done.json()["settled"] if x["name"] == "Telma"]
    assert taken == [("Telma", "forty")]


def test_the_papers_and_visits_of_another_person_give_none(world):
    paper(world, "hers", ("Telma", "40 mg"), owner=KAVITA)
    ravis = world.doc_id
    another(world, b"two", KAVITA)
    confirmed(world, "heard", dose="forty")
    world.use(ravis)
    assert heard(world)["offer"] is None


def test_a_medicine_of_a_confirmed_visit_is_offered_at_the_next_one(world):
    confirmed(world, "heard", dose="forty")
    another(world, b"two")
    assert heard(world)["offer"] == "Telma"


def test_one_that_was_stopped_is_offered_too(world):
    confirmed(world, "stopped")
    another(world, b"two")
    assert heard(world)["offer"] == "Telma"


def test_one_to_ask_about_is_not(world):
    confirmed(world, "ask")
    another(world, b"two")
    assert heard(world)["offer"] is None


def test_a_confirmed_visit_counts_when_its_recording_is_gone(world):
    confirmed(world, "heard", dose="forty")
    gone = world.doc_id
    another(world, b"two")
    world.state.store.remove_document(gone)
    assert heard(world)["offer"] == "Telma"


def test_an_offer_changes_nothing_else_and_opens_no_answered_row(world):
    without = heard(world)
    key = named(world.get(), "Telmar")["key"]
    first = world.get()
    second = another(world, b"two")
    confirmed(world, "heard", dose="forty")
    world.use(first["id"])
    assert second != first["id"]
    after = world.get()
    assert (without["offer"], named(after, "Telmar")["offer"]) == (None, "Telma")

    def rest(shown: dict[str, Any]) -> Any:
        lines = [{k: v for k, v in x.items() if k != "offer"} for x in shown["lines"]]
        return lines, shown["left"], shown["nowhere"]

    assert rest(after) == rest(first)
    answered = world.answer(key, "ask").json()
    paper(world, "rx", ("Telma", "40 mg"))
    later = world.get()
    assert named(later, "Telmar")["answer"] == named(answered, "Telmar")["answer"]
    assert later["left"] == answered["left"]


def test_the_newest_spelling_is_the_one_offered(world):
    paper(world, "old", ("Telma", "40 mg"), day=date(2026, 3, 1))
    paper(world, "new", ("TELMA", "40 mg"))
    assert heard(world)["offer"] == "TELMA"
    first = world.doc_id
    another(world, b"two")
    confirmed(world, "typed", text="TelMa", dose="forty")  # later than both papers
    world.use(first)
    assert heard(world)["offer"] == "TelMa"


def test_without_a_second_listen_there_is_no_offer(world):
    paper(world, "rx", ("Telma", "40 mg"))
    heard(world)
    visit = world.stored()
    draft = {k: v for k, v in visit.draft.items() if k != "again"}
    world.visits.save(replace(visit, draft=draft))
    assert named(world.get(), "Telmar")["offer"] is None


def test_a_paper_that_is_removed_takes_its_name_with_it(world):
    paper(world, "rx", ("Telma", "40 mg"))
    assert heard(world)["offer"] == "Telma"
    world.state.store.remove_document("rx")
    assert named(world.get(), "Telmar")["offer"] is None


def test_confirming_drops_the_words_of_the_second_listen(world):
    paper(world, "rx", ("Telma", "40 mg"))
    heard(world)
    assert world.confirm(world.settle()["seen"]).status_code == 200
    draft = world.stored().draft
    assert "again" not in draft and draft["medicines"]


def test_hearing_it_again_drops_the_words_of_the_second_listen(world):
    heard(world)
    assert world.mac.post(f"{world.url}/hear-again").status_code == 200
    assert world.stored().draft == {}


def test_the_words_of_the_second_listen_are_shown_nowhere(world):
    paper(world, "rx", ("Telma", "40 mg"))
    heard(world)
    listened_again(world, "Take Telma forty, Quorvex.")
    shown = world.mac.get(world.url)
    assert named(shown.json(), "Telmar")["offer"] == "Telma" and "Quorvex" not in shown.text
    done = world.confirm(world.settle()["seen"])
    assert done.status_code == 200 and "Quorvex" not in done.text


def test_words_listened_to_for_somebody_else_offer_nothing(world):
    paper(world, "rx", ("Telma", "40 mg"))
    assert heard(world)["offer"] == "Telma"
    visit = world.stored()
    world.visits.save(replace(visit, draft={**visit.draft, "again_for": KAVITA}))
    assert named(world.get(), "Telmar")["offer"] is None


def on_disk(world: Visit, word: str) -> int:
    """How often the word stands in the database and its write-ahead log, as they are now."""
    path = Path(world.state.store.conn.execute("pragma database_list").fetchone()[2])
    files = (path, path.with_name(path.name + "-wal"))
    return sum(f.read_bytes().count(word.encode()) for f in files if f.exists())


def test_confirming_leaves_no_word_of_the_second_listen_on_disk(world):
    paper(world, "rx", ("Telma", "40 mg"))
    heard(world)
    listened_again(world, "Take Telma forty, Quorvex.")
    assert on_disk(world, "Quorvex")
    assert world.confirm(world.settle()["seen"]).status_code == 200
    assert on_disk(world, "Quorvex") == 0


def test_nor_does_hearing_it_again_of_either_listen(world):
    # a word of the first listen that only the draft holds: the sentences stay until the new one
    pick = Pick("findings", (1,), "Vexquor")
    world.drafted(Draft([pick], [], []), TALK)
    world.state.store.empty_log()  # it stands in the database file itself
    listened_again(world, "Take Telma forty, Quorvex.")
    assert on_disk(world, "Quorvex") and on_disk(world, "Vexquor")
    assert world.mac.post(f"{world.url}/hear-again").status_code == 200
    assert (on_disk(world, "Quorvex"), on_disk(world, "Vexquor")) == (0, 0)


def two_stretches(world: Visit, other: str, second: str) -> dict[str, Any]:
    """Telmar is heard at 10 seconds and `other`, a stopped medicine, five minutes later.
    `second` is what the second listen wrote there."""
    paper(world, "rx", ("Telma", "40 mg"))
    talk = [
        Sentence(1, 10.0, 13.0, "You are taking the Telmar forty.", True),
        Sentence(2, 300.0, 303.0, other, True),
    ]
    meds = [med("Telmar", "forty", 1), med("Tilmor", "forty", 2, "stopped")]
    world.drafted(Draft([], meds, []), talk)
    visit = world.stored()
    again = [
        {"from": 8.0, "to": 15.0, "words": "You are taking the Telma forty."},
        {"from": 298.0, "to": 305.0, "words": second},
    ]
    kept = {**visit.draft, "again": again, "again_for": visit.owner}
    world.visits.save(replace(visit, draft=kept))
    return named(world.get(), "Telmar")


def test_a_stop_of_the_offered_name_in_any_stretch_takes_the_offer_away(world):
    row = two_stretches(world, "From today we stop the Tilmor.", "From today we stop the Telma.")
    assert row["offer"] is None


def test_a_stop_of_another_medicine_in_another_stretch_keeps_the_offer(world):
    row = two_stretches(world, "From today we stop the Tilmor.", "From today we stop the Glycomet.")
    assert row["offer"] == "Telma"
