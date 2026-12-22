"""When the list goes to Google: on a change, once a night, and with growing waits on failure."""

import logging
import threading
from datetime import date, datetime, timedelta

import pytest

from household_vault.gcal import sync
from household_vault.gcal.client import SendResult
from household_vault.gcal.config import GcalConfig, remove, save
from household_vault.reminders.compute import ReminderSettings, reminders
from tests.conftest import HOUSEHOLD, add_doc

NOON = datetime(2027, 1, 1, 12, 0).astimezone()
HOST = "mac.example.ts.net"
CONFIG = GcalConfig(
    "https://script.google.com/macros/s/AKfycbTESTTESTTESTTESTTEST_-0123/exec", "ab" * 32
)


class FakeClient:
    def __init__(self, *results: SendResult) -> None:
        self.results = list(results)
        self.sent: list[list] = []

    def send(self, events):
        self.sent.append(list(events))
        return self.results.pop(0) if self.results else SendResult("ok", added=len(events))


@pytest.fixture
def filed(store):
    add_doc(store, "d1", "vehicle_policy", {"insurer": "Tata AIG", "end_date": "2027-03-14"}, ["x"])
    return store


def tick(store, client, now=NOON, host=HOST):
    return sync.tick(store, HOUSEHOLD, client, now, link_host=host)


def key_of(store):
    (found,) = reminders(store, date(2027, 1, 1), ReminderSettings(horizon_days=365))
    return found.key


def test_the_list_is_sent_once_and_again_only_when_it_changes(filed):
    client = FakeClient()
    assert tick(filed, client) is True
    assert len(client.sent[0]) == 3
    assert tick(filed, client, NOON + timedelta(minutes=1)) is False
    add_doc(filed, "d2", "passport", {"expiry_date": "2027-11-14"}, ["x"])
    assert tick(filed, client, NOON + timedelta(minutes=2)) is True
    assert len(client.sent) == 2 and len(client.sent[1]) == 4


def test_it_is_sent_again_once_a_night_after_two(filed):
    client = FakeClient()
    tick(filed, client)
    night = datetime(2027, 1, 2, 1, 59).astimezone()
    assert tick(filed, client, night) is False
    assert tick(filed, client, night + timedelta(minutes=1)) is True
    assert tick(filed, client, night + timedelta(hours=3)) is False
    assert client.sent[0] == client.sent[1], "nothing changed here: the script compares them all"


def test_done_snooze_and_undo_each_change_the_list(filed):
    client = FakeClient()
    tick(filed, client)
    key = key_of(filed)
    filed.set_reminder_state(key, "done", None)
    assert tick(filed, client, NOON + timedelta(minutes=1)) is True
    assert client.sent[-1] == []
    filed.clear_reminder_state(key)
    assert tick(filed, client, NOON + timedelta(minutes=2)) is True
    assert len(client.sent[-1]) == 3
    filed.set_reminder_state(key, "snoozed", date(2027, 1, 20))
    assert tick(filed, client, NOON + timedelta(minutes=3)) is True
    assert client.sent[-1] == []


def test_a_failure_keeps_the_old_hash_and_waits_longer_each_time(filed):
    failed = SendResult("failed", problem="no connection")
    client = FakeClient(failed, failed, failed, failed, failed)
    now = NOON
    assert tick(filed, client, now) is True
    assert filed.setting("gcal_sent") is None
    for wait in (5, 30, 120, 360, 360):
        assert tick(filed, client, now + timedelta(minutes=wait, seconds=-1)) is False
        now += timedelta(minutes=wait)
        assert tick(filed, client, now) is True
    state = sync.status(filed, CONFIG)
    assert state.state == "ok" and state.last_ok == now and state.problem is None
    assert tick(filed, client, now + timedelta(minutes=1)) is False


@pytest.mark.parametrize("outcome", ["not_set_up", "refused"])
def test_a_failure_only_the_owner_can_fix_waits_six_hours_at_once(filed, outcome):
    client = FakeClient(SendResult(outcome, problem="wrong secret"))
    tick(filed, client)
    assert tick(filed, client, NOON + timedelta(hours=5, minutes=59)) is False
    assert tick(filed, client, NOON + timedelta(hours=6)) is True


def test_a_failure_is_tried_again_even_when_the_list_is_the_last_accepted_one(filed):
    # The Arca calendar was deleted and set up again: the list is the same, the calendar is empty.
    client = FakeClient()
    tick(filed, client)
    gone = FakeClient(SendResult("not_set_up", problem="calendar missing"))
    sync.send_now(filed, HOUSEHOLD, gone, NOON + timedelta(minutes=1), link_host=HOST)
    assert tick(filed, client, NOON + timedelta(hours=6, minutes=1)) is True
    assert sync.status(filed, CONFIG).state == "ok"


def test_a_change_undone_while_offline_does_not_leave_the_failure_standing(filed):
    client = FakeClient()
    tick(filed, client)
    key = key_of(filed)
    filed.set_reminder_state(key, "done", None)
    offline = FakeClient(SendResult("failed", problem="no connection"))
    assert tick(filed, offline, NOON + timedelta(minutes=1)) is True
    filed.clear_reminder_state(key)
    assert tick(filed, client, NOON + timedelta(minutes=6)) is True
    assert sync.status(filed, CONFIG).state == "ok"


def test_a_clock_that_ran_ahead_does_not_stop_the_nightly_send(filed):
    client = FakeClient()
    tick(filed, client, NOON + timedelta(days=5))
    assert tick(filed, client, NOON) is True
    assert sync.status(filed, CONFIG).last_ok == NOON


def test_a_clock_set_back_does_not_stop_it(filed):
    client = FakeClient(SendResult("failed", problem="busy"))
    tick(filed, client)
    assert tick(filed, client, NOON - timedelta(days=2)) is True


def test_a_list_that_cannot_be_built_sends_nothing_and_says_so(filed, monkeypatch, caplog):
    client = FakeClient()
    tick(filed, client)

    def broken(*_args, **_kwargs):
        raise OSError("Tata AIG")

    with monkeypatch.context() as patched, caplog.at_level(logging.WARNING):
        patched.setattr(sync, "build_events", broken)
        later = NOON + timedelta(minutes=1)
        assert tick(filed, client, later) is False
        assert sync.status(filed, CONFIG) == sync.GcalStatus("failed", NOON, "reading")
        result = sync.send_now(filed, HOUSEHOLD, client, later, link_host=HOST)
        assert result == SendResult("failed", problem="reading")
    assert len(client.sent) == 1
    assert "OSError" in caplog.text and "Tata" not in caplog.text
    assert tick(filed, client, NOON + timedelta(hours=1)) is True
    assert sync.status(filed, CONFIG).state == "ok"


def test_an_empty_vault_that_never_sent_anything_still_clears_the_test_reminder(store):
    client = FakeClient()
    assert tick(store, client) is True
    assert client.sent == [[]]
    assert tick(store, client, NOON + timedelta(minutes=1)) is False


def test_the_last_known_host_is_used_while_the_tailnet_name_is_unknown(filed):
    client = FakeClient()
    tick(filed, client)
    assert tick(filed, client, NOON + timedelta(minutes=1), host=None) is False
    assert f"https://{HOST}/doc/d1" in client.sent[0][0].details


def test_status_before_and_after(filed):
    assert sync.status(filed, None).state == "off"
    assert sync.status(filed, CONFIG).state == "waiting"
    tick(filed, FakeClient())
    assert sync.status(filed, CONFIG) == sync.GcalStatus("ok", NOON, None)
    add_doc(filed, "d2", "passport", {"expiry_date": "2027-11-14"}, ["x"])
    later = NOON + timedelta(hours=1)
    tick(filed, FakeClient(SendResult("not_set_up", problem="calendar missing")), later)
    assert sync.status(filed, CONFIG) == sync.GcalStatus("failed", NOON, "calendar missing")
    sync.forget(filed)
    assert sync.status(filed, CONFIG) == sync.GcalStatus("waiting", None, None)


def test_a_damaged_setting_is_read_as_never(filed):
    for key in ("gcal_ok_at", "gcal_failed_at", "gcal_fails"):
        filed.set_setting(key, "soon")
    assert tick(filed, FakeClient()) is True
    assert sync.status(filed, CONFIG).state == "ok"


class Loop:
    """The worker's side: looks once a minute, sends on a thread of its own."""

    def __init__(self, store, path, client) -> None:
        self.now = NOON
        self.made: list[GcalConfig] = []

        def make(config):
            self.made.append(config)
            return client

        self.sync = sync.GcalSync(
            store, HOUSEHOLD, path, clock=lambda: self.now, link_host=HOST, make_client=make
        )

    def tick(self, minutes: float = 1) -> None:
        self.now += timedelta(minutes=minutes)
        self.sync.tick()

    def join(self) -> None:
        if self.sync.thread is not None:
            self.sync.thread.join(5)
            assert not self.sync.thread.is_alive()


def test_the_worker_picks_up_a_connection_made_while_it_runs(filed, tmp_path):
    path, client = tmp_path / "gcal.json", FakeClient()
    loop = Loop(filed, path, client)
    loop.tick()
    loop.join()
    assert loop.made == [] and client.sent == []
    save(path, CONFIG)
    loop.tick()
    loop.join()
    assert loop.made == [CONFIG] and len(client.sent) == 1
    remove(path)
    add_doc(filed, "d2", "passport", {"expiry_date": "2027-11-14"}, ["x"])
    loop.tick()
    loop.join()
    assert len(client.sent) == 1


def test_a_slow_send_never_holds_the_worker_or_overlaps_itself(filed, tmp_path):
    path = tmp_path / "gcal.json"
    save(path, CONFIG)
    release, entered = threading.Event(), threading.Event()

    class Slow(FakeClient):
        def send(self, events):
            entered.set()
            assert release.wait(5)
            return super().send(events)

    client = Slow()
    loop = Loop(filed, path, client)
    loop.tick()
    assert entered.wait(5), "tick returned while the send was still waiting"
    loop.tick()
    loop.tick()
    release.set()
    loop.join()
    assert len(client.sent) == 1


def test_a_send_that_ends_after_a_new_connection_says_nothing_about_it(filed, tmp_path):
    path = tmp_path / "gcal.json"
    save(path, CONFIG)
    release, entered = threading.Event(), threading.Event()

    class Old(FakeClient):
        def send(self, events):
            entered.set()
            assert release.wait(5)
            return SendResult("refused", problem="wrong secret")

    loop = Loop(filed, path, Old())
    loop.tick()
    assert entered.wait(5)
    new = GcalConfig(CONFIG.url, "cd" * 32)
    sync.send_now(filed, HOUSEHOLD, FakeClient(), loop.now, link_host=HOST)
    save(path, new)
    release.set()
    loop.join()
    assert sync.status(filed, new).state == "ok"


def test_it_looks_at_most_once_a_minute(filed, tmp_path, monkeypatch):
    path = tmp_path / "gcal.json"
    save(path, CONFIG)
    looked: list[int] = []
    monkeypatch.setattr(sync, "tick", lambda *_a, **_k: bool(looked.append(1)))
    loop = Loop(filed, path, FakeClient())
    for _ in range(24):
        loop.tick(5 / 60)
        loop.join()
    assert len(looked) == 2


def test_an_error_in_the_thread_is_logged_by_its_type_only(filed, tmp_path, monkeypatch, caplog):
    path = tmp_path / "gcal.json"
    save(path, CONFIG)

    def broken(*_args, **_kwargs):
        raise RuntimeError("Tata AIG")

    monkeypatch.setattr(sync, "tick", broken)
    with caplog.at_level(logging.WARNING):
        loop = Loop(filed, path, FakeClient())
        loop.tick()
        loop.join()
    assert "RuntimeError" in caplog.text and "Tata" not in caplog.text


def test_the_worker_loop_runs_it_and_survives_its_errors(make_world, caplog):
    world = make_world()
    stop = threading.Event()
    calls: list[int] = []

    class Broken:
        def tick(self) -> None:
            calls.append(1)
            if len(calls) == 2:
                stop.set()
            raise RuntimeError("secret words")

    world.worker.gcal = Broken()
    world.worker.settings = world.worker.settings.model_copy(update={"poll_seconds": 0.01})
    with caplog.at_level(logging.WARNING):
        world.worker.run_forever(stop)
    assert len(calls) == 2, "the loop went round again after the error"
    assert "RuntimeError" in caplog.text and "secret words" not in caplog.text
