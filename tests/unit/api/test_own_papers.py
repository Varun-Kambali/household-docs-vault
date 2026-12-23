"""A phone changes only its own person's papers and Home's, the Mac changes any, and Activity says
who did each thing (ADR 0041). Seeing and using stay open to everyone signed in."""

from collections.abc import Iterator
from datetime import timedelta
from typing import Any

import pytest
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

from household_vault.access.password import PASSWORD_KEY, hash_password
from household_vault.access.who import SAY_WHOSE
from household_vault.api.app import create_app
from household_vault.api.who_may import ROUTES
from household_vault.app_state import AppState
from tests.conftest import HOUSEHOLD_PASSWORD
from tests.unit.api.conftest import _build, _file

TS = "vault.test.ts.net"
GALAXY = "Mozilla/5.0 (Linux; Android 15; SM-S928B) AppleWebKit/537.36 Chrome/131 Mobile"
RAVI, KAVITA, SURESH = "p1", "p2", "p4"
KAVITAS = "This is Kavita Rao's paper. Only Kavita Rao or the Mac can change it."


class World:
    def __init__(self, state: AppState) -> None:
        self.state = state
        self.app = create_app(state, start_worker=False)
        self.mac = TestClient(self.app, base_url="http://127.0.0.1")

    def phone(self, person: str | None, login: str = "a@x") -> TestClient:
        """A signed-in phone that has said whose it is, or has not."""
        client = TestClient(
            self.app,
            base_url=f"https://{TS}",
            headers={"Tailscale-User-Login": login, "User-Agent": GALAXY},
        )
        signed = client.post("/v1/session", json={"password": HOUSEHOLD_PASSWORD})
        assert signed.status_code == 200
        client.device_id = signed.json()["device"]["id"]  # type: ignore[attr-defined]
        if person is not None:
            said = client.put(f"/v1/devices/{client.device_id}/person", json={"person": person})  # type: ignore[attr-defined]
            assert said.status_code == 200, said.text
        return client

    def paper_of(self, owner: str) -> str:
        with self.state.store.lock:
            found = self.state.store.conn.execute(
                "select id from documents where owner = ? order by id", (owner,)
            ).fetchone()
        assert found is not None, f"no paper of {owner}"
        return str(found[0])

    def newest(self) -> dict[str, Any]:
        return self.mac.get("/v1/activity").json()[0]


@pytest.fixture
def world(settings, tmp_path, clock, fast_hashing) -> Iterator[World]:
    s = _build(settings.model_copy(update={"ts_host": TS}), tmp_path, clock)
    for doc_id in ("aadhaar-1-photo", "health_policy-1-photo", "warranty_card-1-photo"):
        _file(s, doc_id)
    s.store.set_setting(PASSWORD_KEY, hash_password(HOUSEHOLD_PASSWORD))
    yield World(s)
    s.gate.lock()
    s.store.conn.close()


# -- whose phone it is -----------------------------------------------------------------------------


def test_a_phone_says_whose_it_is_and_the_session_and_the_list_show_it(world):
    phone = world.phone(None)
    assert phone.get("/v1/session").json()["device"]["person"] is None
    phone.put(f"/v1/devices/{phone.device_id}/person", json={"person": RAVI})
    assert phone.get("/v1/session").json()["device"]["person"] == RAVI
    assert [d["person"] for d in world.mac.get("/v1/devices").json()] == [RAVI]


def test_only_someone_in_the_household_can_be_said(world):
    phone = world.phone(RAVI)
    for wrong in ("p99", "home", ""):
        r = phone.put(f"/v1/devices/{phone.device_id}/person", json={"person": wrong})
        assert r.status_code == 422, wrong
    assert phone.get("/v1/session").json()["device"]["person"] == RAVI


def test_a_phone_answers_for_itself_and_the_mac_for_any(world):
    hers, his = world.phone(KAVITA, "k@x"), world.phone(RAVI)
    r = his.put(f"/v1/devices/{hers.device_id}/person", json={"person": RAVI})
    assert r.status_code == 403
    assert hers.get("/v1/session").json()["device"]["person"] == KAVITA
    r = world.mac.put(f"/v1/devices/{hers.device_id}/person", json={"person": SURESH})
    assert r.status_code == 200
    assert hers.get("/v1/session").json()["device"]["person"] == SURESH
    assert world.mac.put("/v1/devices/nope/person", json={"person": RAVI}).status_code == 404


def test_a_new_sign_in_is_asked_again(world):
    world.phone(RAVI)
    assert world.phone(None).get("/v1/session").json()["device"]["person"] is None


def test_someone_removed_from_the_household_leaves_the_phone_unsaid(world):
    phone = world.phone("p3")
    gone = world.mac.request("DELETE", "/v1/people/p3", json={"password": HOUSEHOLD_PASSWORD})
    assert gone.status_code == 204, gone.text
    assert phone.get("/v1/session").json()["device"]["person"] is None
    r = phone.put(f"/v1/documents/{world.paper_of('home')}/notes", json={"paper": "x", "login": ""})
    assert (r.status_code, r.json()["detail"]) == (403, SAY_WHOSE)


# -- the rule --------------------------------------------------------------------------------------


def changes(world: World, doc: str) -> dict[str, tuple[str, str, Any]]:
    """Every change that can be asked of a filed paper."""
    soon = (world.state.clock().date() + timedelta(days=30)).isoformat()
    return {
        "notes": ("PUT", f"/v1/documents/{doc}/notes", {"paper": "x", "login": ""}),
        "undo": ("POST", f"/v1/documents/{doc}/undo", None),
        "remove": ("POST", f"/v1/documents/{doc}/remove", {"confirm": True}),
        "retype": ("POST", f"/v1/documents/{doc}/retype", {"doc_type": "tax_invoice"}),
        "retype-drop": ("DELETE", f"/v1/documents/{doc}/retype", None),
        "move": ("POST", f"/v1/documents/{doc}/move", {"owner": RAVI}),
        "remind": ("POST", "/v1/reminders", {"document_id": doc, "due": soon}),
        "done": ("POST", f"/v1/reminders/{doc}:custom:{soon}/done", None),
        "snooze": ("POST", f"/v1/reminders/{doc}:custom:{soon}/snooze", {"until": soon}),
        "clear": ("DELETE", f"/v1/reminders/{doc}:custom:{soon}/state", None),
    }


def test_someone_elses_paper_is_refused_with_whose_it_is_and_nothing_changes(world):
    doc, ravis = world.paper_of(KAVITA), world.phone(RAVI)
    before = world.mac.get(f"/v1/documents/{doc}").json()
    seen = len(world.mac.get("/v1/activity").json())
    for name, (method, path, body) in changes(world, doc).items():
        r = ravis.request(method, path, json=body)
        assert (r.status_code, r.json()["detail"]) == (403, KAVITAS), name
    assert world.mac.get(f"/v1/documents/{doc}").json() == before
    assert world.mac.get(f"/v1/documents/{doc}/notes").json() == {"paper": "", "login": ""}
    assert len(world.mac.get("/v1/activity").json()) == seen


def test_a_phone_that_has_not_said_changes_nothing_not_even_home(world):
    phone = world.phone(None)
    for owner in (KAVITA, "home"):
        for name, (method, path, body) in changes(world, world.paper_of(owner)).items():
            r = phone.request(method, path, json=body)
            assert (r.status_code, r.json()["detail"]) == (403, SAY_WHOSE), name


@pytest.mark.parametrize("owner", [KAVITA, "home"])
def test_their_own_paper_and_a_home_paper_can_be_changed(world, owner):
    phone, doc = world.phone(KAVITA), world.paper_of(owner)
    r = phone.put(f"/v1/documents/{doc}/notes", json={"paper": "In the blue file", "login": ""})
    assert r.status_code == 200
    assert phone.post(f"/v1/documents/{doc}/undo").status_code == 200


def test_the_mac_changes_anyones(world):
    for owner in (KAVITA, SURESH, "home"):
        r = world.mac.post(f"/v1/documents/{world.paper_of(owner)}/undo")
        assert r.status_code == 200, owner


def test_everyone_still_sees_and_uses_everything(world):
    doc = world.paper_of(KAVITA)
    for phone in (world.phone(RAVI), world.phone(None)):
        assert phone.get(f"/v1/documents/{doc}").status_code == 200
        assert phone.get(f"/v1/documents/{doc}/file").status_code == 200
        assert phone.get(f"/v1/documents/{doc}/notes").status_code == 200


def test_the_paper_says_whether_this_phone_may_change_it(world):
    doc = f"/v1/documents/{world.paper_of(KAVITA)}"
    assert world.phone(KAVITA).get(doc).json()["locked"] is None
    assert world.mac.get(doc).json()["locked"] is None
    assert world.phone(RAVI).get(doc).json()["locked"] == KAVITAS
    assert world.phone(None).get(doc).json()["locked"] == SAY_WHOSE


def test_reminders_say_whether_this_phone_may_change_them(world):
    due = (world.state.clock().date() + timedelta(days=20)).isoformat()
    doc = world.paper_of(KAVITA)
    world.mac.post("/v1/reminders", json={"document_id": doc, "due": due})

    def seen(client):
        found = client.get("/v1/coming-up?days=60").json()["reminders"]
        return next(r["locked"] for r in found if r["document_id"] == doc)

    assert (seen(world.mac), seen(world.phone(KAVITA))) == (None, None)
    assert (seen(world.phone(RAVI)), seen(world.phone(None))) == (KAVITAS, SAY_WHOSE)


def test_activity_offers_only_what_this_phone_may_do(world):
    doc = world.paper_of(KAVITA)

    def offered(client):
        return next(e for e in client.get("/v1/activity").json() if e["document_id"] == doc)

    assert offered(world.phone(KAVITA))["actions"] == ["open", "undo"]
    assert offered(world.phone(RAVI))["actions"] == ["open"]
    item = waiting(world, KAVITA)
    entries = world.phone(RAVI).get("/v1/activity").json()
    assert next(e for e in entries if e["item_id"] == item)["actions"] == []


def test_a_waiting_paper_says_whether_this_phone_may_answer_it(world):
    item = waiting(world, KAVITA)
    world.state.store.update_item(
        item,
        state="asked",
        question={"reason": "missing_required", "text": "What is the date?", "answer_kind": "field"}
        | {"options": [], "field": "dob"},
    )

    def seen(client):
        return next(i["locked"] for i in client.get("/v1/needs-a-look").json() if i["id"] == item)

    assert (seen(world.mac), seen(world.phone(KAVITA))) == (None, None)
    assert seen(world.phone(RAVI)) == KAVITAS


def test_with_nobody_in_the_household_a_phone_has_nothing_to_say(world):
    phone, doc = world.phone(None), world.paper_of("home")
    with world.state.store.lock:
        world.state.store.conn.execute(
            "update meta set value = ? where key = 'household'", ('{"people": []}',)
        )
    r = phone.put(f"/v1/documents/{doc}/notes", json={"paper": "x", "login": ""})
    assert r.status_code == 200


# -- papers that wait ------------------------------------------------------------------------------


def waiting(world: World, owner: str) -> int:
    """That person's paper, back in the Inbox."""
    r = world.mac.post(f"/v1/documents/{world.paper_of(owner)}/undo")
    return int(r.json()["id"])


def test_a_waiting_paper_read_as_someone_elses_is_refused(world):
    item, ravis = waiting(world, KAVITA), world.phone(RAVI)
    for path, body in (
        (f"/v1/needs-a-look/{item}/answer", {"kind": "discard", "value": "", "confirm": True}),
        (f"/v1/needs-a-look/{item}/unlock", {"password": "x"}),
        (f"/v1/needs-a-look/{item}/undo", None),
        (f"/v1/items/{item}/retry", None),
    ):
        r = ravis.post(path, json=body)
        assert (r.status_code, r.json()["detail"]) == (403, KAVITAS), path
    assert world.state.store.item(item).state == "held"


def sent(world: World, item: int, person: str) -> None:
    """That person's phone sent this paper."""
    with world.state.store.lock:
        world.state.store.conn.execute(
            "insert into uploads (client_id, item_id, device_id, pages, created_at, person)"
            " values ('c1', ?, 'gone', 1, '2026-12-23', ?)",
            (item, person),
        )


def test_the_one_who_sent_a_paper_may_answer_it_too(world):
    item = waiting(world, KAVITA)
    sent(world, item, RAVI)
    r = world.phone(RAVI).post(f"/v1/items/{item}/retry")
    assert r.status_code == 200, r.text


def test_once_filed_the_sender_cannot_undo_a_paper_that_is_not_theirs(world):
    doc = world.paper_of(KAVITA)
    item = next(i for i in world.state.store.items(["filed"]) if i.document_id == doc)
    sent(world, item.id, RAVI)
    phone = world.phone(RAVI)
    for path in (f"/v1/documents/{doc}/undo", f"/v1/needs-a-look/{item.id}/undo"):
        r = phone.post(path)
        assert (r.status_code, r.json()["detail"]) == (403, KAVITAS)


def test_a_paper_that_is_nobodys_yet_can_be_answered_by_anyone_who_said_who_they_are(world):
    item = waiting(world, KAVITA)
    world.state.store.update_item(item, reading=None, overrides={})
    assert world.phone(None).post(f"/v1/items/{item}/retry").status_code == 403
    assert world.phone(SURESH).post(f"/v1/items/{item}/retry").status_code == 200


def test_several_at_once_the_ones_that_are_not_theirs_are_named(world):
    hers, homes = waiting(world, KAVITA), waiting(world, "home")
    r = world.phone(RAVI).post(
        "/v1/needs-a-look/answer-many", json={"item_ids": [hers, homes], "value": RAVI}
    )
    assert r.status_code == 409
    assert (r.json()["answered"], r.json()["refused"]) == ([homes], {str(hers): KAVITAS})


# -- who did what ----------------------------------------------------------------------------------


def test_activity_names_the_person_and_the_phone(world):
    world.phone(KAVITA).post(f"/v1/documents/{world.paper_of(KAVITA)}/undo")
    entry = world.newest()
    assert (entry["step"], entry["by_name"]) == ("undone", "Kavita Rao")
    assert "Android" in entry["by_device"] or "Galaxy" in entry["by_device"]


def test_activity_names_the_mac_and_leaves_arcas_own_steps_unnamed(world):
    world.mac.post(f"/v1/documents/{world.paper_of(KAVITA)}/undo")
    entries = world.mac.get("/v1/activity").json()
    assert (entries[0]["by_name"], entries[0]["by_device"]) == (None, "the Mac")
    assert {(e["by_name"], e["by_device"]) for e in entries[1:]} == {(None, None)}


def test_the_name_stays_as_it_was_when_the_person_is_renamed(world):
    world.phone(KAVITA).post(f"/v1/documents/{world.paper_of(KAVITA)}/undo")
    new = {"password": HOUSEHOLD_PASSWORD, "name": "Kavita Menon", "aliases": []}
    assert world.mac.patch(f"/v1/people/{KAVITA}", json=new).status_code == 200
    assert world.newest()["by_name"] == "Kavita Rao"


def test_a_phone_that_changes_hands_is_in_activity(world):
    phone = world.phone(RAVI)
    phone.put(f"/v1/devices/{phone.device_id}/person", json={"person": KAVITA})
    entry = world.newest()
    assert entry["detail"].endswith("is now Kavita Rao's phone. It was Ravi Kumar Rao's.")
    count = len(world.mac.get("/v1/activity").json())
    phone.put(f"/v1/devices/{phone.device_id}/person", json={"person": KAVITA})
    assert len(world.mac.get("/v1/activity").json()) == count  # said again, nothing new


def test_the_monthly_file_names_who_in_the_sentence(world):
    world.phone(KAVITA).post(f"/v1/documents/{world.paper_of(KAVITA)}/undo")
    folder = world.state.vault.root / "_system" / "log"
    last = sorted(folder.glob("*.csv"))[-1].read_text().strip().splitlines()[-1]
    assert "Moved back to Inbox (Kavita Rao, " in last


# -- no route is forgotten -------------------------------------------------------------------------


def test_every_route_that_changes_something_says_which_rule_it_follows(world):
    found = {
        f"{method} {route.path}"
        for route in world.app.routes
        if isinstance(route, APIRoute)
        for method in route.methods - {"GET", "HEAD"}
    }
    assert found == set(ROUTES)


def test_a_route_nobody_listed_is_refused_even_on_the_mac(world):
    @world.app.post("/v1/forgotten")
    def forgotten() -> None:
        raise AssertionError("it ran")

    r = world.mac.post("/v1/forgotten")
    assert (r.status_code, r.json()["detail"]) == (
        403,
        "Arca does not know who may do this, so nothing was changed.",
    )
