"""A heard visit is drafted by the worker, in a job of its own. No model: a stand-in answers."""

import json
import logging
import threading
from dataclasses import replace

import pytest

from household_vault.config import load_settings
from household_vault.db import Store
from household_vault.reading import engines as reading_engines
from household_vault.reading.ollama import ModelError, ModelUnavailable
from household_vault.visits.job import TRIES
from household_vault.visits.store import Visits
from tests import visit_world
from tests.conftest import drop, everything_written
from tests.draft_answers import medicine
from tests.sound import mp4
from tests.visit_world import MORE, RECORDED, WORDS, Uploading, file_visit, give, ready, visit_of

listener = visit_world.listener  # the stand-in listener, a fixture here too


class Model:
    """Answers one test for the `tests` question and nothing for the others."""

    def __init__(self):
        self.asked: list[str] = []
        self.fail: Exception | None = None
        self.during = lambda: None

    def __call__(self, system, user, schema):
        self.asked.append(schema["title"])
        self.during()
        if self.fail:
            raise self.fail
        if schema["title"] == "tests":
            return {"found": [{"sentences": [1], "words": "zyxadrine"}]}
        return {"found": []}


@pytest.fixture
def model():
    return Model()


def _with(world, model):
    world.worker.engines = replace(world.worker.engines, ask=model)
    return world


@pytest.fixture
def world(make_world, model):
    return _with(ready(make_world()), model)


def _drafts(world):
    rows = world.store.conn.execute("select state from jobs where kind = 'draft' order by id")
    return [r[0] for r in rows.fetchall()]


def _words(visit):
    return [p["words"] for p in visit.draft.get("picks", [])]


def test_a_heard_visit_is_drafted_and_waits_to_be_checked(world, listener, model, caplog):
    with caplog.at_level(logging.DEBUG):
        item = file_visit(world)
    visit = visit_of(world, item)
    assert (visit.state, visit.draft["version"], _words(visit)) == ("to_check", 1, ["zyxadrine"])
    assert _drafts(world) == ["done"]
    assert len(model.asked) == 9
    assert "zyxadrine" not in caplog.text
    assert not any("zyxadrine" in e.detail for e in world.activity.entries())


def test_drafting_does_not_count_as_a_paper_on_its_way_in(world, listener, model):
    seen = []
    model.during = lambda: seen.append(world.worker.progress())
    file_visit(world)
    assert {(p.waiting, p.current, p.step) for p in seen} == {(0, None, "drafting")}


def test_an_empty_draft_is_still_to_be_checked(world, listener, model):
    listener.says(" ".join(f"w{n}" for n in range(20)))
    item = file_visit(world)
    assert visit_of(world, item).state == "to_check"


def test_a_recording_with_no_visit_is_not_drafted(world, listener, model):
    listener.says("hello")
    file_visit(world)
    assert _drafts(world) == [] and model.asked == []


def _rounds(world, count):
    for _ in range(count):
        world.clock.advance(seconds=601)
        world.drain()


def test_a_model_that_is_off_is_waited_for_and_uses_up_no_tries(world, listener, model):
    model.fail = ModelUnavailable("Ollama is not running")
    item = file_visit(world)
    _rounds(world, 3 * TRIES)
    visit = visit_of(world, item)
    assert (visit.state, visit.trouble, visit.draft) == ("drafting", None, {})
    assert _drafts(world) == ["queued"]
    model.fail = ModelError("the model took too long")  # the tries are all still there
    _rounds(world, TRIES - 2)
    assert visit_of(world, item).state == "drafting"
    model.fail = None
    _rounds(world, 1)
    assert (visit_of(world, item).state, visit_of(world, item).trouble) == ("to_check", None)


def test_a_model_that_never_answers_leaves_the_visit_to_be_read(world, listener, model):
    model.fail = ModelError("the model took too long")
    item = file_visit(world)
    _rounds(world, 3 * TRIES)
    visit = visit_of(world, item)
    assert (visit.state, visit.trouble, _drafts(world)) == ("to_check", "no_answer", ["done"])
    assert len(visit.draft["failed"]) == 9
    assert len(model.asked) == 2 * TRIES  # two questions a run, then it is left


def test_one_question_that_always_times_out_does_not_hold_the_draft(world, listener, model):
    def during():
        if model.asked[-1] == "findings":
            raise ModelError("the model took too long")

    model.during = during
    item = file_visit(world)
    visit = visit_of(world, item)
    assert (visit.state, visit.trouble, visit.draft["failed"]) == ("to_check", None, ["findings"])
    assert _words(visit) == ["zyxadrine"] and len(model.asked) == 9


def test_an_error_of_the_drafts_own_ends_with_the_visit_to_be_read(world, listener, model, caplog):
    model.fail = KeyError("zyxadrine was said")
    item = file_visit(world)
    _rounds(world, 3 * TRIES)
    visit = visit_of(world, item)
    assert (visit.state, visit.trouble, _drafts(world)) == ("to_check", "draft_failed", ["done"])
    assert len(visit.draft["failed"]) == 9
    assert "zyxadrine" not in caplog.text


def test_an_answer_that_never_fits_leaves_the_field_empty_and_counted(world, listener):
    def ask(system, user, schema):
        raise ValueError("not JSON")

    item = file_visit(_with(world, ask))
    visit = visit_of(world, item)
    assert visit.state == "to_check" and len(visit.draft["failed"]) == 9


def test_an_app_stopped_while_it_drafts_drafts_again_at_the_next_start(make_world, listener, model):
    world = _with(ready(make_world()), model)
    drop(world.vault, "visit.m4a", mp4(b"M4A ", created=RECORDED))
    world.drain()
    (item,) = world.store.items(["asked"])
    world.actions.answer(item.id, "person", "p1")
    stop = threading.Event()
    model.during = stop.set
    world.worker.drain(stop=stop)
    item = world.store.item(item.id)
    assert visit_of(world, item).state == "drafting" and len(model.asked) == 1
    assert _drafts(world) == ["queued"]

    again = _with(ready(make_world()), Model())
    again.worker.start_up()
    again.drain()
    assert visit_of(again, item).state == "to_check"


def test_an_app_killed_while_it_drafts_has_one_job_again(world, listener, model):
    item = file_visit(world)
    Visits(world.store).save(replace(visit_of(world, item), state="drafting", draft={}))
    world.store.enqueue(item.id, "draft")
    world.store.claim_next(world.clock())
    world.worker.start_up()
    world.worker.start_up()
    assert _drafts(world).count("queued") == 1
    world.drain()
    assert visit_of(world, item).state == "to_check"


def test_a_visit_heard_before_there_were_drafts_gets_one_at_a_start(world, listener, model):
    item = file_visit(world)
    Visits(world.store).save(replace(visit_of(world, item), state="drafting", draft={}))
    world.store.conn.execute("delete from jobs where kind = 'draft'")
    world.worker.start_up()
    world.drain()
    assert visit_of(world, item).state == "to_check"


def test_with_no_model_at_all_the_visit_waits(make_world, listener):
    world = ready(make_world())
    item = file_visit(world)
    assert visit_of(world, item).state == "drafting" and _drafts(world) == ["done"]


def test_a_card_that_is_uploaded_goes_first(make_world, listener, model):
    cards = Uploading()
    world = _with(ready(make_world(cards=cards)), model)
    model.during = lambda: setattr(cards, "reading", True)
    item = file_visit(world)
    assert visit_of(world, item).state == "drafting" and len(model.asked) == 1
    cards.reading, model.during = False, lambda: None
    world.clock.advance(seconds=6)
    world.drain()
    assert visit_of(world, item).state == "to_check"


def test_a_recording_removed_while_it_is_drafted_leaves_nothing(world, listener, model):
    drop(world.vault, "visit.m4a", mp4(b"M4A ", created=RECORDED))
    world.drain()
    (item,) = world.store.items(["asked"])
    world.actions.answer(item.id, "person", "p1")

    def remove():
        if len(model.asked) == 2:
            world.filer.remove(world.store.item(item.id).document_id)

    model.during = remove
    world.drain()
    assert len(model.asked) == 2
    assert world.store.conn.execute("select count(*) from visits").fetchone()[0] == 0
    assert _drafts(world) == ["done"]
    assert b"zyxadrine" not in everything_written(world)


def test_a_visit_heard_again_while_it_is_drafted_is_not_given_the_old_draft(world, listener, model):
    drop(world.vault, "visit.m4a", mp4(b"M4A ", created=RECORDED))
    world.drain()
    (item,) = world.store.items(["asked"])
    world.actions.answer(item.id, "person", "p1")

    def hear_again():
        if len(model.asked) == 9:  # the last question: nothing is left to stop it early
            visits = Visits(world.store)
            visit = visit_of(world, world.store.item(item.id))
            listener.says(MORE, WORDS)
            visits.save(replace(visit, state="waiting"))
            world.store.enqueue(item.id, "hear")

    model.during = hear_again
    world.drain()
    visit = visit_of(world, world.store.item(item.id))
    assert visit.state == "to_check" and len(model.asked) == 18
    assert _words(visit) == []  # "zyxadrine" is in sentence 2 now, and the answer says 1


def test_a_recording_moved_while_it_is_drafted_keeps_its_draft(world, listener, model):
    drop(world.vault, "visit.m4a", mp4(b"M4A ", created=RECORDED))
    world.drain()
    (item,) = world.store.items(["asked"])
    world.actions.answer(item.id, "person", "p1")

    def move():
        if len(model.asked) == 2:
            give(world, world.store.item(item.id).document_id, "p2")

    model.during = move
    world.drain()
    visit = visit_of(world, world.store.item(item.id))
    assert (visit.state, visit.owner, _words(visit)) == ("to_check", "p2", ["zyxadrine"])


def test_a_visit_heard_again_after_it_was_drafted_is_drafted_again(world, listener, model):
    item = file_visit(world)
    listener.says(MORE, WORDS)
    Visits(world.store).save(replace(visit_of(world, item), state="waiting"))
    world.worker.start_up()
    world.drain()
    visit = visit_of(world, item)
    assert visit.state == "to_check" and _words(visit) == []  # the word is in sentence 2 now
    assert _drafts(world) == ["done", "done"]


def test_the_draft_model_is_a_setting_and_is_asked_for_json(monkeypatch):
    sent = []

    def chat_json(self, model, system, user, images, schema, prefill_think, options=None):
        sent.append((model, images, prefill_think, options))
        return json.dumps({"found": []})

    monkeypatch.setattr(reading_engines.OllamaClient, "chat_json", chat_json)
    monkeypatch.setattr(reading_engines, "AppleVisionOcr", lambda: None)  # Linux has no ocrmac
    settings = load_settings(env={"VAULT_DRAFT_MODEL": "some-model:4b"})
    assert settings.draft_model == "some-model:4b"
    ask = reading_engines.make_engines(settings.model_copy(update={"reader": "mac"})).ask
    assert ask("system", "user", {}) == {"found": []}
    assert sent == [("some-model:4b", [], False, {"num_predict": 3000})]


def test_the_listener_gets_the_room_of_both_models(monkeypatch):
    unloaded = []
    client = reading_engines.OllamaClient
    monkeypatch.setattr(client, "unload", lambda self, model: unloaded.append(model))
    monkeypatch.setattr(client, "tags", lambda self, timeout_s=None: {"qwen3-vl:4b": ""})
    monkeypatch.setattr(reading_engines, "AppleVisionOcr", lambda: None)
    settings = load_settings(env={"VAULT_DRAFT_MODEL": "draft:4b"})
    reading_engines.make_engines(settings.model_copy(update={"reader": "mac"})).make_room()
    assert unloaded == ["qwen3-vl:4b", "draft:4b"]


def test_a_visit_is_never_saved_as_drafting_without_its_job(world, listener, model, monkeypatch):
    enqueue = Store.enqueue

    def broken(self, item_id, kind, *args, **kwargs):
        if kind == "draft":
            raise RuntimeError("disk full")
        return enqueue(self, item_id, kind, *args, **kwargs)

    monkeypatch.setattr(Store, "enqueue", broken)
    item = file_visit(world)
    assert (visit_of(world, item).state, _drafts(world)) == ("waiting", [])


def test_a_question_is_given_three_minutes(monkeypatch):
    limits = []

    def chat_json(self, *args, **kwargs):
        limits.append(self._http.timeout.read)
        return json.dumps({"found": []})

    monkeypatch.setattr(reading_engines.OllamaClient, "chat_json", chat_json)
    monkeypatch.setattr(reading_engines, "AppleVisionOcr", lambda: None)
    settings = load_settings(env={})
    ask = reading_engines.make_engines(settings.model_copy(update={"reader": "mac"})).ask
    ask("system", "user", {})
    assert limits == [180.0]


def _silent_on(model, *fields):
    def during():
        if model.asked[-1] in fields:
            raise ModelError("the model took too long")

    model.during = during


def test_a_silent_medicines_question_ends_the_run_and_is_tried_again(world, listener, model):
    _silent_on(model, "medicines")
    item = file_visit(world)
    assert visit_of(world, item).state == "drafting" and len(model.asked) == 3
    model.during = lambda: None
    _rounds(world, 1)
    visit = visit_of(world, item)
    assert (visit.state, visit.trouble, visit.draft["failed"]) == ("to_check", None, [])


def test_silent_runs_and_errors_are_counted_apart(world, listener, model):
    model.fail = ModelError("the model took too long")
    item = file_visit(world)
    _rounds(world, TRIES - 2)  # seven silent runs
    model.fail = KeyError("something else")
    _rounds(world, TRIES - 1)  # seven errors
    assert visit_of(world, item).state == "drafting"
    _rounds(world, 1)
    visit = visit_of(world, item)
    assert (visit.state, visit.trouble) == ("to_check", "draft_failed")


def test_the_last_partial_draft_is_kept_when_the_visit_is_given_up(world, listener, model):
    _silent_on(model, "medicines")
    item = file_visit(world)
    model.during = lambda: None
    model.fail = KeyError("something else")
    _rounds(world, 3 * TRIES)
    visit = visit_of(world, item)
    assert (visit.state, visit.trouble) == ("to_check", "draft_failed")
    assert visit.draft["failed"][0] == "medicines" and "reason" not in visit.draft["failed"]


def test_a_visit_heard_again_starts_its_counts_again(world, listener, model):
    model.fail = ModelError("the model took too long")
    item = file_visit(world)
    visit = visit_of(world, item)
    assert visit.draft["no_answer"] == 1
    Visits(world.store).save(replace(visit, state="waiting"))
    world.store.enqueue(item.id, "hear")
    world.drain()
    _rounds(world, 1)  # the draft job that waited is the one that reads them
    assert visit_of(world, item).draft["no_answer"] == 1


def test_a_visit_heard_again_has_one_draft_job(world, listener, model):
    model.fail = ModelError("the model took too long")
    item = file_visit(world)
    Visits(world.store).save(replace(visit_of(world, item), state="waiting"))
    world.store.enqueue(item.id, "hear")
    world.drain()
    assert _drafts(world).count("queued") == 1


def _with_medicine(model, lines_of_failure):
    def ask(system, user, schema):
        model.asked.append(schema["title"])
        if schema["title"] in lines_of_failure:
            raise ModelError("the model took too long")
        if schema["title"] == "medicines":
            return {"found": [medicine("zyxadrine", 1)]}
        return {"found": []}

    return ask


def test_a_partial_draft_with_medicines_is_not_replaced_by_one_without(world, listener, model):
    failing = ["tests", "next_visit"]  # the first run has its medicines by then
    world.worker.engines = replace(world.worker.engines, ask=_with_medicine(model, failing))
    listener.says("zyxadrine " + " ".join(f"w{n}" for n in range(20)))
    item = file_visit(world)
    assert visit_of(world, item).draft["partial"]["medicines"]
    failing[:] = ["reason", "findings"]  # every later run ends before them
    _rounds(world, 3 * TRIES)
    visit = visit_of(world, item)
    assert (visit.state, visit.trouble) == ("to_check", "no_answer")
    assert [x["name"] for x in visit.draft["medicines"]] == ["zyxadrine"]


def test_a_recording_that_cannot_be_heard_again_holds_no_draft(world, listener, model):
    model.fail = ModelError("the model took too long")
    item = file_visit(world)
    visit = visit_of(world, item)
    assert visit.draft
    recording = world.store.document(visit.recording)
    world.vault.unlink(recording.rel_path)
    Visits(world.store).save(replace(visit, state="waiting"))
    world.store.enqueue(item.id, "hear")
    _rounds(world, 3 * TRIES)
    visit = visit_of(world, item)
    assert (visit.state, visit.draft) == ("failed", {})
