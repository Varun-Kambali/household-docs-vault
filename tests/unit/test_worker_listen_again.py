"""The second listen of a drafted visit (ADR 0045): a stand-in listens, with the names of the
owner's medicines, to the stretches in which another name was heard. The people are made up."""

import json
import logging
import threading
import time
from dataclasses import replace
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from household_vault.config import load_settings
from household_vault.doctypes import DocType
from household_vault.reading import engines as reading_engines
from household_vault.reading import ollama
from household_vault.visits import hear as hearing
from household_vault.visits.hear import Sentence
from household_vault.visits.job import stretches_to_hear
from household_vault.visits.store import Visits
from tests import visit_world
from tests.conftest import drop, everything_written, item_id, row
from tests.draft_answers import medicine
from tests.sound import mp4
from tests.visit_world import MORE, RECORDED, Uploading, file_visit, give, ready, visit_of

listener = visit_world.listener  # the stand-in listener, a fixture here too

SAID = "take the telmar tablet at night after food and come back in two weeks for a test please"
AGAIN = "take the Telma tablet at night, and Quorvex"


class Model:
    """Finds one medicine, Telmar in the first sentence."""

    def __init__(self):
        self.asked: list[str] = []
        self.name = "telmar"
        self.during = lambda: None

    def __call__(self, system, user, schema):
        self.asked.append(schema["title"])
        self.during()
        if schema["title"] == "medicines":
            return {"found": [medicine(self.name, 1)]}
        return {"found": []}


@pytest.fixture
def model():
    return Model()


@pytest.fixture
def cards():
    return Uploading()


@pytest.fixture
def world(make_world, model, cards, listener):
    listener.says(SAID, MORE)
    listener.says_again(AGAIN)
    built = ready(make_world(cards=cards))
    built.worker.engines = replace(built.worker.engines, ask=model)
    return built


def owns(world, *names, owner="p1", doc_id="rx", day=date(2026, 9, 1)):
    """A prescription of the person with these medicines."""
    fields = {"medicines": [{"name": name, "dose": "40 mg"} for name in names]}
    world.store.add_document(
        row(
            doc_id,
            item_id=item_id(world.store),
            doc_type=DocType.prescription,
            area="medical",
            owner=owner,
            fields=fields,
            doc_date=day,
        ),
        [(owner, "owner")],
        (),
    )


def asked_again(listener):
    return [request for _, request in listener.heard() if request["between"] is not None]


def when_listening_again(monkeypatch, act):
    """Do `act` as the second listen begins."""
    real = hearing.hear

    def hear(sound, names=(), between=None, **more):
        if between is not None:
            act()
        return real(sound, names, between, **more)

    monkeypatch.setattr(hearing, "hear", hear)


def test_the_stretch_of_an_odd_name_is_heard_again_with_the_persons_names(world, listener):
    owns(world, "Telma")
    item = file_visit(world)
    (request,) = asked_again(listener)
    assert (request["names"], request["between"]) == (["Telma"], [[0.0, 3.0]])
    visit = visit_of(world, item)
    assert (visit.state, visit.trouble) == ("to_check", None)
    assert visit.draft["again"] == [{"from": 0.0, "to": 3.0, "words": AGAIN}]
    # what the second listen did not hear, or how loud it found the room, is not the visit's
    assert (visit.noisy, visit.left_out) == (True, [(8.5, 10.0)])


def test_its_words_reach_no_sentence_log_or_activity_row(world, listener, caplog):
    owns(world, "Telma")
    with caplog.at_level(logging.DEBUG):
        item = file_visit(world)
    visit = visit_of(world, item)
    assert "Quorvex" not in " ".join(s.text for s in Visits(world.store).sentences(visit.id))
    assert "Quorvex" not in caplog.text
    assert not any("Quorvex" in e.detail for e in world.activity.entries())


def test_a_card_number_in_them_is_masked(world, listener):
    owns(world, "Telma")
    listener.says_again("Telma, and my card is 4111 1111 1111 1111.")
    (kept,) = visit_of(world, file_visit(world)).draft["again"]
    assert "4111 1111" not in kept["words"] and "Telma" in kept["words"]


@pytest.mark.parametrize("why", ["their own name", "no names", "another's names", "no medicine"])
def test_there_is_no_second_listen_without_a_reason(world, listener, model, why):
    if why == "their own name":
        owns(world, "Telmar", "Telma")
    elif why == "another's names":
        owns(world, "Telma", owner="p2")
    elif why == "no medicine":
        owns(world, "Telma")
        model.name = "nothing that is said"
    item = file_visit(world)
    assert asked_again(listener) == []
    visit = visit_of(world, item)
    assert visit.state == "to_check" and "again" not in visit.draft


def test_nor_of_a_draft_that_is_not_whole(world, listener, model):
    owns(world, "Telma")

    def fail_one(system, user, schema):
        if schema["title"] == "reason":
            return {"found": "nonsense"}
        return model(system, user, schema)

    world.worker.engines = replace(world.worker.engines, ask=fail_one)
    visit = visit_of(world, file_visit(world))
    assert visit.state == "to_check" and visit.draft["failed"] == ["reason"]
    assert asked_again(listener) == []


def test_the_newest_twelve_names_are_given_each_once_without_a_strength(world, listener):
    owns(world, *(f"Brand{n}" for n in "abcdefghij"), "Telma", doc_id="old", day=date(2026, 3, 1))
    owns(world, "Zentel 400", "TELMA", "Crocin", doc_id="new")
    file_visit(world)
    (request,) = asked_again(listener)
    names = request["names"]
    assert len(names) == 12 and names[:3] == ["Zentel", "TELMA", "Crocin"]
    assert "Telma" not in names


def test_the_drafting_model_leaves_before_the_speech_model_comes(world, listener, model):
    owns(world, "Telma")
    calls = []
    room = lambda: not calls.append((len(model.asked), len(listener.heard())))  # noqa: E731
    world.worker.engines = replace(world.worker.engines, make_room=room)
    file_visit(world)
    # before the first listen, and after the last question and before the second one
    assert calls == [(0, 0), (9, 1)] and len(listener.heard()) == 2


@pytest.mark.parametrize(("mode", "kind"), [("crash", "HearingFailed"), ("hang", "HearingFailed")])
def test_a_second_listen_that_fails_holds_nothing_up(
    world, listener, monkeypatch, caplog, mode, kind
):
    owns(world, "Telma")
    listener.says_again(mode=mode)
    when_listening_again(
        monkeypatch, lambda: monkeypatch.setattr(hearing, "time_limit", lambda seconds: 0.5)
    )
    with caplog.at_level(logging.DEBUG):
        item = file_visit(world)
    visit = visit_of(world, item)
    assert (visit.state, visit.trouble, "again" in visit.draft) == ("to_check", None, False)
    lines = [r.getMessage() for r in caplog.records if "second listen" in r.getMessage()]
    assert lines == [f"second listen of item {item.id} failed: {kind}"]
    assert "telma" not in caplog.text.lower()


def test_an_error_of_its_own_holds_nothing_up_either(world, listener, monkeypatch, caplog):
    owns(world, "Telma")

    def broken():
        raise OSError("telma")

    when_listening_again(monkeypatch, broken)
    visit = visit_of(world, file_visit(world))
    assert visit.state == "to_check" and "again" not in visit.draft
    assert "OSError" in caplog.text and "telma" not in caplog.text.lower()


def test_without_a_listener_there_is_none_and_no_wait(world, listener, model, monkeypatch, caplog):
    owns(world, "Telma")
    model.during = lambda: monkeypatch.setattr(hearing, "program", lambda: None)
    visit = visit_of(world, file_visit(world))
    assert visit.state == "to_check" and asked_again(listener) == []
    assert "second listen" not in caplog.text


@pytest.mark.parametrize("when", ["before", "while"])
def test_a_card_goes_first_and_the_visit_goes_on_without_it(
    world, listener, model, cards, monkeypatch, when
):
    owns(world, "Telma")
    arrive = lambda: setattr(cards, "reading", True)  # noqa: E731
    if when == "before":
        model.during = lambda: len(model.asked) == 9 and arrive()
    else:
        when_listening_again(monkeypatch, arrive)
    visit = visit_of(world, file_visit(world))
    assert visit.state == "to_check" and "again" not in visit.draft
    assert asked_again(listener) == []


def test_an_app_stopped_while_it_listens_again_comes_back_to_it(
    world, make_world, listener, model, monkeypatch
):
    owns(world, "Telma")
    drop(world.vault, "visit.m4a", mp4(b"M4A ", created=RECORDED))
    world.drain()
    (item,) = world.store.items(["asked"])
    world.actions.answer(item.id, "person", "p1")
    stop = threading.Event()
    with monkeypatch.context() as patched:
        when_listening_again(patched, stop.set)
        world.worker.drain(stop=stop)
    item = world.store.item(item.id)
    assert visit_of(world, item).state == "drafting" and asked_again(listener) == []

    again = ready(make_world())
    again.worker.engines = replace(again.worker.engines, ask=Model())
    again.worker.start_up()
    again.drain()
    visit = visit_of(again, item)
    assert visit.state == "to_check" and visit.draft["again"]


@pytest.mark.parametrize("since", ["removed", "heard again"])
def test_nothing_is_written_of_a_visit_that_is_no_longer_wanted(
    world, listener, monkeypatch, since
):
    owns(world, "Telma")
    drop(world.vault, "visit.m4a", mp4(b"M4A ", created=RECORDED))
    world.drain()
    (item,) = world.store.items(["asked"])
    world.actions.answer(item.id, "person", "p1")

    def act():
        visit = visit_of(world, world.store.item(item.id))
        if since == "removed":
            world.filer.remove(world.store.item(item.id).document_id)
        else:
            Visits(world.store).save(replace(visit, state="waiting", draft={}))

    when_listening_again(monkeypatch, act)
    world.drain()
    assert b"Quorvex" not in everything_written(world)
    if since == "removed":
        assert world.store.conn.execute("select count(*) from visits").fetchone()[0] == 0
    else:
        visit = visit_of(world, world.store.item(item.id))
        assert (visit.state, visit.draft) == ("waiting", {})


def test_the_words_go_with_the_recording(world, listener):
    owns(world, "Telma")
    item = file_visit(world)
    assert b"Quorvex" in everything_written(world)
    world.filer.remove(item.document_id)
    left = world.store.conn.execute("select draft, answers from visits").fetchall()
    assert not any("Quorvex" in f"{r[0]}{r[1]}" for r in left)


def test_and_with_it_from_a_confirmed_visit(world, listener):
    owns(world, "Telma")
    item = file_visit(world)
    visits = Visits(world.store)
    visits.save(replace(visit_of(world, item), state="confirmed"))
    world.filer.remove(item.document_id)
    (left,) = world.store.conn.execute("select draft from visits").fetchall()
    assert left[0] == "{}"


def said(*texts_at):
    return [Sentence(n, start, end, "word", True) for n, (start, end) in enumerate(texts_at, 1)]


def found(*sentences):
    from household_vault.visits.draft import SpokenMedicine

    return SpokenMedicine("x", (), None, None, "new", "new", sentences)


def test_stretches_are_two_seconds_wider_joined_and_in_order():
    sentences = said((1.0, 2.0), (30.0, 31.0), (6.0, 7.0), (50.0, 51.0))
    spans = stretches_to_hear([found(2, 3), found(1)], sentences)
    assert spans == [(0.0, 9.0), (28.0, 33.0)]


def test_at_most_eight_stretches_the_first_of_the_visit():
    sentences = said(*((n * 10.0, n * 10.0 + 1) for n in range(1, 11)))
    spans = stretches_to_hear([found(*range(10, 0, -1))], sentences)
    assert len(spans) == 8 and spans[0] == (8.0, 13.0) and spans[-1] == (78.0, 83.0)


def filed_but_not_drafted(world):
    drop(world.vault, "visit.m4a", mp4(b"M4A ", created=RECORDED))
    world.drain()
    (item,) = world.store.items(["asked"])
    world.actions.answer(item.id, "person", "p1")
    return item


def give_away(world, item):
    give(world, world.store.item(item.id).document_id, "p2")


def both_own(world):
    owns(world, "Telma")
    owns(world, "Glycomet", owner="p2", doc_id="hers")


def test_given_away_while_the_draft_is_made_the_new_owners_names_are_sent(world, listener, model):
    both_own(world)
    item = filed_but_not_drafted(world)
    model.during = lambda: len(model.asked) == 2 and give_away(world, item)
    world.drain()
    (request,) = asked_again(listener)
    assert request["names"] == ["Glycomet"]
    visit = visit_of(world, world.store.item(item.id))
    assert (visit.owner, visit.draft["again_for"]) == ("p2", "p2")


def test_given_away_while_it_listens_nothing_is_kept(world, listener, monkeypatch):
    both_own(world)
    item = filed_but_not_drafted(world)
    real = hearing.hear

    def hear(sound, names=(), between=None, **more):
        heard = real(sound, names, between, **more)
        if between is not None:  # the recording is given away as the listener ends
            give_away(world, item)
        return heard

    monkeypatch.setattr(hearing, "hear", hear)
    world.drain()
    visit = visit_of(world, world.store.item(item.id))
    assert (visit.state, visit.owner) == ("to_check", "p2")
    assert not {"again", "again_for"} & set(visit.draft)


def test_given_away_when_the_draft_is_ready_the_words_go(world):
    both_own(world)
    item = file_visit(world)
    assert visit_of(world, item).draft["again_for"] == "p1"
    give_away(world, item)
    visit = visit_of(world, world.store.item(item.id))
    assert visit.owner == "p2" and not {"again", "again_for"} & set(visit.draft)
    assert visit.draft["medicines"]  # the draft itself stays
    world.store.empty_log()
    assert b"Quorvex" not in everything_written(world)


class Ollama(BaseHTTPRequestHandler):
    """Answers what is asked when a model is to leave the memory: `status`, after `wait`."""

    status, wait = 200, 0.0

    def do_GET(self):
        self._answer(200, {"models": [{"name": "qwen3-vl:4b-instruct"}, {"name": "qwen3:4b"}]})

    def do_POST(self):
        self.rfile.read(int(self.headers["content-length"]))
        time.sleep(self.wait)
        self._answer(self.status, {})

    def _answer(self, status, data):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


@pytest.mark.parametrize("answer", ["in time", "too late", "refused", "an error"])
def test_the_speech_model_comes_only_when_the_other_has_left(world, listener, monkeypatch, answer):
    owns(world, "Telma")
    handler = type("Answer", (Ollama,), {})
    handler.status = 500 if answer == "an error" else 200
    handler.wait = 0.5 if answer == "too late" else 0.0
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_port}"
    if answer == "refused":
        server.shutdown()
        server.server_close()
    monkeypatch.setattr(ollama, "UNLOAD_SECONDS", 0.2)
    monkeypatch.setattr(reading_engines, "AppleVisionOcr", lambda: None)
    real = reading_engines.make_engines(
        load_settings(env={}).model_copy(update={"reader": "mac", "ollama_url": url})
    )
    world.worker.engines = replace(world.worker.engines, make_room=real.make_room)
    try:
        visit = visit_of(world, file_visit(world))
    finally:
        server.shutdown()
        server.server_close()
    assert (visit.state, visit.trouble) == ("to_check", None)
    assert len(asked_again(listener)) == ("again" in visit.draft) == (answer == "in time")
    assert len(listener.heard()) == 1 + (answer == "in time")  # the first listen goes on
