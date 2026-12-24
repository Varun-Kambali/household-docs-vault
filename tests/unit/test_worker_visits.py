"""A filed recording is heard by the worker. The real `hear` runs a small program that stands in
for the listener; only the sound conversion is replaced."""

import json
import logging
import os
import sys
import textwrap
import threading
import time
import wave
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path

import pytest

from household_vault.doctypes import DocType
from household_vault.retype import Retypes
from household_vault.visits import hear as hearing
from household_vault.visits.store import Visits
from household_vault.worker import HoldCards
from tests.conftest import drop, everything_written, fileable
from tests.sound import mp4

WORDS = "take the zyxadrine tablet at night after food and come back in two weeks for a test please"
MORE = "and bring the old reports with you"
RECORDED = datetime(2026, 11, 18, 10, 0, tzinfo=UTC)

_LISTENER = """
import json, os, sys, time
request = json.load(sys.stdin)
with open({calls!r}, "a") as out:
    out.write(json.dumps([os.getpid(), request]) + "\\n")
with open({mode!r}) as file:
    mode = file.read()
if mode == "hang":
    time.sleep(60)
if mode == "crash":
    sys.exit(139)
if mode == "not_set_up":
    print(json.dumps({{"error": "not_set_up"}}))
    sys.exit()
with open({lines!r}) as file:
    lines = json.load(file)
print(json.dumps({{"lines": lines, "noisy": True, "left_out": [[8.5, 10.0]]}}))
"""


class Listener:
    def __init__(self, folder: Path) -> None:
        self.calls, self.mode, self.lines = (folder / n for n in ("calls", "mode", "lines"))
        self.program = folder / "stand_in.py"
        text = _LISTENER.format(calls=str(self.calls), mode=str(self.mode), lines=str(self.lines))
        self.program.write_text(textwrap.dedent(text))
        self.answers("answer")
        self.says(WORDS, MORE)

    def answers(self, mode: str) -> None:
        self.mode.write_text(mode)

    def says(self, *texts: str, unsure: tuple[str, ...] = ()) -> None:
        lines = [{"start": n, "end": n + 1, "text": t} for n, t in enumerate(texts)]
        lines += [
            {"start": 50 + n, "end": 51 + n, "text": t, "unsure": True}
            for n, t in enumerate(unsure)
        ]
        self.lines.write_text(json.dumps(lines))

    def heard(self) -> list[tuple[int, dict]]:
        if not self.calls.exists():
            return []
        return [tuple(json.loads(x)) for x in self.calls.read_text().splitlines()]


@pytest.fixture
def listener(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Listener:
    folder = tmp_path / "listener"
    folder.mkdir()
    stand_in = Listener(folder)

    def convert(source: Path, target: Path) -> None:
        if not source.read_bytes():
            raise hearing.HearingFailed("cannot_open")
        with wave.open(str(target), "wb") as out:
            out.setnchannels(1)
            out.setsampwidth(2)
            out.setframerate(16_000)
            out.writeframes(bytes(32_000))

    monkeypatch.setattr(hearing, "convert", convert)
    monkeypatch.setattr(hearing, "program", lambda: stand_in.program)
    return stand_in


def _ready(world):
    world.worker.settings = world.worker.settings.model_copy(
        update={"listener_python": Path(sys.executable)}
    )
    return world


@pytest.fixture
def world(make_world):
    return _ready(make_world())


def _file(world, name="visit.m4a", owner="p1", created=RECORDED, sound=b"one"):
    """Drop a recording, say whose visit it was, and file it. Returns the filed item."""
    drop(world.vault, name, mp4(b"M4A ", created=created, sound=sound * 100))
    world.drain()
    (item,) = [i for i in world.store.items(["asked"]) if i.original_name == name]
    world.actions.answer(item.id, "person", owner)
    world.drain()
    return world.store.item(item.id)


def _give(world, doc_id, owner):
    retypes = Retypes(world.worker, world.filer, world.store, world.filer.household)
    retypes.move(doc_id, DocType.visit_recording, owner, {})


def _visit(world, item):
    return Visits(world.store).of_recording(item.document_id)


def _sentences(world, item):
    return [s.text for s in Visits(world.store).sentences(_visit(world, item).id)]


def _jobs(world):
    rows = world.store.conn.execute("select state from jobs where kind = 'hear' order by id")
    return [r[0] for r in rows.fetchall()]


def _lines(world):
    """What the activity log says about hearing, oldest first."""
    hearing_said = ("heard", "no_visit", "not_heard")
    return [(e.outcome, e.detail) for e in world.activity.entries() if e.outcome in hearing_said][
        ::-1
    ]


def test_a_filed_recording_is_heard(world, listener):
    item = _file(world)
    visit = _visit(world, item)
    assert (visit.state, visit.trouble, visit.owner) == ("drafting", None, "p1")
    assert (visit.noisy, visit.left_out) == (True, [(8.5, 10.0)])
    assert (visit.day, visit.day_known) == (RECORDED.astimezone().date(), True)
    assert _sentences(world, item) == [WORDS, MORE]
    ((_, request),) = listener.heard()
    assert request["names"] == []  # compared with the prescription later, so no word list
    assert _jobs(world) == ["done"]
    ((outcome, detail),) = _lines(world)
    assert outcome == "heard" and detail.startswith("Heard ")
    (day,) = world.activity.days()[0]
    assert day.filed == 1  # hearing a paper does not take it out of the day's filed count


def test_a_recording_with_no_day_of_its_own_says_the_day_is_a_guess(world, listener):
    item = _file(world, created=None)
    assert _visit(world, item).day_known is False


def test_the_original_is_not_changed_and_nothing_said_is_logged(world, listener, caplog):
    with caplog.at_level(logging.DEBUG):
        item = _file(world)
    doc = world.store.document(item.document_id)
    assert world.vault.sha256(doc.rel_path) == doc.sha256
    assert "zyxadrine" not in caplog.text
    assert not any("zyxadrine" in e.detail for e in world.activity.entries())
    logs = world.vault.root / "_system" / "log"
    assert not any("zyxadrine" in p.read_text() for p in logs.rglob("*.csv"))
    assert b"zyxadrine" in everything_written(world)  # the database alone holds it


@pytest.mark.parametrize(("count", "state"), [(19, "no_visit"), (20, "drafting")])
def test_fewer_than_twenty_heard_words_is_no_visit(world, listener, count, state):  # S8
    listener.says(" ".join(f"w{n}" for n in range(count)), unsure=(WORDS,))
    item = _file(world)
    assert _visit(world, item).state == state
    assert len(_sentences(world, item)) == 2  # kept, so Keep loses nothing
    assert [o for o, _ in _lines(world)] == ["no_visit" if count < 20 else "heard"]


def test_one_recording_is_heard_at_a_time_and_papers_between_are_filed(world, listener):  # S12
    drop(world.vault, "a.m4a", mp4(b"M4A ", created=RECORDED, sound=b"a" * 100))
    drop(world.vault, "c.m4a", mp4(b"M4A ", created=RECORDED, sound=b"c" * 100))
    world.drain()
    for item in world.store.items(["asked"]):
        world.actions.answer(item.id, "person", "p1")
    drop(world.vault, "b.pdf", fileable(DocType.tax_invoice).data)
    world.drain()
    assert len(world.store.items(["filed"])) == 3
    assert _jobs(world) == ["done", "done"]
    assert len(listener.heard()) == 2


def test_hearing_does_not_count_as_a_paper_on_its_way_in(world, listener):
    seen = []
    real = hearing.hear

    def watch(*args, **kwargs):
        progress = world.worker.progress()
        seen.append((progress.waiting, progress.current, progress.step))
        return real(*args, **kwargs)

    hearing.hear = watch
    try:
        _file(world)
    finally:
        hearing.hear = real
    assert seen == [(0, None, "hearing")]


def _stop_while_hearing(world, listener):
    listener.answers("hang")
    drop(world.vault, "visit.m4a", mp4(b"M4A ", created=RECORDED))
    world.drain()
    (item,) = world.store.items(["asked"])
    world.actions.answer(item.id, "person", "p1")
    stop = threading.Event()
    thread = threading.Thread(target=world.worker.drain, kwargs={"stop": stop})
    thread.start()
    _until(lambda: listener.heard())
    return world.store.item(item.id), stop, thread


def _until(what) -> None:
    deadline = time.monotonic() + 20
    while not what():
        assert time.monotonic() < deadline
        time.sleep(0.02)


def _alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    return True


def test_stopping_the_app_ends_the_listener_and_the_visit_is_heard_again(  # S10
    make_world, listener
):
    world = _ready(make_world())
    item, stop, thread = _stop_while_hearing(world, listener)
    assert _visit(world, item).state == "hearing"
    began = time.monotonic()
    stop.set()
    thread.join(timeout=10)
    assert not thread.is_alive() and time.monotonic() - began < 5
    ((pid, _),) = listener.heard()
    assert not _alive(pid)
    assert _visit(world, item).state == "waiting"
    assert _lines(world) == []

    listener.answers("answer")
    again = _ready(make_world())  # the app at its next start
    again.worker.start_up()
    again.drain()
    assert _visit(again, item).state == "drafting"
    assert _sentences(again, item) == [WORDS, MORE]
    assert _jobs(again) == ["done"]


def test_an_app_killed_while_it_hears_leaves_one_transcript(world, listener, now):  # S10
    item = _file(world)
    visits = Visits(world.store)
    visit = _visit(world, item)
    visits.save(replace(visit, state="hearing"))  # as a kill would leave it
    world.store.enqueue(item.id, "hear")
    world.store.claim_next(world.clock())
    world.worker.start_up()
    world.drain()
    assert _visit(world, item).id == visit.id
    assert _visit(world, item).state == "drafting"
    assert _sentences(world, item) == [WORDS, MORE]


def test_hearing_again_replaces_the_sentences_and_keeps_the_visit(world, listener):
    item = _file(world)
    visit = _visit(world, item)
    listener.says(MORE, WORDS)
    Visits(world.store).save(replace(visit, state="waiting"))
    world.worker.start_up()
    world.drain()
    assert _visit(world, item).id == visit.id
    assert _sentences(world, item) == [MORE, WORDS]


@pytest.mark.parametrize("state", ["drafting", "to_check", "confirmed", "no_visit", "failed"])
def test_a_visit_that_was_heard_is_not_heard_again_at_a_start(world, listener, state):
    item = _file(world)
    Visits(world.store).save(replace(_visit(world, item), state=state))
    world.worker.start_up()
    world.drain()
    assert len(listener.heard()) == 1
    assert _visit(world, item).state == state


def test_a_listener_that_is_not_set_up_is_tried_again_at_the_next_start(
    make_world, listener, tmp_path
):
    world = make_world()
    nowhere = tmp_path / "no" / "python"  # `make listener-setup` has not been run
    world.worker.settings = world.worker.settings.model_copy(update={"listener_python": nowhere})
    item = _file(world)
    visit = _visit(world, item)
    assert (visit.state, visit.trouble) == ("waiting", "not_set_up")
    assert _jobs(world) == ["done"] and _lines(world) == []
    world.drain()
    assert _jobs(world) == ["done"]  # no retry loop
    _ready(world).worker.start_up()
    world.drain()
    visit = _visit(world, item)
    assert (visit.state, visit.trouble) == ("drafting", None)


def test_a_recording_filed_before_visits_is_heard(world, listener):
    item = _file(world)
    world.store.conn.execute("delete from visits")
    world.store.conn.execute("delete from jobs where kind = 'hear'")
    world.worker.start_up()
    world.drain()
    assert _visit(world, item).state == "drafting"


def test_a_recording_that_cannot_be_opened_says_so(world, listener, monkeypatch):
    def refuse(source, target):
        raise hearing.HearingFailed("cannot_open")

    monkeypatch.setattr(hearing, "convert", refuse)
    item = _file(world)
    visit = _visit(world, item)
    assert (visit.state, visit.trouble) == ("failed", "cannot_open")
    assert [o for o, _ in _lines(world)] == ["not_heard"]
    assert world.store.item(item.id).state == "filed"


def test_a_listener_that_is_ended_gets_one_more_go(world, listener):
    listener.answers("crash")  # ended for memory, or killed from outside
    item = _file(world)
    visit = _visit(world, item)
    assert (visit.state, visit.trouble) == ("waiting", "crashed")
    assert _lines(world) == []
    world.clock.advance(seconds=601)
    world.drain()
    visit = _visit(world, item)
    assert (visit.state, visit.trouble) == ("failed", "crashed")
    assert [o for o, _ in _lines(world)] == ["not_heard"]
    assert len(listener.heard()) == 2 and _jobs(world) == ["done"]


def test_a_visit_that_failed_and_is_tried_again_gets_its_one_more_go(world, listener):
    listener.answers("crash")
    item = _file(world)
    _wait_out(world, 1)
    assert _visit(world, item).state == "failed"

    Visits(world.store).save(replace(_visit(world, item), state="waiting"))  # "Try again"
    world.store.enqueue(item.id, "hear")
    world.drain()
    assert _visit(world, item).state == "waiting"
    listener.answers("answer")
    _wait_out(world, 1)
    assert _visit(world, item).state == "drafting"


def test_a_vault_that_is_away_is_waited_for(world, listener, tmp_path):
    listener.answers("not_set_up")
    item = _file(world)
    listener.answers("answer")
    world.worker.start_up()
    away = tmp_path / "away"
    world.vault.root.rename(away)
    world.worker.run_once()
    assert _visit(world, item).state == "waiting"
    assert _jobs(world)[-1] == "queued" and len(listener.heard()) == 1
    away.rename(world.vault.root)
    world.clock.advance(seconds=31)
    world.drain()
    assert _visit(world, item).state == "drafting"


def _waiting_recording(world, listener):
    """A filed recording that has not been heard, and its paper and bytes."""
    listener.answers("not_set_up")
    item = _file(world)
    listener.answers("answer")
    doc = world.store.document(item.document_id)
    return item, doc, world.vault.read_bytes(doc.rel_path)


def _wait_out(world, times: int) -> None:
    for _ in range(times):
        world.clock.advance(seconds=601)
        world.drain()


def test_other_sound_at_the_path_is_waited_for_not_heard(world, listener):
    item, doc, data = _waiting_recording(world, listener)
    world.vault.write_atomic(doc.rel_path, data[: len(data) // 2])  # half of it still opens
    world.worker.start_up()
    world.drain()
    assert _visit(world, item).state == "waiting"
    assert len(listener.heard()) == 1 and _lines(world) == []
    world.vault.write_atomic(doc.rel_path, data)
    _wait_out(world, 1)
    assert _visit(world, item).state == "drafting"


@pytest.mark.parametrize("how", ["gone", "changed"])
def test_a_file_that_stays_wrong_is_said_once_and_left(world, listener, how):
    item, doc, _ = _waiting_recording(world, listener)
    if how == "gone":
        world.vault.unlink(doc.rel_path)
    else:
        world.vault.write_atomic(doc.rel_path, b"something else")
    world.worker.start_up()
    world.drain()
    assert _visit(world, item).state == "waiting" and _lines(world) == []
    _wait_out(world, 10)
    visit = _visit(world, item)
    assert (visit.state, visit.trouble) == ("failed", "cannot_open")
    assert [o for o, _ in _lines(world)] == ["not_heard"]
    world.worker.start_up()
    _wait_out(world, 2)
    assert len(_lines(world)) == 1 and set(_jobs(world)) == {"done"}


def test_a_sound_that_could_not_be_made_is_tried_like_a_missing_file(world, listener, monkeypatch):
    item, _, _ = _waiting_recording(world, listener)
    good = hearing.convert
    full = [True]

    def convert(source, target):
        if full[0]:
            raise hearing.HearingFailed("not_made")  # a full disk, or past its time
        good(source, target)

    monkeypatch.setattr(hearing, "convert", convert)
    world.worker.start_up()
    world.drain()
    _wait_out(world, 3)  # more than the one go a listener that ends gets
    assert _visit(world, item).state == "waiting" and _lines(world) == []
    full[0] = False
    _wait_out(world, 1)
    assert _visit(world, item).state == "drafting"


def test_a_sound_that_is_never_made_is_said_once(world, listener, monkeypatch):
    item, _, _ = _waiting_recording(world, listener)

    def convert(source, target):
        raise hearing.HearingFailed("not_made")

    monkeypatch.setattr(hearing, "convert", convert)
    world.worker.start_up()
    world.drain()
    _wait_out(world, 10)
    visit = _visit(world, item)
    assert (visit.state, visit.trouble) == ("failed", "not_made")
    ((outcome, detail),) = _lines(world)
    assert outcome == "not_heard" and detail.endswith("it could not be finished")


def test_a_listener_that_ends_gets_its_one_more_go_whatever_went_wrong_before(world, listener):
    item, _, _ = _waiting_recording(world, listener)
    listener.answers("crash")
    real = world.vault.sha256
    first = []

    def sha256(rel):
        if not first:
            first.append(1)
            raise OSError("Drive did not answer")
        return real(rel)

    object.__setattr__(world.vault, "sha256", sha256)
    world.worker.start_up()
    world.drain()
    _wait_out(world, 1)  # the listener ends for the first time
    assert _visit(world, item).state == "waiting"
    listener.answers("answer")
    _wait_out(world, 1)
    visit = _visit(world, item)
    assert (visit.state, visit.trouble) == ("drafting", None)


def test_a_recording_moved_just_now_is_not_called_missing(world, listener):
    item, _, _ = _waiting_recording(world, listener)
    real = world.worker._vault_present
    moved = []

    def move_then_look():
        if not moved and world.worker._step == "hearing":
            moved.append(1)
            _give(world, item.document_id, "p2")  # the request thread, between two lines of run
        return real()

    world.worker._vault_present = move_then_look
    world.worker.start_up()
    world.drain()
    assert moved and _lines(world) == []
    _wait_out(world, 2)
    visit = _visit(world, world.store.item(item.id))
    assert (visit.state, visit.owner) == ("drafting", "p2")


def test_waiting_for_the_vault_is_not_a_try(world, listener, tmp_path):
    item, doc, data = _waiting_recording(world, listener)
    world.worker.start_up()
    away = tmp_path / "away"
    world.vault.root.rename(away)
    for _ in range(12):
        world.worker.run_once()
        world.clock.advance(seconds=601)
    away.rename(world.vault.root)
    world.vault.write_atomic(doc.rel_path, b"")  # back, and the file not all here yet
    _wait_out(world, 2)
    assert _visit(world, item).state == "waiting" and _jobs(world)[-1] == "queued"
    world.vault.write_atomic(doc.rel_path, data)
    _wait_out(world, 1)
    assert _visit(world, item).state == "drafting"


class _Uploading(HoldCards):
    reading = False

    def reading_now(self) -> bool:
        return self.reading


def test_a_card_upload_ends_the_listener_and_the_visit_is_heard_after(make_world, listener):
    world = _ready(make_world())
    cards = world.worker.cards = _Uploading()
    item, stop, thread = _stop_while_hearing(world, listener)
    cards.reading = True
    thread.join(timeout=10)
    assert not thread.is_alive() and not stop.is_set()
    ((pid, _),) = listener.heard()
    assert not _alive(pid)
    assert _visit(world, item).state == "waiting" and _jobs(world) == ["queued"]
    listener.answers("answer")
    for _ in range(12):  # a long upload: none starts, and no try is used
        world.clock.advance(seconds=601)
        world.worker.run_once()
    assert len(listener.heard()) == 1
    (tries,) = world.store.conn.execute("select attempts from jobs where kind = 'hear'").fetchone()
    assert tries == 0
    cards.reading = False
    _wait_out(world, 1)
    assert _visit(world, item).state == "drafting"


def test_the_page_model_is_put_down_before_the_listener_starts(world, listener):
    order = []
    world.worker.engines = replace(
        world.worker.engines, make_room=lambda: order.append(len(listener.heard()))
    )
    _file(world)
    assert order == [0] and len(listener.heard()) == 1


def test_a_recording_removed_as_the_scan_finds_it_is_skipped(world, listener, monkeypatch):
    item = _file(world)
    world.store.conn.execute("delete from visits")
    real = Visits.unstarted

    def and_then_it_goes(self):
        found = real(self)
        if found and world.store.document(item.document_id):
            world.filer.remove(item.document_id)
        return found

    monkeypatch.setattr(Visits, "unstarted", and_then_it_goes)
    world.worker.scan()
    assert world.store.conn.execute("select count(*) from visits").fetchone()[0] == 0


def test_a_file_that_does_not_open_because_it_is_not_all_here_is_tried_again(world, listener):
    listener.answers("not_set_up")
    item = _file(world)
    listener.answers("answer")
    doc = world.store.document(item.document_id)
    data = world.vault.read_bytes(doc.rel_path)
    world.vault.write_atomic(doc.rel_path, b"")  # part of a sync
    world.worker.start_up()
    world.drain()
    assert _visit(world, item).state == "waiting"
    world.vault.write_atomic(doc.rel_path, data)
    world.clock.advance(seconds=601)
    world.drain()
    assert _visit(world, item).state == "drafting"


def test_a_recording_removed_while_it_waits_is_not_heard(world, listener):
    listener.answers("not_set_up")
    item = _file(world)
    world.worker.start_up()
    world.filer.remove(item.document_id)
    world.drain()
    assert len(listener.heard()) == 1
    assert world.store.conn.execute("select count(*) from visits").fetchone()[0] == 0
    assert set(_jobs(world)) == {"done"}


@pytest.mark.parametrize("how", ["remove", "undo"])
def test_a_recording_that_goes_while_it_is_heard_ends_the_listener(make_world, listener, how):
    world = _ready(make_world())
    item, stop, thread = _stop_while_hearing(world, listener)
    getattr(world.filer, how)(item.document_id)
    thread.join(timeout=10)
    assert not thread.is_alive() and not stop.is_set()
    ((pid, _),) = listener.heard()
    assert not _alive(pid)
    for table in ("visits", "sentences"):
        assert world.store.conn.execute(f"select count(*) from {table}").fetchone()[0] == 0
    assert set(_jobs(world)) == {"done"} and _lines(world) == []


def test_an_undone_recording_that_is_filed_again_is_heard_again(world, listener):
    item = _file(world)
    first = _visit(world, item)
    world.filer.undo(item.document_id)
    assert world.store.conn.execute("select count(*) from visits").fetchone()[0] == 0
    world.store.requeue(item.id, "refile")
    world.drain()
    again = _visit(world, world.store.item(item.id))
    assert again.id != first.id and again.state == "drafting"
    assert len(listener.heard()) == 2


def test_a_recording_given_to_someone_else_keeps_its_visit(world, listener):
    item = _file(world)
    visit = _visit(world, item)
    _give(world, item.document_id, "p2")
    world.drain()
    moved = _visit(world, world.store.item(item.id))
    assert (moved.id, moved.owner, moved.state) == (visit.id, "p2", "drafting")
    assert len(listener.heard()) == 1


def test_a_recording_moved_while_it_is_heard_is_saved_for_its_new_owner(world, listener):
    real = hearing.hear

    def move_meanwhile(*args, **kwargs):
        heard = real(*args, **kwargs)
        (doc,) = world.store.documents_of_type(DocType.visit_recording)
        _give(world, doc.id, "p2")
        return heard

    hearing.hear = move_meanwhile
    try:
        item = _file(world)
    finally:
        hearing.hear = real
    visit = _visit(world, item)
    assert (visit.owner, visit.state) == ("p2", "drafting")
    assert len(listener.heard()) == 1
