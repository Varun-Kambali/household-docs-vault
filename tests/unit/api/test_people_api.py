"""The people routes: every change asks for the household password again, on the Mac and on a
signed-in phone, and a wrong one is slowed down like a sign-in."""

import pytest
from fastapi.testclient import TestClient

from household_vault.access.password import PASSWORD_KEY, hash_password
from household_vault.api.app import create_app
from household_vault.people import load_household

GOOD = "correct horse battery"


@pytest.fixture
def mac(search_state) -> TestClient:
    search_state.store.set_setting(PASSWORD_KEY, hash_password(GOOD))
    return TestClient(create_app(search_state, start_worker=False), base_url="http://localhost")


def names(client: TestClient) -> list[str]:
    return [p["name"] for p in client.get("/v1/people").json()]


def test_the_list_has_the_other_names_and_the_papers(mac, search_state):
    rows = mac.get("/v1/people").json()
    counts = search_state.store.papers_by_owner()
    assert [set(r) for r in rows] == [{"id", "name", "aliases", "papers", "moving"}] * len(rows)
    assert {r["id"]: r["papers"] for r in rows} == {r["id"]: counts.get(r["id"], 0) for r in rows}
    assert sum(r["papers"] for r in rows) > 0


def test_add_rename_and_remove(mac, search_state):
    r = mac.post(
        "/v1/people", json={"name": " Meera  Rao ", "aliases": ["M. Rao"], "password": GOOD}
    )
    assert r.status_code == 201
    person = r.json()
    assert person["name"] == "Meera Rao" and person["aliases"] == ["M. Rao"]
    assert person["papers"] == person["moving"] == 0
    r = mac.patch(
        f"/v1/people/{person['id']}", json={"name": "Meera Iyer", "aliases": [], "password": GOOD}
    )
    assert r.status_code == 200 and r.json()["name"] == "Meera Iyer"
    assert names(mac)[-1] == "Meera Iyer"
    assert [p.name for p in load_household(search_state.settings.household_path).people] == names(
        mac
    )
    r = mac.request("DELETE", f"/v1/people/{person['id']}", json={"password": GOOD})
    assert r.status_code == 204 and "Meera Iyer" not in names(mac)


def test_a_person_with_papers_goes_in_two_steps(mac, search_state):
    who = max(mac.get("/v1/people").json(), key=lambda p: p["papers"])
    r = mac.request("DELETE", f"/v1/people/{who['id']}", json={"password": GOOD})
    assert r.status_code == 409 and "still has" in r.json()["detail"]
    r = mac.post(f"/v1/people/{who['id']}/move-papers", json={"to": "home", "password": GOOD})
    assert r.status_code == 202 and r.json() == {"moving": who["papers"]}
    now = next(p for p in mac.get("/v1/people").json() if p["id"] == who["id"])
    assert now["moving"] == who["papers"]
    search_state.worker.drain()
    r = mac.request("DELETE", f"/v1/people/{who['id']}", json={"password": GOOD})
    assert r.status_code == 204


CHANGES = [
    ("POST", "/v1/people", {"name": "Meera Rao", "aliases": []}),
    ("PATCH", "/v1/people/p1", {"name": "Meera Rao", "aliases": []}),
    ("POST", "/v1/people/p1/move-papers", {"to": "home"}),
    ("DELETE", "/v1/people/p1", {}),
]


@pytest.mark.parametrize(("method", "url", "body"), CHANGES)
def test_a_wrong_password_changes_nothing_and_is_slowed_down(
    mac, search_state, clock, method, url, body
):
    before = mac.get("/v1/people").json()
    said = [mac.request(method, url, json={**body, "password": "no"}) for _ in range(5)]
    assert [r.status_code for r in said] == [403, 403, 403, 429, 429]
    assert said[0].json()["detail"] == "That is not the household password."
    assert int(said[-1].headers["Retry-After"]) >= 1
    assert mac.request(method, url, json={**body, "password": GOOD}).status_code == 429
    assert mac.get("/v1/people").json() == before
    clock.advance(seconds=600)
    late = mac.request(method, url, json={**body, "password": GOOD}).status_code
    assert late not in (403, 429)


@pytest.mark.parametrize(("method", "url", "body"), CHANGES)
def test_the_password_is_part_of_every_change(mac, method, url, body):
    assert mac.request(method, url, json=body).status_code == 403
    assert mac.request(method, url, json={**body, "extra": 1, "password": GOOD}).status_code == 422


def test_the_mac_with_no_household_password_yet(search_state):
    """A new vault: only the Mac can get here, and there is nothing to check against."""
    mac = TestClient(create_app(search_state, start_worker=False), base_url="http://localhost")
    assert mac.get("/v1/session").json()["password_set"] is False
    r = mac.post("/v1/people", json={"name": "Meera Rao", "aliases": []})
    assert r.status_code == 201


def test_the_session_says_whether_a_password_is_set(mac):
    assert mac.get("/v1/session").json()["password_set"] is True


@pytest.mark.parametrize(
    ("body", "words", "field"),
    [
        ({"name": "", "aliases": []}, "Type a name.", "name"),
        ({"name": "Home", "aliases": []}, "whole household", "name"),
        ({"name": "x" * 61, "aliases": []}, "60", "name"),
        ({"name": "Meera Rao", "aliases": ["Kavita Rao"]}, "is a name of", "aliases"),
        ({"name": "Meera Rao", "aliases": ["..."]}, "letters in it", "aliases"),
    ],
)
def test_a_name_that_cannot_be_used_is_said_beside_its_box(mac, body, words, field):
    r = mac.post("/v1/people", json={**body, "password": GOOD})
    assert r.status_code == 409 and words in r.json()["detail"]
    assert r.json()["field"] == field


def test_a_change_from_a_page_that_is_out_of_date(mac):
    was = mac.get("/v1/people").json()[0]
    seen = {"name": was["name"], "aliases": was["aliases"]}
    url, body = f"/v1/people/{was['id']}", {"name": was["name"], "password": GOOD}
    assert mac.patch(url, json={**body, "aliases": ["R One"], "seen": seen}).status_code == 200
    r = mac.patch(url, json={**body, "aliases": ["R Two"], "seen": seen})
    assert r.status_code == 409 and r.json()["changed"] is True
    assert "It is now" in r.json()["detail"] and "R One" in r.json()["detail"]
    assert mac.get("/v1/people").json()[0]["aliases"] == ["R One"]
    now = {"name": was["name"], "aliases": ["R One"]}
    assert mac.patch(url, json={**body, "aliases": ["R Two"], "seen": now}).status_code == 200
    r = mac.post("/v1/people", json={"name": was["name"], "aliases": [], "password": GOOD})
    assert r.status_code == 409 and r.json()["changed"] is False


def test_someone_who_is_not_there(mac):
    r = mac.patch("/v1/people/p99", json={"name": "A B", "aliases": [], "password": GOOD})
    assert r.status_code == 404
    r = mac.post("/v1/people/p1/move-papers", json={"to": "p99", "password": GOOD})
    assert r.status_code == 404


def test_a_hand_edit_of_the_file_is_read_when_the_app_starts(settings, tmp_path, clock):
    """The papers of someone renamed by hand move too."""
    from household_vault.app_state import build_app_state
    from household_vault.reading.engines import Engines
    from tests.fakes import TruthModels, TruthPages

    engines = Engines(TruthPages(), TruthModels())

    settings.household_path.parent.mkdir(parents=True, exist_ok=True)
    settings.household_path.write_text('{"people": [{"id": "p1", "name": "Asha Rao"}]}')
    s = build_app_state(settings, engines=engines, clock=clock)
    s.store.conn.close()
    settings.household_path.write_text('{"people": [{"id": "p1", "name": "Asha Iyer"}]}')
    s = build_app_state(settings, engines=engines, clock=clock)
    assert [p.name for p in s.household.people] == ["Asha Iyer"]
    assert s.store.old_folders() == {"Asha Rao": "Asha Iyer"}
    s.store.conn.close()
