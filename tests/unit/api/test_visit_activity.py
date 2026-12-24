"""A hearing has lines of its own in the activity log. They never take the filing's place: the
paper stays openable and on Home, and a hearing is not a filing."""

import sys
from pathlib import Path

from fastapi.testclient import TestClient

from household_vault.api.app import create_app
from tests.conftest import drop
from tests.sound import mp4
from tests.unit.api.conftest import _build
from tests.unit.test_worker_visits import RECORDED, listener  # noqa: F401


def _filed_recording(settings, tmp_path, clock):
    # The listener is not set up while the paper is filed, so the hearing comes when a test says.
    settings = settings.model_copy(update={"listener_python": tmp_path / "no-listener"})
    state = _build(settings, tmp_path, clock)
    client = TestClient(create_app(state, start_worker=False), base_url="http://localhost")
    drop(state.vault, "visit.m4a", mp4(b"M4A ", created=RECORDED))
    state.worker.drain()
    (item,) = state.store.items(["asked"])
    state.actions.answer(item.id, "person", "p1")
    state.worker.drain()
    return state, client, state.store.item(item.id)


def _hear(state):
    state.worker.settings = state.worker.settings.model_copy(
        update={"listener_python": Path(sys.executable)}
    )
    state.worker.start_up()
    state.worker.drain()


def test_the_filing_line_keeps_the_paper_after_a_hearing(settings, tmp_path, clock, listener):  # noqa: F811
    state, client, item = _filed_recording(settings, tmp_path, clock)
    _hear(state)

    log = client.get("/v1/activity?limit=100").json()

    (heard,) = [e for e in log if e["outcome"] == "heard"]
    assert heard["step"] == "heard"
    assert heard["document_id"] is None
    assert heard["actions"] == []
    (filing,) = [e for e in log if e["outcome"] == "filed"]
    assert filing["document_id"] == item.document_id
    assert filing["actions"] == ["open", "undo"]


def test_a_hearing_on_a_later_day_is_not_a_filing(settings, tmp_path, clock, listener):  # noqa: F811
    state, client, _ = _filed_recording(settings, tmp_path, clock)
    before = client.get("/v1/activity/days").json()["days"]

    clock.advance(seconds=3 * 86400)
    _hear(state)

    days = client.get("/v1/activity/days").json()["days"]
    assert [d["filed"] for d in days] == [0, before[0]["filed"]]


def test_a_hearing_on_the_same_day_leaves_the_count(settings, tmp_path, clock, listener):  # noqa: F811
    state, client, _ = _filed_recording(settings, tmp_path, clock)
    before = client.get("/v1/activity/days").json()["days"]

    _hear(state)

    days = client.get("/v1/activity/days").json()["days"]
    assert [d["filed"] for d in days] == [d["filed"] for d in before] == [1]
