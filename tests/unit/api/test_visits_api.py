"""Checking a visit over the API: what the page is given, what it may answer, and when the visit
can be confirmed (ADR 0045). The visit and the people are made up."""

import json
import logging
import threading
from collections.abc import Iterator
from dataclasses import replace
from datetime import date
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi.routing import APIRoute

from household_vault.access.password import PASSWORD_KEY, hash_password
from household_vault.access.who import SAY_WHOSE
from household_vault.api.visits import DAY_TOO_EARLY
from household_vault.api.who_may import ROUTES
from household_vault.doctypes import DocType
from household_vault.reading.lines import Line, PageText
from household_vault.visits import note, place
from household_vault.visits.draft import Dose, Draft, Pick, SpokenMedicine, to_data
from household_vault.visits.hear import Sentence
from household_vault.visits.store import Visits
from tests.conftest import HOUSEHOLD_PASSWORD, item_id, row
from tests.unit.api.conftest import _build
from tests.unit.api.test_own_papers import KAVITA, KAVITAS, RAVI, TS, World
from tests.visit_world import file_visit

VISIT_DAY = date(2026, 11, 18)
SENTENCES = [
    Sentence(1, 0.0, 3.0, "Take Zyxadrine eighty from today.", True),
    Sentence(2, 3.0, 6.0, "Stop the Quorvan.", True),
    Sentence(3, 6.0, 9.0, "Come back after two weeks.", True),
    Sentence(4, 12.0, 14.0, "half of 500 mg maybe.", False),
    Sentence(5, 14.0, 16.0, "Walk every day?", True),
]


def med(name: str, strength: str, at: int, change: str = "continued") -> SpokenMedicine:
    return SpokenMedicine(
        name,
        (Dose(strength, at, False),),
        None,
        None,
        change,
        change,
        (at,),  # type: ignore[arg-type]
    )


DRAFT = Draft(
    [Pick("next_visit", (3,), "after two weeks"), Pick("findings", (5,), "Walk every day")],
    [med("Zyxadrine", "eighty", 1), med("Quorvan", "5", 2, "stopped")],
    [],
)


class Visit(World):
    def __init__(self, state: Any, sound: bytes = b"one") -> None:
        super().__init__(state)
        self.visits = Visits(state.store)
        self.world = SimpleNamespace(
            vault=state.vault, store=state.store, actions=state.actions, drain=state.worker.drain
        )
        self.use(str(file_visit(self.world, owner=RAVI, sound=sound).document_id))
        self.drafted()

    def use(self, doc_id: str) -> None:
        self.doc_id = doc_id
        self.url = f"/v1/visits/{doc_id}"

    def drafted(self, draft: Draft = DRAFT, sentences: list[Sentence] = SENTENCES) -> None:
        visit = self.visits.of_recording(self.doc_id)
        assert visit is not None
        self.visits.set_sentences(visit.id, sentences)
        self.visits.save(
            replace(visit, state="to_check", draft=to_data(draft), left_out=[(9.0, 12.0)])
        )

    def stored(self) -> Any:
        return self.visits.of_recording(self.doc_id)

    def prescription(
        self,
        doc_id: str,
        *medicines: tuple[str | None, ...],  # name, dose, and then timing and duration
        owner: str = RAVI,
        day: date = VISIT_DAY,
        source: str = "document",
        pages: Any = (),
    ) -> str:
        store = self.state.store
        names = ("name", "dose", "timing", "duration")
        fields = {"medicines": [dict(zip(names, m, strict=False)) for m in medicines]}
        store.add_document(
            row(
                doc_id,
                item_id=item_id(store),
                doc_type=DocType.prescription,
                area="medical",
                owner=owner,
                fields=fields,
                doc_date=day,
                date_source=source,
                description=f"Prescription {doc_id}",
            ),
            [(owner, "owner")],
            pages,
        )
        return doc_id

    def get(self, client: Any = None) -> dict[str, Any]:
        r = (client or self.mac).get(self.url)
        assert r.status_code == 200, r.text
        return r.json()

    def answer(self, key: str, choice: str | None, client: Any = None, **more: Any) -> Any:
        return (client or self.mac).put(f"{self.url}/lines/{key}", json={"choice": choice, **more})

    def settle(self) -> dict[str, Any]:
        """Answer every line that needs one, each with its first choice."""
        shown = self.get()
        most = 20  # a visit that is never finished fails, and does not hang
        while open_ := [x for x in shown["lines"] if x["needs"] and x["answer"] is None]:
            assert (most := most - 1), "answering a line opens another"
            first = open_[0]["choices"][0]
            body: dict[str, Any] = {"dose": first["dose"]} if first["dose"] else {}
            if open_[0]["part"] == "last":
                body["at"] = at_of(open_[0])
            r = self.answer(open_[0]["key"], first["choice"], **body)
            assert r.status_code == 200, r.text
            shown = r.json()
        return shown

    def confirm(self, seen: str, client: Any = None) -> Any:
        return (client or self.mac).post(f"{self.url}/confirm", json={"seen": seen})


def at_of(line: dict[str, Any]) -> list[int]:
    """What a page sends as `at`: the numbers of the lines it shows there."""
    return [c["number"] for c in line["clips"]]


def named(shown: dict[str, Any], name: str) -> dict[str, Any]:
    (found,) = [x for x in shown["lines"] if name in ((x["heard"] or {}).get("name"), _printed(x))]
    return found


def _printed(line: dict[str, Any]) -> str | None:
    return (line["paper"] or {}).get("name")


@pytest.fixture
def world(settings, tmp_path, clock, fast_hashing) -> Iterator[Visit]:
    s = _build(settings.model_copy(update={"ts_host": TS}), tmp_path, clock)
    s.store.set_setting(PASSWORD_KEY, hash_password(HOUSEHOLD_PASSWORD))
    yield Visit(s)
    s.gate.lock()
    s.store.conn.close()


# -- what the page is given ------------------------------------------------------------------------


def test_the_page_is_given_the_lines_the_gaps_and_what_is_left(world):
    shown = world.get()
    assert (shown["person"], shown["person_name"]) == (RAVI, "Ravi Kumar Rao")
    assert (shown["day"], shown["day_known"], shown["state"]) == ("2026-11-18", True, "to_check")
    assert [x["part"] for x in shown["lines"]] == [
        "medicine",
        "medicine",
        "doubted",
        "next_visit",
        "finding",
        "last",
    ]
    assert shown["left"] == 5 and shown["prescription"] is None and shown["others"] == []
    assert shown["lines"][3]["day"] == "2026-12-02"
    assert shown["lines"][0]["clips"] == [
        {
            "number": 1,
            "start": 0.0,
            "end": 3.5,
            "words": SENTENCES[0].text,
            "heard": True,
            "main": True,
        }
    ]
    assert shown["gaps"] == [{"kind": "nobody", "start": 9.0, "end": 12.0}]
    assert shown["failed"] == [] and shown["locked"] is None


def how_much(shown: dict[str, Any]) -> list[Any]:
    names = ("lines_said", "lines_heard", "mostly_unheard", "mostly_unheard_words")
    return [shown[name] for name in names]


UNHEARD = [replace(s, heard=s.idx < 4) for s in SENTENCES]  # 3 of 5
WARNING = (
    "Arca understood 3 of 5 lines of this visit. It understands English only, so medicines may be"
    " missing."
)


def test_the_page_is_told_how_much_was_understood(world):
    assert how_much(world.get()) == [5, 4, False, None]
    world.drafted(sentences=UNHEARD)
    assert how_much(world.get()) == [5, 3, True, WARNING]


def test_a_confirmed_visit_says_how_much_was_understood_whatever_becomes_of_the_lines(world):
    world.drafted(sentences=UNHEARD)
    assert world.confirm(world.settle()["seen"]).status_code == 200
    visit = world.stored()
    world.visits.set_sentences(visit.id, [])
    assert how_much(world.get()) == [5, 3, True, WARNING]
    world.state.store.remove_document(world.doc_id)
    kept = world.visits.get(visit.id)
    assert note.understood_of(kept.answers, []).warning == WARNING


def test_a_visit_confirmed_before_it_was_counted_still_opens(world):
    assert world.confirm(world.settle()["seen"]).status_code == 200
    visit = world.stored()
    answers = {k: v for k, v in visit.answers.items() if k != note.UNDERSTOOD}
    assert len(answers) < len(visit.answers)
    world.visits.save(replace(visit, answers=answers))
    assert how_much(world.get()) == [5, 4, False, None]


def test_every_medicine_is_asked_without_a_prescription(world):  # S25
    rows = [x for x in world.get()["lines"] if x["part"] == "medicine"]
    assert all(x["needs"] and x["state"] == "no_paper" for x in rows)


def test_a_part_the_model_did_not_answer_is_named(world):
    world.drafted(replace(DRAFT, medicines=[], failed=("names", "reason")))
    assert world.get()["failed"] == ["names", "reason"]


@pytest.mark.parametrize("state", ["waiting", "hearing", "drafting", "failed", "no_visit"])
def test_a_visit_still_being_drafted_shows_no_draft(world, state):
    visit = world.stored()
    world.visits.save(replace(visit, state=state, trouble="crashed", draft={"errors": 2}))
    shown = world.get()
    assert (shown["state"], shown["trouble"]) == (state, "crashed")
    assert (shown["lines"], shown["gaps"], shown["failed"], shown["left"]) == ([], [], [], 0)
    assert how_much(shown) == [0, 0, False, None]
    assert world.answer("a", "keep").status_code == 404
    assert world.confirm(shown["seen"]).status_code == 409


def test_a_paper_that_is_no_recording_has_no_visit(world):
    other = world.prescription("rx", ("Zyxadrine", "80 mg"))
    for doc_id in (other, "nothing"):
        assert world.mac.get(f"/v1/visits/{doc_id}").status_code == 404


# -- the prescription ------------------------------------------------------------------------------


def test_the_prescription_of_the_day_is_used(world):
    world.prescription("rx", ("Zyxadrine", "80 mg"), ("Ventol", "10 mg"))
    world.prescription("old", ("Zyxadrine", "40 mg"), day=date(2026, 9, 1))
    world.prescription("hers", ("Zyxadrine", "20 mg"), owner=KAVITA)
    shown = world.get()
    assert shown["prescription"]["id"] == "rx"
    assert [p["id"] for p in shown["others"]] == ["old"]
    agrees = named(shown, "Zyxadrine")
    assert (agrees["state"], agrees["needs"], agrees["answer"]["choice"]) == (
        "same",
        False,
        "paper",
    )
    ventol = named(shown, "Ventol")
    assert [c["choice"] for c in ventol["choices"]] == ["paper", "stopped", "ask"]
    assert (ventol["needs"], ventol["answer"]) == (False, None)


def test_a_printed_medicine_comes_with_its_place(world):
    world.prescription("rx", ("Zyxadrine", "80 mg"))
    key = named(world.get(), "Zyxadrine")["key"]
    world.answer(key, "ask")
    assert named(world.get(), "Zyxadrine")["paper"]["place"] is None
    words = PageText(
        page=0,
        width=1,
        height=1,
        lines=[Line(text="Zyxadrine 80 mg", bbox=(0.1, 0.3, 0.6, 0.32))],
    )
    world.state.store.conn.execute("delete from documents where id = 'rx'")
    world.prescription("rx", ("Zyxadrine", "80 mg"), pages=[words])
    row_ = named(world.get(), "Zyxadrine")
    assert row_["paper"]["place"] == {
        "page": 1,
        "top": 0.3,
        "bottom": 0.32,
        "left": 0.1,
        "right": 0.6,
    }
    assert (row_["key"], row_["answer"]["choice"]) == (key, "ask")


def settled_of(shown: dict[str, Any], name: str) -> dict[str, Any]:
    (found,) = [x for x in shown["settled"] if x["name"] == name]
    return found


@pytest.mark.parametrize("since", ["edited", "removed", "another owner", "another draft"])
def test_a_confirmed_visit_shows_what_it_was_confirmed_with(world, monkeypatch, since):
    world.prescription("rx", ("Zyxadrine", "80 mg"))
    confirmed = world.confirm(world.settle()["seen"])
    assert confirmed.status_code == 200, confirmed.text
    before = confirmed.json()
    assert (before["lines"], before["left"]) == ([], 0)
    agrees = settled_of(before, "Zyxadrine")
    assert (agrees["choice"], agrees["dose"], agrees["by_person"]) == ("paper", "80 mg", False)
    told = [x["order"] for x in before["settled"] if x["by_person"]]
    assert agrees["order"] is None and told == sorted(told) and len(told) > 1
    assert agrees["clips"][0]["words"] == "Take Zyxadrine eighty from today."
    db = world.state.store.conn
    if since == "edited":
        fields = '{"medicines": [{"name": "Zyxadrine", "dose": "20 mg"}]}'
        db.execute("update documents set fields = ? where id = 'rx'", (fields,))
    elif since == "removed":
        world.state.store.remove_document("rx")
    elif since == "another owner":
        db.execute("update documents set owner = ? where id = 'rx'", (KAVITA,))
    else:
        db.execute("update visits set draft = json_set(draft, '$.version', 0)")

    def no(*args: object, **kwargs: object) -> None:
        raise AssertionError("a confirmed visit was worked out again")

    monkeypatch.setattr(note, "lines", no)
    monkeypatch.setattr(note, "compare", no)
    after = world.get()
    assert (after["state"], after["settled"]) == ("confirmed", before["settled"])
    assert after["lines"] == []
    assert after["prescription"] is None if since == "removed" else after["prescription"]


def test_a_visit_drafted_in_another_form_says_to_hear_it_again(world):
    world.state.store.conn.execute("update visits set draft = json_set(draft, '$.version', 0)")
    shown = world.get()
    assert (shown["state"], shown["lines"]) == ("failed", [])
    assert "Hear it again" in shown["trouble"]
    (listed,) = world.mac.get("/v1/visits").json()
    assert (listed["state"], listed["trouble"]) == ("failed", shown["trouble"])
    assert world.confirm(shown["seen"]).status_code == 409
    r = world.mac.post(f"{world.url}/hear-again")
    assert r.status_code == 200 and r.json()["state"] == "waiting", r.text


def test_two_prescriptions_of_one_day_are_both_offered(world):  # S27
    world.prescription("rx-a", ("Zyxadrine", "80 mg"))
    world.prescription("rx-b", ("Zyxadrine", "40 mg"))
    world.prescription("hers", ("Zyxadrine", "20 mg"), owner=KAVITA)
    shown = world.get()
    assert shown["prescription"] is None
    assert sorted(p["id"] for p in shown["others"]) == ["rx-a", "rx-b"]
    picked = world.mac.put(f"{world.url}/prescription", json={"doc_id": "rx-b"})
    assert picked.status_code == 200, picked.text
    assert picked.json()["prescription"]["id"] == "rx-b"
    assert named(picked.json(), "Zyxadrine")["state"] == "close"
    back = world.mac.put(f"{world.url}/prescription", json={"doc_id": None})
    assert back.json()["prescription"] is None


def test_only_this_persons_prescription_can_be_picked(world):
    world.prescription("hers", ("Zyxadrine", "20 mg"), owner=KAVITA)
    for wrong in ("hers", world.doc_id, "nothing"):
        r = world.mac.put(f"{world.url}/prescription", json={"doc_id": wrong})
        assert r.status_code == 422, wrong
    assert world.stored().prescription is None


def test_a_prescription_whose_day_was_not_read_is_not_used_by_itself(world):
    world.prescription("rx", ("Zyxadrine", "80 mg"), source="received")
    shown = world.get()
    assert shown["prescription"] is None and [p["id"] for p in shown["others"]] == ["rx"]
    picked = world.mac.put(f"{world.url}/prescription", json={"doc_id": "rx"}).json()
    assert "another_day" in named(picked, "Zyxadrine")["why"]


def test_an_older_prescription_can_be_picked_and_settles_nothing(world):
    world.prescription("old", ("Zyxadrine", "80 mg"), day=date(2026, 9, 1))
    picked = world.mac.put(f"{world.url}/prescription", json={"doc_id": "old"}).json()
    agrees = named(picked, "Zyxadrine")
    assert agrees["needs"] and agrees["why"] == ["another_day"] and agrees["answer"] is None


def test_a_new_prescription_keeps_the_rows_that_show_the_same(world):
    world.prescription("rx", ("Zyxadrine", "40 mg"), ("Quorvan", "5 mg"))
    shown = world.get()
    for name in ("Zyxadrine", "Quorvan"):
        assert world.answer(named(shown, name)["key"], "ask").status_code == 200
    world.prescription("rx-2", ("Zyxadrine", "20 mg"), ("Quorvan", "5 mg"))
    after = world.mac.put(f"{world.url}/prescription", json={"doc_id": "rx-2"}).json()
    assert named(after, "Zyxadrine")["answer"] is None
    assert named(after, "Quorvan")["answer"]["choice"] == "ask"


def test_a_removed_or_moved_prescription_asks_its_rows_again(world):  # S28
    world.prescription("rx", ("Zyxadrine", "80 mg"))
    world.mac.put(f"{world.url}/prescription", json={"doc_id": "rx"})
    assert not named(world.get(), "Zyxadrine")["needs"]
    store = world.state.store
    store.conn.execute("update documents set owner = ? where id = 'rx'", (KAVITA,))
    moved = world.get()
    assert moved["prescription"] is None and named(moved, "Zyxadrine")["needs"]
    store.conn.execute("update documents set owner = ? where id = 'rx'", (RAVI,))
    store.remove_document("rx")
    gone = named(world.get(), "Zyxadrine")
    assert gone["needs"] and gone["answer"] is None


# -- answers ---------------------------------------------------------------------------------------


def test_answers_stay_until_tomorrow_and_can_be_taken_back(world):  # S31
    key = named(world.get(), "Zyxadrine")["key"]
    r = world.answer(key, "typed", text="Zyxadrine SR", dose="80")
    assert r.status_code == 200, r.text
    world.state.clock.advance(86_400)
    kept = named(world.get(), "Zyxadrine")["answer"]
    assert unmarked(kept) == {"choice": "typed", "text": "Zyxadrine SR", "dose": "80"}
    assert world.answer(key, None).json()["left"] == 5


def test_taking_back_twice_does_not_take_back_an_earlier_stop(world):
    talk = [Sentence(1, 0.0, 3.0, "Take Telma forty.", True)]
    world.drafted(Draft([], [med("Telma", "forty", 1)], []), talk)
    world.prescription("rx", ("Telma", "40 mg"), ("Telma", "40 mg"), day=date(2026, 11, 1))

    def pick(doc_id: str | None) -> dict[str, Any]:
        body = {"doc_id": doc_id, "none_of_these": doc_id is None}
        r = world.mac.put(f"{world.url}/prescription", json=body)
        assert r.status_code == 200, r.text
        return next(x for x in r.json()["lines"] if x["part"] == "medicine")

    assert world.answer(pick(None)["key"], "stopped").status_code == 200
    assert world.answer(pick("rx")["key"], "paper").status_code == 200
    key = pick(None)["key"]  # the row of the stop again, which has a line of its own now
    assert world.answer(key, "heard").status_code == 200
    once = world.answer(key, None).json()
    stops = [x for x in once["lines"] if (x["before"] or {}).get("choice") == "stopped"]
    assert ([x["part"] for x in stops], once["left"]) == (["unplaced"], 3)
    twice = world.answer(key, None)  # sent again, or by another person
    assert twice.status_code == 200, twice.text
    assert (twice.json()["lines"], twice.json()["left"]) == (once["lines"], 3)


def test_what_a_line_does_not_offer_is_refused(world):
    key = named(world.get(), "Zyxadrine")["key"]
    for choice, more in (("keep", {}), ("yes", {}), ("typed", {}), ("paper", {})):
        assert world.answer(key, choice, **more).status_code == 422, choice
    assert world.answer("0" * 32, "ask").status_code == 404
    assert world.mac.put(f"{world.url}/lines/{key}", json={}).status_code == 422
    assert world.stored().answers == {}


def test_two_phones_answering_different_lines_both_stay(world):
    keys = [x["key"] for x in world.get()["lines"] if x["part"] == "medicine"]
    phones = [world.phone(RAVI, "a@x"), world.phone(RAVI, "b@x")]
    done: list[int] = []

    def put(phone: Any, key: str) -> None:
        for _ in range(10):
            done.append(world.answer(key, "ask", phone).status_code)

    threads = [threading.Thread(target=put, args=pair) for pair in zip(phones, keys, strict=True)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert done == [200] * 20
    assert set(world.stored().answers) == set(keys)


def mark_of(shown: dict[str, Any], key: str) -> str | None:
    """What a page sends as `shown`: the mark of the answer it shows, or of the one before."""
    line = next(x for x in shown["lines"] if x["key"] == key)
    of = line["answer"] or line["before"]
    return None if of is None else of["mark"]


def unmarked(answer: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in answer.items() if k != "mark"}


def test_each_answer_has_a_mark_and_one_that_follows_by_itself_has_none(world):
    world.prescription("rx", ("Zyxadrine", "80 mg"))
    shown = world.get()
    settled = named(shown, "Zyxadrine")
    assert (settled["answer"]["choice"], settled["answer"]["mark"]) == ("paper", None)
    key = named(shown, "Quorvan")["key"]
    marks = [mark_of(world.answer(key, c).json(), key) for c in ("ask", "stopped", "ask")]
    assert None not in marks and len(set(marks)) == 3


def test_an_answer_over_one_the_page_did_not_show_is_refused(world):
    key = named(world.get(), "Zyxadrine")["key"]
    theirs = mark_of(world.answer(key, "stopped", shown=None).json(), key)
    for choice, shown in (("ask", None), ("ask", "other"), (None, None), (None, "other")):
        r = world.answer(key, choice, shown=shown)
        assert (r.status_code, r.json()["detail"]) == (409, "This line was answered meanwhile.")
    assert world.stored().answers[key]["choice"] == "stopped"
    mine = world.answer(key, "ask", shown=theirs)
    assert mine.status_code == 200
    mark = mark_of(mine.json(), key)
    assert mark != theirs
    assert world.answer(key, None, shown=mark).status_code == 200
    assert world.answer(key, "ask", shown=mark).status_code == 409  # it is open again


def test_a_stop_given_after_the_first_answer_was_taken_back_is_not_written_over(world):
    key = named(world.get(), "Zyxadrine")["key"]
    typed = {"text": "Zyxadrine", "dose": "80"}
    world.answer(key, "typed", **typed)
    world.answer(key, None)
    old = mark_of(world.answer(key, "typed", **typed).json(), key)
    world.answer(key, None, shown=old)
    assert world.answer(key, "stopped", shown=None).status_code == 200
    assert world.answer(key, "mentioned", shown=old).status_code == 409
    assert world.stored().answers[key]["choice"] == "stopped"


def test_a_stop_given_after_the_visit_was_heard_again_is_not_written_over(world):
    key = named(world.get(), "Zyxadrine")["key"]
    old = mark_of(world.answer(key, "ask", shown=None).json(), key)
    assert world.mac.post(f"{world.url}/hear-again").status_code == 200
    world.drafted()
    assert named(world.get(), "Zyxadrine")["key"] == key  # the same words
    assert world.answer(key, "stopped", shown=None).status_code == 200
    assert world.answer(key, "mentioned", shown=old).status_code == 409
    assert world.stored().answers[key]["choice"] == "stopped"


def test_a_stop_that_came_to_an_open_row_meanwhile_is_not_ended_unseen(world):
    def pick(doc_id: str) -> dict[str, Any]:
        r = world.mac.put(f"{world.url}/prescription", json={"doc_id": doc_id})
        assert r.status_code == 200, r.text
        return named(r.json(), "Zyxadrine")

    one = world.prescription("one", ("Zyxadrine", "40 mg"))
    two = world.prescription("two", ("Zyxadrine", "20 mg"))
    key = pick(one)["key"]
    assert world.answer(pick(two)["key"], "stopped", shown=None).status_code == 200
    row = pick(one)  # open again, and it says what was answered before
    assert (row["key"], row["answer"], row["before"]["choice"]) == (key, None, "stopped")
    assert world.answer(key, "paper", shown=None).status_code == 409
    assert named(world.get(), "Zyxadrine")["before"]["choice"] == "stopped"
    # the one who saw it can answer, and send that again when the reply is lost
    mark = row["before"]["mark"]
    assert mark is not None
    assert [world.answer(key, "paper", shown=mark).status_code for _ in range(2)] == [200, 200]
    # taken back, the row shows the stop again, under the mark it had
    mine = mark_of(world.get(), key)
    again = [world.answer(key, None, shown=mine) for _ in range(2)]
    assert [r.status_code for r in again] == [200, 200]
    assert named(again[1].json(), "Zyxadrine")["before"] == row["before"]


def test_an_answer_taken_back_whose_row_went_leaves_nothing_to_be_told_of(world):
    one = world.prescription("one", ("Zylorin", "80 mg"))
    two = world.prescription("two", ("Quorvan", "10 mg"))
    r = world.mac.put(f"{world.url}/prescription", json={"doc_id": one})
    key = next(x["key"] for x in r.json()["lines"] if x["paper"] and x["needs"])
    world.answer(key, "stopped", text="Zylorin")
    assert world.answer(key, None).status_code == 200
    r = world.mac.put(f"{world.url}/prescription", json={"doc_id": two})
    (line,) = [x for x in r.json()["lines"] if x["about"]]
    assert (line["about"], line["answer"], line["before"]) == ("Zylorin 80 mg", None, None)
    assert world.answer(line["key"], "nothing", shown=None).status_code == 200


def test_a_visit_answered_before_there_were_marks_opens_and_can_be_answered(world):
    key = named(world.get(), "Zyxadrine")["key"]
    world.answer(key, "stopped")
    answers = world.stored().answers
    world.visits.save(replace(world.stored(), answers={key: unmarked(answers[key])}))
    assert "mark" in answers[key]
    assert named(world.get(), "Zyxadrine")["answer"]["mark"] is None
    r = world.answer(key, "ask", shown=None)
    assert r.status_code == 200 and mark_of(r.json(), key) is not None


def test_the_answer_that_is_stored_can_be_sent_again(world):
    """The reply was lost, so the page still shows what was there before."""
    key = named(world.get(), "Zyxadrine")["key"]
    typed = {"text": "Zyxadrin", "dose": "80 mg", "shown": None}
    once = world.answer(key, "typed", **typed)
    again = world.answer(key, "typed", **typed)
    assert (once.status_code, again.status_code) == (200, 200)
    assert again.json() == once.json()
    other = world.answer(key, "typed", text="Zyxadrin", dose="40 mg", shown=None)
    assert other.status_code == 409  # the same choice in other words is another answer
    mark = mark_of(once.json(), key)
    assert [world.answer(key, None, shown=mark).status_code for _ in range(2)] == [200, 200]
    assert mark_of(world.get(), key) is None


def test_an_answer_that_says_nothing_of_what_was_shown_is_not_checked(world):
    key = named(world.get(), "Zyxadrine")["key"]
    assert world.answer(key, "stopped").status_code == 200
    assert world.answer(key, "ask").status_code == 200
    assert world.answer(key, None).status_code == 200


@pytest.mark.parametrize("shown", [1, True, "a" * 41, ["a"]])
def test_what_was_shown_is_a_short_text_or_nothing(world, shown):
    key = named(world.get(), "Zyxadrine")["key"]
    assert world.answer(key, "ask", shown=shown).status_code == 422


def test_of_two_answers_to_one_line_at_the_same_time_one_is_refused(world):
    key = named(world.get(), "Zyxadrine")["key"]
    phones = [world.phone(RAVI, "a@x"), world.phone(RAVI, "b@x")]
    mark: str | None = None
    for _ in range(10):
        both = threading.Barrier(2)
        got: dict[str, Any] = {}

        def put(phone: Any, choice: str, seen: str | None) -> None:
            both.wait()  # noqa: B023
            got[choice] = world.answer(key, choice, phone, shown=seen)  # noqa: B023

        threads = [
            threading.Thread(target=put, args=(phone, choice, mark))
            for phone, choice in zip(phones, ("stopped", "mentioned"), strict=True)
        ]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        assert sorted(r.status_code for r in got.values()) == [200, 409]
        (kept,) = [choice for choice, r in got.items() if r.status_code == 200]
        assert world.stored().answers[key]["choice"] == kept
        mark = mark_of(world.answer(key, "ask").json(), key)


def test_a_mark_alone_does_not_make_a_visit_look_changed(world):
    key = named(world.get(), "Zyxadrine")["key"]
    seen = world.answer(key, "ask").json()["seen"]
    assert world.answer(key, "ask").json()["seen"] == seen


def test_nor_does_the_mark_of_the_answer_before(world):
    def pick(doc_id: str) -> dict[str, Any]:
        shown: dict[str, Any] = world.mac.put(
            f"{world.url}/prescription", json={"doc_id": doc_id}
        ).json()
        return shown

    one = world.prescription("one", ("Zyxadrine", "40 mg"))
    two = world.prescription("two", ("Zyxadrine", "20 mg"))
    pick(one)
    key = named(pick(two), "Zyxadrine")["key"]
    shown = []
    for _ in range(2):
        assert world.answer(key, "stopped").status_code == 200
        shown.append(pick(one))
        pick(two)
    marks = [named(visit, "Zyxadrine")["before"]["mark"] for visit in shown]
    assert None not in marks and marks[0] != marks[1]
    assert shown[0]["seen"] == shown[1]["seen"]


# -- confirming ------------------------------------------------------------------------------------


def test_confirm_is_refused_while_a_line_is_unanswered(world):
    shown = world.get()
    r = world.confirm(shown["seen"])
    assert (r.status_code, r.json()["left"]) == (409, 5)
    assert world.stored().state == "to_check"


def test_confirm_saves_who_and_when_and_keeps_what_was_seen(world):
    world.prescription("rx", ("Zyxadrine", "80 mg"))
    shown = world.settle()
    assert shown["left"] == 0
    phone = world.phone(RAVI)
    r = world.confirm(world.get(phone)["seen"], phone)
    assert r.status_code == 200, r.text
    visit = world.stored()
    assert (visit.state, visit.prescription) == ("confirmed", "rx")
    assert visit.confirmed_by == "Ravi Kumar Rao" and visit.confirmed_at is not None
    agrees = settled_of(r.json(), "Zyxadrine")
    assert (agrees["choice"], agrees["dose"], agrees["timing"]) == ("paper", "80 mg", None)
    assert r.json()["confirmed_by"] == "Ravi Kumar Rao"


def test_of_two_devices_one_confirms_and_the_other_is_told(world):  # S30
    seen = world.settle()["seen"]
    phone = world.phone(RAVI)
    assert world.confirm(seen).status_code == 200
    r = world.confirm(seen, phone)
    assert r.status_code == 409 and "already" in r.json()["detail"]


def test_confirm_is_refused_when_something_changed_since(world):  # S30
    shown = world.settle()
    key = named(shown, "Zyxadrine")["key"]
    assert world.answer(key, "ask").status_code == 200
    r = world.confirm(shown["seen"])
    assert r.status_code == 409 and "left" not in r.json()
    # The page shows this sentence as it is, beside "Save the note".
    assert r.json()["detail"].endswith("Look once more, then save the note.")
    world.prescription("rx", ("Zyxadrine", "80 mg"))
    assert world.confirm(world.get()["seen"]).status_code == 409
    assert world.stored().state == "to_check"


def test_nothing_changes_once_confirmed(world):
    shown = world.settle()
    assert world.confirm(shown["seen"]).status_code == 200
    key = shown["lines"][0]["key"]
    assert world.answer(key, "ask").status_code == 409
    assert world.answer(key, None).status_code == 409
    for r in (
        world.mac.put(f"{world.url}/prescription", json={"doc_id": None}),
        world.mac.put(f"{world.url}/day", json={"day": "2026-11-17"}),
        world.mac.post(f"{world.url}/hear-again"),
    ):
        assert r.status_code == 409, r.text
    world.prescription("late", ("Zyxadrine", "20 mg"))  # one that arrives later changes nothing
    after = world.get()
    assert after["prescription"] is None
    assert [x["choice"] for x in after["settled"]] == [
        x["answer"]["choice"] for x in shown["lines"] if x["answer"]
    ]


def test_a_phone_that_has_not_said_whose_it_is_cannot_confirm(world):  # S9
    seen = world.settle()["seen"]
    unsaid, hers = world.phone(None), world.phone(KAVITA, "k@x")
    assert world.get(unsaid)["locked"] == SAY_WHOSE
    r = world.confirm(seen, unsaid)
    assert (r.status_code, r.json()["detail"]) == (403, SAY_WHOSE)
    key = world.get(hers)["lines"][0]["key"]
    assert world.answer(key, "ask", hers).status_code == 403
    assert world.confirm(seen, hers).status_code == 403
    assert world.stored().state == "to_check"


# -- the day, and hearing again --------------------------------------------------------------------


def test_the_day_can_be_changed_only_while_it_is_not_known(world):
    body = {"day": "2026-11-12"}
    assert world.mac.put(f"{world.url}/day", json=body).status_code == 409
    world.visits.save(replace(world.stored(), day_known=False))
    assert world.mac.put(f"{world.url}/day", json={"day": "2026-11-21"}).status_code == 422
    before = world.get()
    key = next(x["key"] for x in before["lines"] if x["part"] == "next_visit")
    assert world.answer(key, "keep").status_code == 200
    r = world.mac.put(f"{world.url}/day", json=body)
    assert r.status_code == 200, r.text
    shown = r.json()
    assert (shown["day"], shown["day_known"]) == ("2026-11-12", False)
    visit_line = next(x for x in shown["lines"] if x["part"] == "next_visit")
    assert (visit_line["day"], visit_line["answer"]) == ("2026-11-26", None)
    doc = world.state.store.document(world.doc_id)
    assert doc.doc_date == date(2026, 11, 12) and doc.fields["date"] == "2026-11-12"
    assert "2026-11-12" in doc.rel_path and world.state.vault.exists(doc.rel_path)


@pytest.mark.parametrize("state", ["failed", "to_check"])
def test_hearing_again_clears_the_answers_and_says_so(world, state):
    key = named(world.get(), "Zyxadrine")["key"]
    world.answer(key, "ask")
    world.visits.save(replace(world.stored(), state=state, trouble="crashed"))
    r = world.mac.post(f"{world.url}/hear-again")
    assert r.status_code == 200, r.text
    assert (r.json()["state"], r.json()["cleared_answers"]) == ("waiting", 1)
    visit = world.stored()
    assert (visit.answers, visit.draft, visit.trouble) == ({}, {}, None)
    item = world.state.store.document(world.doc_id).item_id
    assert world.state.store.has_open_job(item, "hear")


@pytest.mark.parametrize("state", ["waiting", "hearing", "drafting", "no_visit"])
def test_hearing_again_is_refused_while_it_is_being_heard(world, state):
    world.visits.save(replace(world.stored(), state=state))
    assert world.mac.post(f"{world.url}/hear-again").status_code == 409
    assert world.stored().state == state


# -- the rules -------------------------------------------------------------------------------------


def test_every_visit_route_is_in_the_table(world):
    found = {
        f"{method} {route.path}"
        for route in world.app.routes
        if isinstance(route, APIRoute) and route.path.startswith("/v1/visits/")
        for method in route.methods - {"HEAD"}
    }
    changing = {
        "POST /v1/visits/{doc_id}/lines",
        "PUT /v1/visits/{doc_id}/lines/{key}",
        "PUT /v1/visits/{doc_id}/prescription",
        "PUT /v1/visits/{doc_id}/day",
        "POST /v1/visits/{doc_id}/hear-again",
        "POST /v1/visits/{doc_id}/confirm",
    }
    assert found == changing | {"GET /v1/visits/{doc_id}"}
    assert {ROUTES[route] for route in changing} == {"paper"}


def test_no_word_of_a_visit_is_logged(world, caplog):
    with caplog.at_level(logging.DEBUG):
        key = named(world.get(), "Zyxadrine")["key"]
        assert "Zyxadrine".lower() not in key
        world.answer(key, "typed", text="Zyxadrine", dose="80")
        world.answer(key, "heard", text="Quorvan")
        world.confirm(world.settle()["seen"])
    activity = world.mac.get("/v1/activity").text
    for word in ("Zyxadrine", "Quorvan", "Walk every"):
        assert word not in caplog.text and word not in activity


# -- the visits that are still open ----------------------------------------------------------------


def test_the_open_visits_are_listed_newest_first(world):
    store = world.state.store
    for doc_id, day, owner in (
        ("v-old", date(2026, 9, 1), KAVITA),
        ("v-new", date(2026, 11, 19), RAVI),
    ):
        store.add_document(
            row(
                doc_id,
                item_id=item_id(store),
                doc_type=DocType.visit_recording,
                area="medical",
                owner=owner,
                doc_date=day,
            ),
            [(owner, "owner")],
            [],
        )
        world.visits.start(doc_id)
    listed = world.mac.get("/v1/visits").json()
    assert [v["id"] for v in listed] == ["v-new", world.doc_id, "v-old"]
    assert listed[2] == {
        "id": "v-old",
        "person": KAVITA,
        "person_name": "Kavita Rao",
        "day": "2026-09-01",
        "state": "waiting",
        "trouble": None,
        "locked": None,
    }
    locked = {v["id"]: v["locked"] for v in world.phone(RAVI).get("/v1/visits").json()}
    assert locked["v-old"] == KAVITAS and locked[world.doc_id] is None


def test_a_confirmed_visit_is_not_in_the_list(world):
    assert world.confirm(world.settle()["seen"]).status_code == 200
    assert world.mac.get("/v1/visits").json() == []


def test_a_visit_whose_recording_was_removed_is_not_in_the_list(world):
    assert world.confirm(world.settle()["seen"]).status_code == 200
    world.state.store.remove_document(world.doc_id)
    assert world.mac.get("/v1/visits").json() == []


def test_the_list_compares_nothing(world, monkeypatch):
    def no(*args: object, **kwargs: object) -> None:
        raise AssertionError("the list read what was said")

    monkeypatch.setattr(note, "lines", no)
    monkeypatch.setattr(note, "read_draft", no)
    monkeypatch.setattr(Visits, "sentences", no)
    monkeypatch.setattr(Visits, "of_recording", no)
    assert [v["id"] for v in world.mac.get("/v1/visits").json()] == [world.doc_id]


# -- the store's lock ------------------------------------------------------------------------------


@pytest.mark.parametrize("call", ["answer", "confirm"])
def test_nothing_slow_is_done_while_the_store_is_locked(world, monkeypatch, call):
    words = PageText(
        page=0,
        width=1,
        height=1,
        lines=[Line(text="Zyxadrine 80 mg", bbox=(0.1, 0.3, 0.6, 0.32))],
    )
    world.prescription("rx", ("Zyxadrine", "80 mg"), ("Ventol", "10 mg"), pages=[words])
    # one of the person's own with no row in this visit, so that clear lines are searched
    world.prescription("older", ("Amlong", "5 mg"), day=date(2026, 9, 1))
    shown = world.settle()
    held: dict[str, list[bool]] = {}

    def watch(module: Any, name: str) -> None:
        real = getattr(module, name)

        def watched(*args: Any, **kwargs: Any) -> Any:
            def try_it() -> None:
                free = world.state.store.lock.acquire(blocking=False)
                if free:
                    world.state.store.lock.release()
                held.setdefault(name, []).append(not free)

            other = threading.Thread(target=try_it)
            other.start()
            other.join()
            return real(*args, **kwargs)

        monkeypatch.setattr(module, name, watched)

    # the comparison, the searches in doubted and in clear lines, and the place on the paper
    for module, name in ((note, "compare"), (note, "sentences_naming"), (note, "is_loose")):
        watch(module, name)
    watch(place, "locate")
    note.forget()  # as after a restart
    place.places.cache_clear()
    if call == "answer":
        assert world.answer(shown["lines"][0]["key"], "ask").status_code == 200
    else:
        assert world.confirm(shown["seen"]).status_code == 200
    assert sorted(held) == ["compare", "is_loose", "locate", "sentences_naming"]
    assert not any(any(found) for found in held.values())


def test_a_persons_names_are_searched_for_once_each(monkeypatch):
    seen: list[str] = []
    real = note.sentences_naming
    monkeypatch.setattr(
        note, "sentences_naming", lambda name, *a: seen.append(name) or real(name, *a)
    )
    note.forget()
    draft = Draft([], [], [], ())
    heard = [Sentence(1, 0.0, 2.0, "Walk every day.", True)]
    kw: dict[str, Any] = {"sentences": heard, "same_day": False, "day": VISIT_DAY}
    note.lines(draft, None, own=["Telma", "Telma", "telma "], **kw)
    note.lines(draft, None, own=["Telma", "Telma", "telma "], **kw)
    assert seen == ["Telma"]


# -- none of these ---------------------------------------------------------------------------------


def test_a_person_can_say_that_no_prescription_is_this_visits(world):
    world.prescription("rx", ("Zyxadrine", "80 mg"))
    url = f"{world.url}/prescription"
    assert world.get()["no_prescription"] is False
    r = world.mac.put(url, json={"doc_id": None, "none_of_these": True})
    assert r.status_code == 200, r.text
    shown = r.json()
    assert (shown["prescription"], shown["no_prescription"]) == (None, True)
    assert [p["id"] for p in shown["others"]] == ["rx"]
    assert named(shown, "Zyxadrine")["state"] == "no_paper"
    back = world.mac.put(url, json={"doc_id": None}).json()
    assert (back["prescription"]["id"], back["no_prescription"]) == ("rx", False)
    world.mac.put(url, json={"doc_id": None, "none_of_these": True})
    picked = world.mac.put(url, json={"doc_id": "rx"}).json()
    assert (picked["prescription"]["id"], picked["no_prescription"]) == ("rx", False)
    both = world.mac.put(url, json={"doc_id": "rx", "none_of_these": True})
    assert both.status_code == 422


def test_none_of_these_stays_through_hearing_again_and_confirming(world):
    world.prescription("rx", ("Zyxadrine", "80 mg"))
    url = f"{world.url}/prescription"
    world.mac.put(url, json={"doc_id": None, "none_of_these": True})
    heard = world.mac.post(f"{world.url}/hear-again").json()
    assert heard["cleared_answers"] == 0
    world.drafted()
    assert world.get()["no_prescription"] is True
    assert world.confirm(world.settle()["seen"]).status_code == 200
    after = world.get()
    assert (after["prescription"], after["no_prescription"]) == (None, True)


def test_a_stop_answered_before_the_prescription_is_shown_and_not_replaced(world):
    key = named(world.get(), "Zyxadrine")["key"]
    assert world.answer(key, "stopped").status_code == 200
    world.prescription("rx", ("Zyxadrine", "80 mg"))
    row_ = named(world.get(), "Zyxadrine")
    assert (row_["state"], row_["needs"], row_["answer"]) == ("same", True, None)
    assert unmarked(row_["before"]) == {
        "choice": "stopped",
        "text": None,
        "dose": "eighty",
        "name": "Zyxadrine",
    }
    assert world.confirm(world.get()["seen"]).status_code == 409


def test_a_stop_of_another_medicine_does_not_take_the_strength_of_the_row(world):
    talk = [Sentence(1, 0.0, 3.5, "Pantodac forty in place of Pantocid.", True)]
    world.drafted(Draft([], [med("Pantodac", "forty", 1)], []), talk)
    world.prescription("old", ("Pantocid", "20 mg"), day=date(2026, 9, 1))
    world.prescription("rx", ("Pantodac", "40 mg"))
    key = named(world.get(), "Pantodac")["key"]
    r = world.answer(key, "stopped", text="Pantocid")
    assert r.status_code == 200, r.text
    settled = world.confirm(world.settle()["seen"]).json()
    stop = settled_of(settled, "Pantocid")
    assert (stop["choice"], stop["dose"]) == ("stopped", None)


def test_a_stop_after_a_typed_strength_is_about_that_one_also_when_it_is_sent_again(world):
    world.prescription("rx", ("Zyxadrine", "80 mg"))
    key = named(world.get(), "Zyxadrine")["key"]
    typed = world.answer(key, "typed", text="Zyxadrine", dose="20", shown=None)
    mark = mark_of(typed.json(), key)
    first = world.answer(key, "stopped", shown=mark)
    assert first.status_code == 200, first.text
    # the reply was lost, and the same is tapped again on the old page
    again = world.answer(key, "stopped", shown=mark)
    assert (again.status_code, again.json()) == (200, first.json())
    said_ = {"choice": "stopped", "text": None, "dose": "20"}
    assert unmarked(named(again.json(), "Zyxadrine")["answer"]) == said_
    stop = settled_of(world.confirm(world.settle()["seen"]).json(), "Zyxadrine")
    assert (stop["choice"], stop["dose"]) == ("stopped", "20")


def test_a_stop_with_a_strength_is_not_written_over_by_another_person(world):
    world.prescription("rx", ("Zyxadrine", "40 mg"))  # eighty was heard
    key = named(world.get(), "Zyxadrine")["key"]
    mine = {"text": "Zyxadrine", "dose": "80", "shown": None}
    first = world.answer(key, "stopped", **mine)
    assert first.status_code == 200, first.text
    # another person, who has not seen it: with the other strength, and without any
    for theirs in (mine | {"dose": "40"}, {"shown": None}, mine | {"text": "Ecosprin"}):
        r = world.answer(key, "stopped", **theirs)
        assert (r.status_code, r.json()["detail"]) == (409, "This line was answered meanwhile.")
    assert world.answer(key, "stopped", **mine).json() == first.json()  # their own again
    said_ = {"choice": "stopped", "text": "Zyxadrine", "dose": "80"}
    assert unmarked(named(world.get(), "Zyxadrine")["answer"]) == said_


def test_a_stop_with_its_strength_stays_in_sight_when_another_prescription_is_used(world):
    world.prescription("rx", ("Zyxadrine", "40 mg"))
    key = named(world.get(), "Zyxadrine")["key"]
    r = world.answer(key, "stopped", text="Zyxadrine", dose="80")
    assert r.status_code == 200, r.text
    world.prescription("new", ("Zyxadrine", "80 mg"))
    url = f"{world.url}/prescription"
    shown = world.mac.put(url, json={"doc_id": "new"}).json()
    row_ = named(shown, "Zyxadrine")
    assert (row_["needs"], row_["answer"], row_["before"]["dose"]) == (True, None, "80")
    assert world.confirm(shown["seen"]).status_code == 409
    back = named(world.mac.put(url, json={"doc_id": "rx"}).json(), "Zyxadrine")
    assert (back["answer"]["choice"], back["answer"]["dose"]) == ("stopped", "80")


def test_a_visit_whose_medicines_could_not_be_read_is_not_confirmed_unasked(world):
    world.drafted(Draft([], [], [], ("medicines", "names")), SENTENCES[:2])
    shown = world.get()
    assert ([x["part"] for x in shown["lines"]], shown["left"]) == (["missing"], 1)
    assert world.confirm(shown["seen"]).status_code == 409
    assert world.answer(shown["lines"][0]["key"], "nothing").status_code == 200
    assert world.confirm(world.get()["seen"]).status_code == 200


# -- a medicine that is on no line -----------------------------------------------------------------


def add(world: Visit, choice: str, text: str, dose: str | None = None, client: Any = None) -> Any:
    body = {"choice": choice, "text": text, "dose": dose}
    return (client or world.mac).post(f"{world.url}/lines", json=body)


def added(shown: dict[str, Any]) -> list[dict[str, Any]]:
    return [x for x in shown["lines"] if x["part"] == "added"]


def test_a_person_can_add_a_medicine_that_is_on_no_line_and_take_it_out(world):
    before = world.get()
    r = add(world, "typed", "Ecosprin", "75")
    assert r.status_code == 200, r.text
    r = add(world, "stopped", "Dolo")
    shown = r.json()
    first, second = added(shown)
    assert unmarked(first["answer"]) == {"choice": "typed", "text": "Ecosprin", "dose": "75"}
    assert unmarked(second["answer"]) == {"choice": "stopped", "text": "Dolo", "dose": None}
    assert (first["needs"], first["clips"]) == (False, [])
    parts = [x["part"] for x in shown["lines"]]
    assert parts.index("added") > max(n for n, p in enumerate(parts) if p == "medicine")
    assert parts.index("added") < parts.index("doubted")
    assert shown["seen"] != before["seen"] and shown["left"] == before["left"]
    assert world.answer(first["key"], None).status_code == 200
    assert [x["key"] for x in added(world.get())] == [second["key"]]


def add_once(world: Visit, once: object, text: str = "Ecosprin", client: Any = None) -> Any:
    body = {"choice": "typed", "text": text, "dose": "75", "once": once}
    return (client or world.mac).post(f"{world.url}/lines", json=body)


def test_one_add_sent_twice_adds_one_line(world):
    first = add_once(world, "form-1")
    again = add_once(world, "form-1")
    assert (first.status_code, again.status_code) == (200, 200)
    assert again.json() == first.json()
    assert [x["answer"]["text"] for x in added(add_once(world, "form-2", "Dolo").json())] == [
        "Ecosprin",
        "Dolo",
    ]


@pytest.mark.parametrize(
    "corrected",
    [{"choice": "stopped", "dose": None}, {"dose": "150"}, {"dose": None}, {"text": "Dolo"}],
)
def test_an_add_that_was_corrected_before_it_was_sent_again_is_refused(world, corrected):
    """The first reply was lost. A stop that is dropped without a word is the worst fault here."""
    body = {"choice": "typed", "text": "Ecosprin", "dose": "75", "once": "form-1"}
    first = world.mac.post(f"{world.url}/lines", json=body)
    r = world.mac.post(f"{world.url}/lines", json=body | corrected)
    assert (r.status_code, r.json()["detail"]) == (409, "This line was answered meanwhile.")
    assert added(world.get()) == added(first.json())


def test_an_add_that_says_no_once_is_a_line_each_time(world):
    add(world, "typed", "Ecosprin")
    assert len(added(add(world, "typed", "Ecosprin").json())) == 2
    assert len(added(add_once(world, None).json())) == 3
    assert len(added(add_once(world, None).json())) == 4


def test_an_added_line_that_was_answered_anew_is_still_the_one_that_was_sent(world):
    (line,) = added(add_once(world, "form-1").json())
    world.answer(line["key"], "typed", text="Ecosprin AV", dose="150")
    assert add_once(world, "form-1").status_code == 409
    assert [x["answer"]["text"] for x in added(world.get())] == ["Ecosprin AV"]
    world.answer(line["key"], "typed", text="Ecosprin", dose="75")
    assert add_once(world, "form-1").status_code == 200
    # taken out, there is nothing the form could mean but a new line
    world.answer(line["key"], None)
    assert len(added(add_once(world, "form-1").json())) == 1


def test_an_added_line_shows_the_code_of_the_form_that_added_it(world):
    """A form whose reply was lost knows its own line by it, whatever the line says by then."""
    shown = add_once(world, "form-1").json()
    (line,) = added(shown)
    assert line["once"] == "form-1"
    assert {x["once"] for x in shown["lines"] if x["part"] != "added"} == {None}
    world.answer(line["key"], "stopped", client=world.phone(RAVI, "a@x"), text="Dolo")
    (line,) = added(world.get())
    assert (line["once"], line["answer"]["text"]) == ("form-1", "Dolo")
    assert world.answer(line["key"], None).status_code == 200
    assert "form-1" not in json.dumps(world.get())
    add(world, "typed", "Ecosprin")  # by a page that says no code
    assert [x["once"] for x in added(world.get())] == [None]


def test_the_code_of_a_form_is_no_part_of_what_was_seen(world):
    seen = add_once(world, "form-1").json()["seen"]
    stored = world.stored()
    answers = {
        k: {n: x for n, x in v.items() if n != "once"} if isinstance(v, dict) else v
        for k, v in stored.answers.items()
    }
    world.visits.save(replace(stored, answers=answers))
    (line,) = added(world.get())
    assert (line["once"], world.get()["seen"]) == (None, seen)


def test_the_last_add_that_fits_can_be_sent_again(world):
    for n in range(30):
        assert add_once(world, f"form-{n}", f"Medicine {n}").status_code == 200
    assert add_once(world, "form-29", "Medicine 29").status_code == 200
    assert add_once(world, "form-30").status_code == 422


def test_two_of_one_add_at_the_same_time_add_one_line(world):
    both = threading.Barrier(2)
    got: list[int] = []

    def send(phone: Any) -> None:
        both.wait()
        got.append(add_once(world, "form-1", client=phone).status_code)

    phones = [world.phone(RAVI, "a@x"), world.phone(RAVI, "b@x")]
    threads = [threading.Thread(target=send, args=(phone,)) for phone in phones]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert got == [200, 200] and len(added(world.get())) == 1


def test_an_add_of_another_visit_is_not_seen(world):
    assert add_once(world, "form-1").status_code == 200
    other = Visit(world.state, sound=b"two")
    assert other.doc_id != world.doc_id
    assert len(added(add_once(other, "form-1").json())) == 1


@pytest.mark.parametrize("once", ["", "a" * 41, "a b", "a_b", "f\u00f6rm", "form-1\n", 7])
def test_a_once_is_letters_digits_and_hyphens(world, once):
    assert add_once(world, once).status_code == 422
    assert added(world.get()) == []


def test_a_visit_with_a_line_added_before_there_was_a_once_still_opens(world):
    entry = {"choice": "typed", "text": "Ecosprin", "dose": "75", "order": 1, "part": "added"}
    world.visits.save(replace(world.stored(), answers={"0" * 32: entry}))
    assert [x["answer"]["text"] for x in added(world.get())] == ["Ecosprin"]
    assert len(added(add_once(world, "form-1", "Dolo").json())) == 2
    assert world.answer("0" * 32, "stopped", text="Ecosprin").status_code == 200
    assert world.confirm(world.settle()["seen"]).status_code == 200


def test_an_added_medicine_survives_a_new_prescription_and_is_confirmed(world):
    add(world, "typed", "Ecosprin", "75")
    world.prescription("rx", ("Zyxadrine", "80 mg"))
    assert len(added(world.get())) == 1
    confirmed = world.confirm(world.settle()["seen"]).json()
    kept = settled_of(confirmed, "Ecosprin")
    assert (kept["part"], kept["dose"], kept["by_person"]) == ("added", "75", True)


def test_hearing_again_clears_what_was_added(world):
    add(world, "typed", "Ecosprin")
    assert world.mac.post(f"{world.url}/hear-again").json()["cleared_answers"] == 1
    assert world.stored().answers == {}


def test_what_is_added_is_checked(world):
    assert add(world, "typed", "   ").status_code == 422
    assert add(world, "ask", "Ecosprin").status_code == 422
    masked = add(world, "typed", "4111 1111 1111 1111").json()
    assert "4111 1111 1111" not in added(masked)[0]["answer"]["text"]
    for n in range(29):
        assert add(world, "typed", f"Medicine {n}").status_code == 200
    assert add(world, "typed", "One too many").status_code == 422
    assert add(world, "typed", "Hers", client=world.phone(KAVITA, "k@x")).status_code == 403
    assert world.confirm(world.settle()["seen"]).status_code == 200
    assert add(world, "typed", "Late").status_code == 409


# -- small things ----------------------------------------------------------------------------------


def test_hearing_again_queues_a_job_beside_one_that_is_just_ending(world):
    store = world.state.store
    item = store.document(world.doc_id).item_id
    store.conn.execute("delete from jobs where item_id = ?", (item,))
    store.enqueue(item, "hear")
    store.conn.execute("update jobs set state = 'running' where item_id = ?", (item,))
    world.visits.save(replace(world.stored(), state="failed", trouble="crashed"))
    assert world.mac.post(f"{world.url}/hear-again").status_code == 200
    states = store.conn.execute("select state from jobs where item_id = ?", (item,)).fetchall()
    assert sorted(r["state"] for r in states) == ["queued", "running"]


def test_a_recording_that_is_no_visit_is_not_in_the_list(world):
    world.visits.save(replace(world.stored(), state="no_visit"))
    assert world.mac.get("/v1/visits").json() == []


def test_a_day_before_2000_is_refused_in_words(world):
    world.visits.save(replace(world.stored(), day_known=False))
    r = world.mac.put(f"{world.url}/day", json={"day": "1999-12-31"})
    assert (r.status_code, r.json()["detail"]) == (422, DAY_TOO_EARLY)
    assert world.stored().day == date(2026, 11, 18)


@pytest.mark.parametrize("how", ["removed", "heard again"])
def test_what_was_compared_is_dropped_with_the_recording(world, how):
    world.get()
    assert note._compared.cache_info().currsize and note._searched.cache_info().currsize
    if how == "removed":
        world.state.store.remove_document(world.doc_id)
    else:
        assert world.mac.post(f"{world.url}/hear-again").status_code == 200
    assert note._compared.cache_info().currsize == 0
    assert note._searched.cache_info().currsize == 0


def test_a_stop_is_still_there_when_another_prescription_arrives(world):
    world.prescription("old", ("Pan", "40 mg"), day=date(2026, 9, 1))
    world.drafted(
        Draft([], [med("Amlong", "five", 2, "new")], [], ()),
        [
            Sentence(1, 0.0, 3.0, "Stop the Pan from today.", True),
            Sentence(2, 3.0, 6.0, "Take Amlong five.", True),
        ],
    )
    key = next(x["key"] for x in world.get()["lines"] if x["part"] == "unplaced")
    assert world.answer(key, "stopped", text="Pan").status_code == 200
    world.prescription("rx", ("Amlong", "5 mg"), ("Pantocid", "40 mg"))
    world.state.store.remove_document("old")
    (line,) = [x for x in world.get()["lines"] if x["key"] == key]
    assert unmarked(line["answer"]) == {"choice": "stopped", "text": "Pan", "dose": None}
    confirmed = world.confirm(world.settle()["seen"]).json()
    assert settled_of(confirmed, "Pan")["choice"] == "stopped"


@pytest.mark.parametrize("dose", ["650 mg", "650 mg SOS", None])
def test_a_short_name_is_looked_for_with_the_strength_printed_beside_it(world, dose):
    world.prescription("old", ("Dolo", dose), day=date(2026, 9, 1))
    said = "Dollo 650 at night."
    world.drafted(
        Draft([], [med("Amlong", "five", 1)], []),
        [Sentence(1, 0.0, 3.0, "Amlong five.", True), Sentence(2, 3.0, 6.0, said, True)],
    )
    world.prescription("rx", ("Amlong", "5 mg"))
    asked = [x["words"] for x in world.get()["lines"] if x["part"] == "unplaced"]
    assert asked == ([] if dose is None else [said])


def test_a_settled_line_holds_both_records_and_the_printed_only_ones(world):
    world.prescription("rx", ("Zyxadrine", "80 mg"), ("Ventol", "10 mg"))
    confirmed = world.confirm(world.settle()["seen"]).json()
    both = settled_of(confirmed, "Zyxadrine")
    assert both["heard"]["doses"] == ["eighty"]
    assert both["paper"] == {
        "name": "Zyxadrine",
        "dose": "80 mg",
        "timing": None,
        "duration": None,
        "place": None,
    }
    unheard = settled_of(confirmed, "Ventol")
    assert (unheard["choice"], unheard["heard"], unheard["by_person"]) == ("not_heard", None, False)


def test_a_medicine_only_on_the_paper_is_answered_like_any_other_and_holds_nothing_up(world):
    world.prescription("rx", ("Zyxadrine", "80 mg"), ("Ventol", "10 mg"))
    shown = world.settle()
    assert (shown["left"], named(shown, "Ventol")["answer"]) == (0, None)
    r = world.answer(named(shown, "Ventol")["key"], "stopped")
    assert r.status_code == 200, r.text
    assert r.json()["left"] == 0
    answer = named(r.json(), "Ventol")["answer"]
    assert (answer["choice"], answer["text"], answer["dose"]) == ("stopped", None, "10 mg")
    # taken back, it is as it was: nothing waits for it
    r = world.answer(named(shown, "Ventol")["key"], None, shown=answer["mark"])
    assert (r.json()["left"], named(r.json(), "Ventol")["answer"]) == (0, None)
    r = world.answer(named(shown, "Ventol")["key"], "ask")
    kept = settled_of(world.confirm(r.json()["seen"]).json(), "Ventol")
    assert (kept["choice"], kept["by_person"], kept["heard"]) == ("ask", True, None)


def test_heard_again_it_is_answered_anew_like_any_other(world):
    world.prescription("rx", ("Zyxadrine", "80 mg"), ("Ventol", "10 mg"))
    assert world.answer(named(world.get(), "Ventol")["key"], "stopped").status_code == 200
    assert world.mac.post(f"{world.url}/hear-again").json()["cleared_answers"] == 1


def test_what_was_said_goes_with_the_recording_and_what_was_kept_stays(world):
    shown = world.get()
    doubted = next(x for x in shown["lines"] if x["part"] == "doubted" and x["needs"])
    assert world.answer(doubted["key"], "nothing").status_code == 200
    finding = next(x for x in shown["lines"] if x["part"] == "finding")
    assert world.answer(finding["key"], "keep").status_code == 200
    add(world, "typed", "Ecosprin")
    assert world.confirm(world.settle()["seen"]).status_code == 200
    visit_id = world.stored().id
    world.state.store.remove_document(world.doc_id)
    kept = world.visits.get(visit_id)
    assert kept is not None
    lines = note.settled_from(kept.answers["settled"])
    assert all(clip.words == "" for line in lines for clip in line.clips)
    assert any(line.clips and line.clips[0].end for line in lines)  # times and numbers stay
    words = {line.part: line.words for line in lines}
    assert (words["doubted"], words["finding"]) == ("", "Walk every day")
    assert {"Ecosprin", "Zyxadrine"} <= {line.name for line in lines}
    assert "half of 500" not in str(kept.answers)
    assert "from today" not in str(kept.answers)


def test_taking_an_answer_back_leaves_the_row_open(world):
    key = named(world.get(), "Zyxadrine")["key"]
    world.answer(key, "stopped")
    world.prescription("rx", ("Zyxadrine", "80 mg"))
    row_ = named(world.get(), "Zyxadrine")
    world.answer(row_["key"], "paper")
    shown = world.answer(row_["key"], None).json()
    again = named(shown, "Zyxadrine")
    assert (again["state"], again["needs"], again["answer"]) == ("same", True, None)
    assert again["before"]["choice"] == "stopped"  # a wrong tap loses no stop
    assert again == row_
    assert world.confirm(shown["seen"]).status_code == 409


@pytest.mark.parametrize("then", ["taken back", "heard again", "confirmed", "removed"])
def test_what_an_answer_ended_goes_wherever_the_answer_goes(world, tmp_path, then):
    number = "4111 1111 1111 1111"  # the usual test number
    key = named(world.get(), "Zyxadrine")["key"]
    world.answer(key, "typed", text=f"Brolizam {number}", dose=f"half {number}")
    world.prescription("rx", ("Zyxadrine", "80 mg"))
    row_ = named(world.get(), "Zyxadrine")
    assert world.answer(row_["key"], "paper").status_code == 200
    ended = world.stored().answers[row_["key"]]["ended"][key]
    assert ended["text"].startswith("Brolizam") and number not in str(ended)

    if then == "taken back":
        shown = world.answer(row_["key"], None).json()
        assert named(shown, "Zyxadrine")["before"]["text"] == ended["text"]
        return
    if then == "heard again":
        r = world.mac.post(f"{world.url}/hear-again").json()
        assert r["cleared_answers"] == 1  # one line was answered
    elif then == "confirmed":
        assert "Brolizam" not in json.dumps(world.get())  # the page is not given it either
        assert world.confirm(world.settle()["seen"]).status_code == 200
    else:
        world.state.store.remove_document(world.doc_id)
    if then != "removed":  # that one empties the log itself
        world.state.store.empty_log()
    files = [f.read_bytes() for f in tmp_path.rglob("vault.db*")]
    assert files and not any(b"Brolizam" in data for data in files)


def test_taking_an_answer_back_leaves_the_line_that_only_it_keeps(world):
    world.prescription("old", ("Pan", "40 mg"), day=date(2026, 9, 1))
    world.drafted(Draft([], [], [], ()), [Sentence(1, 0.0, 3.0, "Stop the Pan from today.", True)])
    key = next(x["key"] for x in world.get()["lines"] if x["part"] == "unplaced")
    world.answer(key, "stopped", text="Pan")
    world.state.store.remove_document("old")
    shown = world.answer(key, None).json()
    (line,) = [x for x in shown["lines"] if x["key"] == key]
    assert (line["needs"], line["answer"], shown["left"]) == (True, None, 1)
    assert world.answer(key, "nothing").status_code == 200


# -- a visit can always be finished ----------------------------------------------------------------

_TELMA = Draft([], [med("Telma", "forty", 1)], [])
_TAKE_TELMA = [Sentence(1, 0.0, 3.0, "Take Telma forty.", True)]


@pytest.mark.parametrize("other", ["80 mg", "40 mg"])  # or for the morning and the night
def test_a_medicine_printed_twice_does_not_keep_a_visit_open(world, other):
    world.drafted(_TELMA, _TAKE_TELMA)
    world.prescription("rx", ("Telma", other), ("Telma", "40 mg"))
    shown = world.settle()
    assert [x["answer"]["dose"] for x in shown["lines"]] == ["40 mg", other, None]
    assert world.confirm(shown["seen"]).status_code == 200


def test_an_answer_taken_back_before_the_paper_came_leaves_one_row_to_answer(world):
    world.drafted(_TELMA, _TAKE_TELMA)
    key = named(world.get(), "Telma")["key"]
    world.answer(key, "stopped")
    world.answer(key, None)
    world.prescription("rx", ("Telma", "40 mg"))
    row_, last = world.get()["lines"]
    assert (row_["part"], row_["needs"], row_["answer"]) == ("medicine", True, None)
    assert (last["part"], last["needs"], last["answer"]) == ("last", True, None)
    assert world.confirm(world.settle()["seen"]).status_code == 200


def test_two_medicines_of_one_sentence_are_told_apart_also_once_confirmed(world):
    stop = "Stop the Ecosprin and the Pan."
    world.drafted(Draft([], [], []), [Sentence(1, 0.0, 3.0, stop, True)])
    world.prescription("rx", ("Ecosprin", "75 mg"), ("Pan", "40 mg"))
    for line in world.get()["lines"]:
        assert line["about"] is None  # a medicine row shows its own names
        world.answer(line["key"], "stopped")
    world.state.store.remove_document("rx")
    both = {("Ecosprin", "75 mg"), ("Pan", "40 mg")}
    found = world.get()["lines"]
    assert {(x["before"]["name"], x["before"]["dose"]) for x in found} == both
    assert {x["about"] for x in found} == {"Ecosprin 75 mg", "Pan 40 mg"}
    world.answer(found[0]["key"], "ask")
    r = world.answer(found[1]["key"], "stopped", text="Pan", dose="40 mg")
    assert r.status_code == 200, r.text
    settled = world.confirm(r.json()["seen"]).json()["settled"]
    assert [(x["about"], x["choice"], x["name"], x["dose"], x["words"]) for x in settled] == [
        ("Ecosprin 75 mg", "ask", None, None, stop),
        ("Pan 40 mg", "stopped", "Pan", "40 mg", stop),
    ]


def test_a_line_says_which_of_its_sentences_to_show_first(world):
    talk = [
        Sentence(1, 0.0, 4.0, "Take Zyxadrine eighty from today.", True),
        Sentence(2, 4.0, 8.0, "After dinner is fine.", True),
    ]
    heard = replace(med("Zyxadrine", "eighty", 1), sentences=(1, 2))
    world.drafted(Draft([], [heard], []), talk)
    row_ = named(world.get(), "Zyxadrine")
    assert [(c["number"], c["main"]) for c in row_["clips"]] == [(1, True), (2, False)]
    confirmed = world.confirm(world.settle()["seen"]).json()
    kept = settled_of(confirmed, "Zyxadrine")
    assert kept["clips"] == row_["clips"]


def test_a_row_says_which_other_name_it_may_be_known_by(world):
    world.prescription("rx", ("Zyxadrine", "80 mg"), ("Ventol", "5 mg"))
    shown = world.get()
    told = {n: named(shown, n)["other_names"] for n in ("Zyxadrine", "Quorvan", "Ventol")}
    assert told == {"Zyxadrine": [], "Quorvan": ["Ventol 5 mg"], "Ventol": ["Quorvan 5"]}
    assert "other_name" in named(shown, "Quorvan")["why"]
    assert (named(shown, "Ventol")["state"], named(shown, "Ventol")["needs"]) == (
        "only_paper",
        True,
    )
    assert world.answer(named(shown, "Quorvan")["key"], "stopped").status_code == 200
    after = world.get()
    assert named(after, "Ventol") == named(shown, "Ventol")
    assert after["left"] == shown["left"] - 1


# -- the last question -----------------------------------------------------------------------------


def last_of(shown: dict[str, Any]) -> dict[str, Any]:
    assert [x["part"] for x in shown["lines"]].count("last") == 1
    assert shown["lines"][-1]["part"] == "last"
    return shown["lines"][-1]


def test_the_last_question_holds_the_visit_until_it_is_answered(world):
    before = last_of(world.get())
    assert (before["needs"], before["answer"], before["before"]) == (True, None, None)
    assert before["choices"] == [{"choice": "nothing", "name": None, "dose": None}]
    key = before["key"]
    for wrong in ({"choice": "stopped", "text": "Zyxadrine", "at": []}, {"choice": "ask"}):
        assert world.answer(key, **wrong).status_code == 422
    for x in world.get()["lines"][:-1]:
        if x["needs"] and x["answer"] is None:
            first = x["choices"][0]
            assert world.answer(x["key"], first["choice"], dose=first["dose"]).status_code == 200
    shown = world.get()
    refused = world.confirm(shown["seen"])
    assert (shown["left"], refused.status_code, refused.json()["left"]) == (1, 409, 1)
    given = world.answer(key, "nothing", shown=None, at=[]).json()
    assert given["left"] == 0 and unmarked(last_of(given)["answer"])["choice"] == "nothing"
    confirmed = world.confirm(given["seen"])
    assert confirmed.status_code == 200, confirmed.text
    kept = confirmed.json()["settled"][-1]
    assert (kept["part"], kept["choice"], kept["by_person"]) == ("last", "nothing", True)


def test_the_last_question_is_answered_and_taken_back_like_every_line(world):
    key = last_of(world.get())["key"]
    assert world.answer(key, "nothing", shown=None, at=[]).status_code == 200
    mark = mark_of(world.get(), key)
    assert mark is not None
    assert world.answer(key, None, shown=None).status_code == 409  # somebody else's is there
    # the same once more: the reply was lost
    assert world.answer(key, "nothing", shown=None, at=[]).status_code == 200
    assert mark_of(world.get(), key) == mark
    opened = world.answer(key, None, shown=mark)
    assert (opened.status_code, last_of(opened.json())["answer"]) == (200, None)
    assert world.answer(key, "nothing", shown=None, at=[]).status_code == 200
    again = world.mac.post(f"{world.url}/hear-again")
    assert again.json()["cleared_answers"] == 1
    world.drafted()
    assert (last_of(world.get())["key"], last_of(world.get())["answer"]) == (key, None)


def test_the_last_question_stays_answered_when_another_prescription_is_picked(world):
    key = last_of(world.get())["key"]
    assert world.answer(key, "nothing", shown=None, at=[]).status_code == 200
    world.prescription("rx", ("Zyxadrine", "40 mg"), ("Ventol", "10 mg"))
    assert last_of(world.get())["answer"]["choice"] == "nothing"


CHANGED = Draft([], [med("Losar", "fifty", 1), med("Telma", "forty", 2)], [])
CHANGED_SAID = [
    Sentence(1, 0.0, 3.0, "Losar fifty in the morning.", True),
    Sentence(2, 3.0, 6.0, "We change it to Telma forty.", True),
    Sentence(3, 6.0, 9.0, "You have had enough of it.", True),
]


@pytest.fixture
def papers(world) -> Any:
    """A visit with line 3 beside the last question. With the second paper line 2 is there too:
    its row asks for the strength then, and nobody asks what is changed."""
    world.drafted(CHANGED, CHANGED_SAID)
    ids = [world.prescription(f"rx-{n}", ("Telma", f"{n} mg")) for n in (40, 80)]

    def pick(which: int) -> dict[str, Any]:
        r = world.mac.put(f"{world.url}/prescription", json={"doc_id": ids[which]})
        assert r.status_code == 200, r.text
        return last_of(r.json())

    assert [at_of(pick(n)) for n in (0, 1)] == [[3], [2, 3]]
    return pick


def test_the_lines_beside_the_last_question_can_be_played(world, papers):
    (clip,) = papers(0)["clips"]
    assert (clip["number"], clip["words"], clip["heard"]) == (3, "You have had enough of it.", True)


def test_the_last_question_is_not_answered_for_lines_that_were_not_in_sight(world, papers):
    key = papers(0)["key"]
    papers(1)  # somebody else picks the other paper
    before = world.stored().answers
    late = world.answer(key, "nothing", shown=None, at=[3])
    assert (late.status_code, late.json()) == (409, {"detail": "More lines came up meanwhile."})
    assert world.stored().answers == before
    # more than what is there now is no matter: a line that went asks nothing. The lines that are
    # there now are kept, not those that were sent
    papers(0)
    given = world.answer(key, "nothing", shown=None, at=[2, 3, 77])
    assert given.status_code == 200 and last_of(given.json())["answer"]["choice"] == "nothing"
    assert world.stored().answers[key]["at"] == [3]
    assert papers(1)["answer"] is None
    assert world.answer(key, "nothing", shown=None, at=[3, 2]).status_code == 200


def test_the_last_question_is_only_answered_with_the_lines_that_were_in_sight(world, papers):
    key = papers(0)["key"]
    missing = world.answer(key, "nothing", shown=None)
    assert (missing.status_code, missing.json()["detail"]) == (
        422,
        "Say which lines were in sight.",
    )
    assert world.answer(key, "nothing", shown=None, at=None).status_code == 422
    for wrong in ([-1], ["x"], 3, list(range(5001))):
        assert world.answer(key, "nothing", shown=None, at=wrong).status_code == 422
    assert key not in world.stored().answers
    assert world.answer(key, "nothing", at=list(range(5000))).status_code == 200


def test_another_answer_that_came_meanwhile_is_told_before_the_lines(world, papers):
    key = papers(0)["key"]
    mark = mark_of(world.answer(key, "nothing", shown=None, at=[3]).json(), key)
    world.answer(key, None, shown=mark)
    # the page still shows the answer that was taken back
    for more in ({}, {"at": []}):
        r = world.answer(key, "nothing", shown=mark, **more)
        assert (r.status_code, r.json()["detail"]) == (409, "This line was answered meanwhile.")


def test_a_lost_reply_to_the_last_question_is_sent_again(world, papers):
    key = papers(0)["key"]
    sent = [world.answer(key, "nothing", shown=None, at=[3]) for _ in range(2)]
    assert [r.status_code for r in sent] == [200, 200]
    assert mark_of(sent[0].json(), key) == mark_of(sent[1].json(), key)
    # taken back without them
    assert world.answer(key, None, shown=mark_of(sent[1].json(), key)).status_code == 200
    # sent again too late: the other paper is there, and somebody answered for its lines
    papers(1)
    assert world.answer(key, "nothing", shown=None, at=[2, 3]).status_code == 200
    late = world.answer(key, "nothing", shown=None, at=[3])
    assert (late.status_code, late.json()["detail"]) == (409, "More lines came up meanwhile.")
    assert last_of(world.get())["answer"]["choice"] == "nothing"


def test_a_page_from_before_the_visit_was_heard_again_does_not_answer_the_last_question(
    world, papers
):
    old = papers(0)
    assert world.mac.post(f"{world.url}/hear-again").status_code == 200
    again = "You have had enough of the night one."
    world.drafted(CHANGED, [*CHANGED_SAID[:2], replace(CHANGED_SAID[2], text=again)])
    now = last_of(world.get())
    assert (at_of(now), now["clips"][0]["words"]) == (at_of(old), again)
    stale = world.answer(old["key"], "nothing", shown=None, at=at_of(old))
    assert (stale.status_code, stale.json()["detail"]) == (404, "That line is not there any more.")
    assert last_of(world.get())["answer"] is None
    assert world.answer(now["key"], "nothing", shown=None, at=at_of(now)).status_code == 200


def test_every_other_line_takes_no_notice_of_the_lines_in_sight(world):
    key = named(world.get(), "Quorvan")["key"]
    assert world.answer(key, "stopped", shown=None, at=[]).status_code == 200
    assert "at" in world.stored().answers[key] and world.stored().answers[key]["at"] != []
    line = named(world.get(), "Zyxadrine")["key"]
    assert world.answer(line, "ask", shown=None).status_code == 200


# -- one medicine under two names, and nowhere in the note -----------------------------------------


LOST = (409, {"detail": "A medicine may be missing from the note. Look at its row once more."})
SAME = "mentioned"  # "Same as ..." on a row that has another name


@pytest.mark.parametrize(
    ("printed", "answers", "lost"),
    [
        # each says that it is the other one
        (["Ventol"], {"Quorvan": SAME, "Ventol": SAME}, ["Quorvan", "Ventol"]),
        # the other one is no medicine at all
        (["Ventol"], {"Quorvan": "not_medicine", "Ventol": SAME}, ["Ventol"]),
        # Quorvan and Ventol may be one medicine, and Amlong another
        (
            ["Ventol", "Amlong"],
            {"Quorvan": SAME, "Ventol": SAME, "Amlong": "paper"},
            ["Quorvan", "Ventol"],
        ),
        (
            ["Ventol", "Amlong"],
            {"Quorvan": SAME, "Ventol": SAME, "Amlong": SAME},
            ["Quorvan", "Ventol", "Amlong"],
        ),
    ],
)
def test_a_note_that_may_miss_a_medicine_is_refused(world, printed, answers, lost):
    world.prescription("rx", ("Zyxadrine", "80 mg"), *((name, "5 mg") for name in printed))
    keys = {name: named(world.get(), name)["key"] for name in answers}
    for name, choice in answers.items():
        assert world.answer(keys[name], choice).status_code == 200
    assert world.get()["nowhere"] == [keys[name] for name in lost]  # before the rest is answered
    shown = world.settle()
    assert (shown["left"], shown["nowhere"]) == (0, [keys[name] for name in lost])
    refused = world.confirm(shown["seen"])
    assert (refused.status_code, refused.json()) == LOST
    assert world.stored().state == "to_check"
    kept = world.answer(keys["Ventol"], "paper").json()
    if len(lost) == 3:  # Quorvan and Amlong still call each other the same
        assert kept["nowhere"] == [keys["Quorvan"], keys["Amlong"]]
        kept = world.answer(keys["Amlong"], "stopped").json()
    assert (kept["left"], kept["nowhere"]) == (0, [])
    confirmed = world.confirm(kept["seen"])
    assert (confirmed.status_code, confirmed.json()["nowhere"]) == (200, [])
    assert settled_of(confirmed.json(), "Ventol")["choice"] == "paper"


def test_two_heard_and_one_printed_are_saved_when_the_printed_row_has_it(world):
    two = [med("Quorvan", "5", 2), med("Quorvanil", "5", 2)]
    world.drafted(replace(DRAFT, medicines=two))
    world.prescription("rx", ("Ventol", "5 mg"))
    shown = world.get()
    keys = {name: named(shown, name)["key"] for name in ("Quorvan", "Quorvanil", "Ventol")}
    assert world.answer(keys["Quorvan"], "heard", dose="5").status_code == 200
    for name in ("Quorvanil", "Ventol"):
        assert world.answer(keys[name], SAME).status_code == 200
    shown = world.settle()
    # Ventol may be Quorvanil, and Quorvan another medicine
    assert (shown["left"], shown["nowhere"]) == (0, [keys["Quorvanil"], keys["Ventol"]])
    refused = world.confirm(shown["seen"])
    assert (refused.status_code, refused.json()) == LOST
    shown = world.answer(keys["Ventol"], "paper").json()
    assert (shown["left"], shown["nowhere"]) == (0, [])
    assert world.confirm(shown["seen"]).status_code == 200


@pytest.mark.parametrize("way_out", ["as printed", "to ask"])
@pytest.mark.parametrize("on_paper", [("Ventol", "Amlong"), ("Ventol", "Amlong", "Cardivas")])
def test_a_kept_row_can_be_the_other_medicine_when_two_were_heard(world, on_paper, way_out):
    """Quorvan is Ventol and Bremolin is Amlong. Every answer is true, each row that says "Same as
    ..." may be one with a row that is kept, and still Quorvan is on no row."""
    two = [med("Quorvan", "5", 2), med("Bremolin", "5", 2)]
    world.drafted(replace(DRAFT, medicines=two))
    world.prescription("rx", *((name, "5 mg") for name in on_paper))
    shown = world.get()
    keys = {name: named(shown, name)["key"] for name in ("Quorvan", "Bremolin", *on_paper)}
    answers = {"Quorvan": SAME, "Bremolin": "heard", "Ventol": SAME}
    for name, key in keys.items():
        choice = answers.get(name, "paper")
        dose = {"dose": "5"} if choice == "heard" else {}
        assert world.answer(key, choice, **dose).status_code == 200
    shown = world.settle()
    assert (shown["left"], shown["nowhere"]) == (0, [keys["Quorvan"], keys["Ventol"]])
    refused = world.confirm(shown["seen"])
    assert (refused.status_code, refused.json()) == LOST
    if way_out == "as printed":
        shown = world.answer(keys["Ventol"], "paper").json()
    else:
        shown = world.answer(keys["Quorvan"], "ask").json()
    assert (shown["left"], shown["nowhere"]) == (0, [])
    assert world.confirm(shown["seen"]).status_code == 200


def test_another_prescription_after_both_were_answered_asks_again(world):
    ids = [world.prescription(f"rx-{n}", ("Ventol", f"{n} mg")) for n in (5, 10)]

    def pick(which: int) -> dict[str, Any]:
        r = world.mac.put(f"{world.url}/prescription", json={"doc_id": ids[which]})
        assert r.status_code == 200, r.text
        return r.json()

    pair = [named(pick(0), name)["key"] for name in ("Quorvan", "Ventol")]
    for key in pair:
        assert world.answer(key, SAME).status_code == 200
    assert world.get()["nowhere"] == pair
    other = pick(1)  # Ventol 10 is no other name of Quorvan 5
    assert other["nowhere"] == []
    assert named(other, "Quorvan")["answer"] is None
    assert named(other, "Quorvan")["before"]["choice"] == SAME
    assert pick(0)["nowhere"] == pair
    assert world.confirm(world.settle()["seen"]).status_code == 409


# -- two people and two next visits ----------------------------------------------------------------


@pytest.fixture
def two_days(world) -> tuple[str, str]:
    """A visit that gives two next visits: the keys of their lines."""
    said = [*SENTENCES, Sentence(6, 16.0, 19.0, "Come on Saturday morning.", True)]
    picks = [*DRAFT.picks, Pick("next_visit", (6,), "Saturday morning")]
    world.drafted(replace(DRAFT, picks=picks), said)
    one, two = (x["key"] for x in world.get()["lines"] if x["part"] == "next_visit")
    return one, two


def choice_of(shown: dict[str, Any], key: str) -> str | None:
    answer = next(x["answer"] for x in shown["lines"] if x["key"] == key)
    return answer and answer["choice"]


KEPT = [("keep", {}), ("typed", {"text": "2026-12-05"})]


@pytest.mark.parametrize(("choice", "more"), KEPT)
@pytest.mark.parametrize(("theirs", "theirs_more"), KEPT)
@pytest.mark.parametrize("mine", [0, 1])
def test_a_next_visit_that_somebody_else_kept_is_not_ended_unseen(
    world, two_days, mine, theirs, theirs_more, choice, more
):
    key, other = two_days[mine], two_days[1 - mine]
    kept = world.answer(other, theirs, shown=None, **theirs_more).json()
    assert (choice_of(kept, key), choice_of(kept, other)) == ("drop", theirs)
    refused = world.answer(key, choice, shown=None, **more)
    assert (refused.status_code, refused.json()["detail"]) == (
        409,
        "This line was answered meanwhile.",
    )
    assert choice_of(world.get(), other) == theirs
    # whoever sees it can change to the other one, and send that again when the reply is lost
    seen = mark_of(world.get(), key)
    assert seen is not None and len(seen) <= 40
    changed = [world.answer(key, choice, shown=seen, **more) for _ in range(2)]
    assert [r.status_code for r in changed] == [200, 200]
    assert (choice_of(changed[1].json(), key), choice_of(changed[1].json(), other)) == (
        choice,
        "drop",
    )
    # and back again, with what the page shows then
    back = world.answer(other, "keep", shown=mark_of(changed[1].json(), other))
    assert (back.status_code, choice_of(back.json(), other)) == (200, "keep")


def test_a_next_visit_kept_twice_because_a_reply_was_lost_is_not_kept_over_another(world, two_days):
    one, two = two_days
    assert [world.answer(one, "keep", shown=None).status_code for _ in range(2)] == [200, 200]
    seen = mark_of(world.get(), two)
    assert world.answer(two, "keep", shown=seen).status_code == 200
    assert world.answer(one, "keep", shown=None).status_code == 409  # sent once more, too late
    assert choice_of(world.get(), two) == "keep"


def test_a_next_visit_that_was_left_out_by_hand_does_not_end_another_unseen(world, two_days):
    one, two = two_days
    mine = mark_of(world.answer(one, "drop", shown=None).json(), one)
    assert world.answer(two, "keep", shown=None).status_code == 200
    assert world.answer(one, "keep", shown=mine).status_code == 409
    both = mark_of(world.get(), one)
    assert both not in (mine, mark_of(world.get(), two)) and len(both) <= 40
    assert world.answer(one, "keep", shown=both).status_code == 200


@pytest.mark.parametrize("by_hand", [False, True])
def test_a_next_visit_that_is_left_out_ends_no_other(world, two_days, by_hand):
    """Only the line's own answer counts then, also what the page sends of the other one."""
    one, two = two_days
    if by_hand:
        world.answer(one, "drop", shown=None)
    before = mark_of(world.get(), one)
    first = mark_of(world.answer(two, "keep", shown=None).json(), one)
    world.answer(two, None)
    second = mark_of(world.answer(two, "keep", shown=None).json(), one)
    assert len({before, first, second}) == 3
    for seen in (before, first, second):
        left_out = world.answer(one, "drop", shown=seen)
        assert (left_out.status_code, choice_of(left_out.json(), two)) == (200, "keep")
        if not by_hand:  # taken back, so that the next one finds what the first did
            taken = world.answer(one, None, shown=mark_of(left_out.json(), one))
            assert taken.status_code == 200
    # but not over an answer of the line's own that nobody showed
    assert world.answer(one, "keep", shown=mark_of(world.get(), one)).status_code == 200
    assert world.answer(one, "drop", shown=second).status_code == 409


def test_a_next_visit_is_taken_back_whatever_became_of_the_other(world, two_days):
    one, two = two_days
    mine = mark_of(world.answer(one, "drop", shown=None).json(), one)
    world.answer(two, "keep", shown=None)
    taken = world.answer(one, None, shown=mine).json()
    assert (choice_of(taken, one), choice_of(taken, two)) == ("drop", "keep")  # it follows now
    assert mark_of(taken, one) not in (None, mine)
    taken = world.answer(two, None, shown=mark_of(taken, two)).json()
    assert (choice_of(taken, one), choice_of(taken, two)) == (None, None)
    assert world.answer(one, "keep", shown=None).status_code == 200
