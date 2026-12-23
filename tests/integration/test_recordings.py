"""A recording of a doctor's visit is a paper: from the Inbox folder and from the app, filed under
the person whose visit it was, never changed, and played back in parts."""

from __future__ import annotations

from datetime import datetime, timedelta
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from vault_synth.household import HOUSEHOLD

from household_vault.access.password import PASSWORD_KEY, hash_password
from household_vault.api.app import create_app
from household_vault.app_state import AppState, build_app_state
from household_vault.doctypes import DocType
from household_vault.intake import papers
from household_vault.reading.engines import Engines
from household_vault.reasons import Reason
from household_vault.vaultroot import INBOX
from tests.conftest import HOUSEHOLD_PASSWORD, AwareClock, drop
from tests.fakes import TruthModels, TruthPages
from tests.sound import mp4

TS = "vault.test.ts.net"
ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel) Chrome/130 Mobile Safari/537.36"
RAVI, KAVITA = "p1", "p2"
RECORDED = datetime(2026, 11, 18, 14, 30).astimezone()
QUESTION = "Whose visit was this?"


class NoReader(TruthPages):
    """A recording's bytes never reach a reader."""

    def read_pages(self, *args: object, **kwargs: object):  # type: ignore[no-untyped-def,override]
        raise AssertionError("a recording was given to the reader")


@pytest.fixture
def state(settings, tmp_path: Path, clock: AwareClock, fast_hashing):
    people = tmp_path / "household.json"
    people.write_text(HOUSEHOLD.model_dump_json())
    ready = settings.model_copy(
        update={
            "household_path": people,
            "settle_seconds": 0.0,
            "ts_host": TS,
            "staging_dir": tmp_path / "staging",
        }
    )
    s = build_app_state(ready, engines=Engines(NoReader(), TruthModels()), clock=clock)
    s.vault.mkdirs("_system")
    s.store.set_setting(PASSWORD_KEY, hash_password(HOUSEHOLD_PASSWORD))
    yield s
    s.gate.lock()
    s.store.conn.close()


@pytest.fixture
def mac(state: AppState) -> TestClient:
    return TestClient(create_app(state, start_worker=False), base_url="http://127.0.0.1")


def phone(state: AppState, person: str | None) -> TestClient:
    client = TestClient(
        create_app(state, start_worker=False),
        base_url=f"https://{TS}",
        headers={"Tailscale-User-Login": "a@x", "User-Agent": ANDROID},
    )
    signed = client.post("/v1/session", json={"password": HOUSEHOLD_PASSWORD})
    assert signed.status_code == 200
    if person is not None:
        device = signed.json()["device"]["id"]
        said = client.put(f"/v1/devices/{device}/person", json={"person": person})
        assert said.status_code == 200
    return client


def send(client: TestClient, pages, person: str | None = None, client_id: str | None = None):
    data = {"client_id": client_id or str(uuid4())}
    if person is not None:
        data["person"] = person
    files = [("page", (name, payload, "application/octet-stream")) for name, payload in pages]
    return client.post("/v1/papers", data=data, files=files)


def only_recording(state: AppState):
    (doc,) = state.store.documents_of_type(DocType.visit_recording)
    return doc


def question_of(mac: TestClient) -> dict:
    (waiting,) = mac.get("/v1/needs-a-look").json()
    return waiting


def test_a_recording_in_inbox_asks_whose_visit_and_is_filed_unchanged(state, mac) -> None:
    data = mp4(created=RECORDED)
    drop(state.vault, "Voice 001.m4a", data)
    state.worker.drain()

    waiting = question_of(mac)
    assert waiting["question"]["text"] == QUESTION
    assert waiting["question"]["short"] == "Whose visit?"
    assert waiting["question"]["answer_kind"] == "person"
    assert [o["value"] for o in waiting["question"]["options"]] == [p.id for p in HOUSEHOLD.people]
    assert waiting["recording"] is True
    assert mac.get(f"/v1/items/{waiting['id']}/file").content == data

    url = f"/v1/needs-a-look/{waiting['id']}/answer"
    refused = mac.post(url, json={"kind": "person", "value": "home"})
    assert refused.status_code == 409
    assert mac.post(url, json={"kind": "type", "value": "prescription"}).status_code == 409
    assert mac.post(url, json={"kind": "person", "value": RAVI}).status_code == 200
    state.worker.drain()

    doc = only_recording(state)
    name = state.household.by_id(RAVI).name
    assert doc.owner == RAVI
    assert doc.rel_path == f"{name}/Medical/Recordings/2026-11-18 Visit recording.m4a"
    assert doc.fields == {"patient": name, "date": "2026-11-18"}
    assert doc.date_source == "document"
    assert state.vault.read_bytes(doc.rel_path) == data
    assert not state.vault.exists(f"{INBOX}/Voice 001.m4a")
    out = mac.get(f"/v1/documents/{doc.id}").json()
    assert out["page_count"] == 0
    assert out["field_kinds"] == {"patient": "text", "date": "date"}
    assert mac.get(f"/v1/documents/{doc.id}/pages/0.png").status_code == 404


@pytest.mark.parametrize(
    "created",
    [None, datetime(1999, 12, 31, 12).astimezone(), datetime(2027, 1, 1).astimezone()],
    ids=["none", "before 2000", "in the future"],
)
def test_without_a_usable_recorded_day_it_is_the_day_it_arrived(state, mac, clock, created) -> None:
    drop(state.vault, "visit.m4a", mp4(created=created))
    state.worker.drain()
    arrived = clock().date()
    clock.advance(seconds=timedelta(days=3).total_seconds())  # answered days later
    item = question_of(mac)["id"]
    state.actions.answer(item, "person", RAVI)
    state.worker.drain()
    doc = only_recording(state)
    assert (doc.doc_date, doc.date_source) == (arrived, "document")


def test_a_recording_sent_for_a_person_is_filed_with_no_question(state) -> None:
    data = mp4(b"3gp4", created=RECORDED)
    sent = send(phone(state, RAVI), [("Voice 002.3gp", data)], person=RAVI)
    assert sent.status_code == 201
    state.worker.drain()
    doc = only_recording(state)
    assert doc.owner == RAVI
    assert doc.rel_path.endswith("/Medical/Recordings/2026-11-18 Visit recording.3gp")
    assert state.vault.read_bytes(doc.rel_path) == data
    assert state.store.items(["asked"]) == []
    assert not (state.staging.root / str(sent.json()["client_id"])).exists()


@pytest.mark.parametrize("person", [None, "p99", "home", ""])
def test_without_a_person_the_mac_asks(state, mac, person) -> None:
    assert send(mac, [("visit.m4a", mp4())], person=person).status_code == 201
    state.worker.drain()
    assert question_of(mac)["question"]["text"] == QUESTION


def test_a_person_removed_before_it_is_filed_is_asked_about(state, mac) -> None:
    send(mac, [("visit.m4a", mp4())], person=KAVITA)
    state.book.remove(KAVITA)
    state.worker.drain()
    assert question_of(mac)["question"]["text"] == QUESTION


def test_the_question_names_the_people_of_now(state, mac) -> None:
    send(mac, [("visit.m4a", mp4())])
    state.worker.drain()
    state.book.add("Meera Rao", [])
    question = question_of(mac)["question"]
    assert question["text"] == QUESTION
    assert "Meera Rao" in [o["label"] for o in question["options"]]


def test_a_large_recording_is_taken_and_a_person_is_ignored_for_a_paper(state, mac) -> None:
    data = mp4(sound=bytes(26 * 1024 * 1024))
    assert send(mac, [("visit.m4a", data)], person=RAVI).status_code == 201
    state.worker.drain()
    assert state.vault.read_bytes(only_recording(state).rel_path) == data
    big = b"\xff\xd8\xff" + bytes(26 * 1024 * 1024)
    refused = send(mac, [("photo.jpg", big)], person=RAVI)
    assert (refused.status_code, refused.json()) == (413, {"detail": papers.TOO_LARGE})


def test_the_same_send_twice_is_one_recording(state, mac) -> None:
    client_id = str(uuid4())
    data = mp4()
    first = send(mac, [("visit.m4a", data)], person=RAVI, client_id=client_id)
    again = send(mac, [("visit.m4a", data)], person=RAVI, client_id=client_id)
    assert (first.status_code, again.status_code) == (201, 200)
    state.worker.drain()
    only_recording(state)


def test_the_same_recording_from_the_folder_is_offered_as_a_copy(state, mac) -> None:
    data = mp4()
    send(mac, [("visit.m4a", data)], person=RAVI)
    state.worker.drain()
    drop(state.vault, "visit copy.m4a", data)
    state.worker.drain()
    assert [i.reasons for i in state.store.items(["asked"])] == [[Reason.duplicate]]
    only_recording(state)


def test_a_recording_over_the_limit_is_refused_in_words(state, mac, monkeypatch) -> None:
    assert papers.MAX_RECORDING_BYTES == 200 * 1024 * 1024
    monkeypatch.setattr(papers, "MAX_RECORDING_BYTES", 1000)
    refused = send(mac, [("visit.m4a", mp4())])
    assert refused.status_code == 413
    assert refused.json() == {"detail": "Recordings can be up to 200 MB, about two hours."}
    assert state.store.items(["queued"]) == []


def test_a_recording_is_a_paper_of_its_own(state, mac) -> None:
    for pages in (
        [("a.m4a", mp4()), ("b.m4a", mp4(sound=b"other"))],
        [("a.jpg", b"\xff\xd8\xff" + bytes(10)), ("b.m4a", mp4())],
    ):
        refused = send(mac, pages)
        assert (refused.status_code, refused.json()) == (400, {"detail": papers.ONE_RECORDING})


def test_a_video_is_not_taken(mac) -> None:
    refused = send(mac, [("clip.m4a", mp4(tracks=(b"vide", b"soun")))])
    assert (refused.status_code, refused.json()) == (415, {"detail": papers.UNSUPPORTED_PAGE})


def test_a_phone_that_has_not_said_whose_it_is_can_still_add_a_recording(state) -> None:
    unsaid = phone(state, None)
    assert send(unsaid, [("visit.m4a", mp4())], person=KAVITA).status_code == 201
    state.worker.drain()
    doc = only_recording(state)
    assert doc.owner == KAVITA
    body = {"doc_type": "visit_recording", "owner": RAVI, "fields": {}}
    refused = unsaid.post(f"/v1/documents/{doc.id}/move", json=body)
    assert refused.status_code == 403


def filed(state: AppState, mac: TestClient, data: bytes) -> str:
    send(mac, [("visit.m4a", data)], person=RAVI)
    state.worker.drain()
    return only_recording(state).id


def test_a_part_of_a_recording_can_be_asked_for(state, mac) -> None:
    data = mp4(sound=bytes(range(256)) * 1000)
    url = f"/v1/documents/{filed(state, mac, data)}/file"
    size = len(data)

    whole = mac.get(url)
    assert whole.status_code == 200 and whole.content == data
    assert whole.headers["content-type"] == "audio/mp4"
    assert whole.headers["accept-ranges"] == "bytes"
    assert whole.headers["content-length"] == str(size)

    for asked, start, end in (
        ("bytes=0-1", 0, 2),
        ("bytes=100-", 100, size),
        ("bytes=-500", size - 500, size),
        (f"bytes=200000-{size + 50}", 200000, size),
        (f"bytes=-{size + 50}", 0, size),
    ):
        part = mac.get(url, headers={"Range": asked})
        assert part.status_code == 206, asked
        assert part.content == data[start:end], asked
        assert part.headers["content-range"] == f"bytes {start}-{end - 1}/{size}", asked
        assert part.headers["content-length"] == str(end - start), asked
        assert part.headers["cache-control"] == "no-store", asked

    for asked in (f"bytes={size}-", "bytes=-0"):
        outside = mac.get(url, headers={"Range": asked})
        assert outside.status_code == 416, asked
        assert outside.headers["content-range"] == f"bytes */{size}"

    too_long = "bytes=" + "9" * 5000 + "-"
    for unclear in ("bytes=5-2", "bytes=a-b", "bytes=0-1,5-6", "items=0-1", "bytes=-", too_long):
        assert mac.get(url, headers={"Range": unclear}).status_code == 200, unclear


def test_a_recording_is_never_read_again_and_can_change_person(state, mac) -> None:
    data = mp4(created=RECORDED)
    doc_id = filed(state, mac, data)
    changed = mac.post(f"/v1/documents/{doc_id}/retype", json={"doc_type": "prescription"})
    assert changed.status_code == 409
    assert changed.json()["detail"] == "A visit recording stays a visit recording."

    move = f"/v1/documents/{doc_id}/move"
    body = {"doc_type": "visit_recording", "owner": "home", "fields": {}}
    assert mac.post(move, json=body).status_code == 409
    assert mac.post(move, json={**body, "owner": KAVITA}).status_code == 200
    doc = only_recording(state)
    name = state.household.by_id(KAVITA).name
    assert (doc.owner, doc.fields["patient"]) == (KAVITA, name)
    assert doc.rel_path.startswith(f"{name}/Medical/Recordings/")
    assert state.vault.read_bytes(doc.rel_path) == data


def test_a_recording_that_is_undone_is_filed_again_as_it_was(state, mac) -> None:
    doc_id = filed(state, mac, mp4(created=RECORDED))
    item = state.actions.undo_document(doc_id)
    state.actions.retry(item.id)
    state.worker.drain()
    doc = only_recording(state)
    assert (doc.owner, doc.doc_date, doc.date_source) == (RAVI, RECORDED.date(), "document")


def test_a_recording_left_waiting_by_an_earlier_version_is_asked_again(state, mac) -> None:
    drop(state.vault, "visit.m4a", mp4())
    state.worker.drain()
    (item,) = state.store.items(["asked"])
    state.store.update_item(
        item.id,
        question={
            "reason": "recording",
            "text": "I cannot read recordings yet. Leave it here for now.",
            "answer_kind": "retry",
            "options": [{"value": "retry", "label": "Leave it"}],
            "field": None,
        },
    )
    state.worker.start_up()
    state.worker.drain()
    assert question_of(mac)["question"]["text"] == QUESTION


DAMAGED = (
    "This recording is damaged, or is of a kind Arca cannot open. "
    "Send it again from the recorder, or as an M4A or MP3."
)


@pytest.mark.parametrize("size", [120_000, 30 * 1024 * 1024], ids=["small", "over 25 MB"])
@pytest.mark.parametrize("brand", [b"M4A ", b"mp42"])
def test_a_recording_cut_short_is_refused_and_says_why(state, mac, brand, size) -> None:
    cut = mp4(brand, sound=bytes(size))[: size - 20]
    refused = send(mac, [("visit.m4a", cut)], person=RAVI)
    assert (refused.status_code, refused.json()) == (415, {"detail": DAMAGED})
    assert state.store.items(["queued"]) == []


def test_a_large_file_of_no_known_kind_is_told_so_and_not_its_size(mac) -> None:
    video = mp4(tracks=(b"vide", b"soun"), sound=bytes(30 * 1024 * 1024))
    for name, data in (
        ("clip.mp4", video),
        ("clip.m4a", video),
        ("a.bin", bytes(30 * 1024 * 1024)),
    ):
        refused = send(mac, [(name, data)])
        assert (refused.status_code, refused.json()) == (415, {"detail": papers.UNSUPPORTED_PAGE})


def test_a_recording_cut_short_in_inbox_is_said_to_be_damaged(state, mac) -> None:
    drop(state.vault, "visit.m4a", mp4(b"M4A ", sound=bytes(1000))[:500])
    state.worker.drain()
    question = question_of(mac)["question"]
    assert question["reason"] == "damaged"
    assert "it is damaged, or of a kind Arca cannot open" in question["text"]


def test_a_type_that_says_sound_is_enough_to_call_it_a_damaged_recording(mac) -> None:
    refused = mac.post(
        "/v1/papers",
        data={"client_id": str(uuid4())},
        files=[("page", ("visit", b"cut off", "audio/mp4"))],
    )
    assert (refused.status_code, refused.json()) == (415, {"detail": DAMAGED})
