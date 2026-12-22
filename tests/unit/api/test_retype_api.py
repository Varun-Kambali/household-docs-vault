"""POST, GET and DELETE /v1/documents/{id}/retype, and POST /v1/documents/{id}/move."""

import pytest

from household_vault.doctypes import DocType


@pytest.fixture
def policy(search_state) -> str:
    (doc,) = search_state.store.documents_of_type(DocType.health_policy)
    return doc.id


def test_a_type_is_changed_in_three_calls(search_client, search_state, policy):
    url = f"/v1/documents/{policy}"
    assert search_client.get(f"{url}/retype").status_code == 404
    r = search_client.post(f"{url}/retype", json={"doc_type": "life_policy"})
    assert r.status_code == 202
    assert r.json()["state"] == "reading" and r.json()["waiting"] == 0
    search_state.worker.drain()
    ready = search_client.get(f"{url}/retype").json()
    assert (ready["state"], ready["doc_type"], ready["needs"]) == ("ready", "life_policy", [])
    assert ready["fields"]["policy_number"] and ready["field_kinds"]["end_date"] == "date"
    body = {"doc_type": "life_policy", "owner": ready["owner"], "fields": {}}
    moved = search_client.post(f"{url}/move", json=body)
    assert moved.status_code == 200 and moved.json()["id"] == policy
    after = search_client.get(url).json()
    assert after["doc_type"] == "life_policy" and after["rel_path"] == moved.json()["rel_path"]
    assert search_client.get(f"{url}/retype").status_code == 404


def test_the_paper_says_that_a_change_is_waiting(search_client, search_state, policy):
    url = f"/v1/documents/{policy}"
    assert search_client.get(url).json()["changing_to"] is None
    search_client.post(f"{url}/retype", json={"doc_type": "life_policy"})
    assert search_client.get(url).json()["changing_to"] == "life_policy"
    search_state.worker.drain()
    assert search_client.get(url).json()["changing_to"] == "life_policy"
    search_client.delete(f"{url}/retype")
    assert search_client.get(url).json()["changing_to"] is None


def test_the_change_can_be_dropped(search_client, search_state, policy):
    url = f"/v1/documents/{policy}/retype"
    search_client.post(url, json={"doc_type": "life_policy"})
    assert search_client.delete(url).status_code == 204
    assert search_client.delete(url).status_code == 204  # dropped already: nothing to say
    assert search_client.get(url).status_code == 404


def test_a_value_that_cannot_be_used_names_its_field(search_client, search_state, policy):
    url = f"/v1/documents/{policy}"
    search_client.post(f"{url}/retype", json={"doc_type": "life_policy"})
    search_state.worker.drain()
    body = {"doc_type": "life_policy", "owner": "p1", "fields": {"end_date": "soon"}}
    r = search_client.post(f"{url}/move", json=body)
    assert r.status_code == 422
    assert r.json()["field"] == "end_date" and "end date" in r.json()["detail"]


def test_what_is_refused_says_why(search_client, policy):
    url = f"/v1/documents/{policy}"
    r = search_client.post(f"{url}/retype", json={"doc_type": "card_front"})
    assert r.status_code == 409 and "card" in r.json()["detail"]
    r = search_client.post(f"{url}/move", json={"doc_type": "life_policy", "owner": "p1"})
    assert r.status_code == 409 and "read again" in r.json()["detail"]
    r = search_client.post(f"{url}/retype", json={"doc_type": "no_such_type"})
    assert r.status_code == 422 and "no_such_type" not in r.text


def test_an_unknown_paper_is_404(search_client):
    for method, path, body in (
        ("POST", "retype", {"doc_type": "life_policy"}),
        ("GET", "retype", None),
        ("DELETE", "retype", None),
        ("POST", "move", {"doc_type": "life_policy", "owner": "p1"}),
    ):
        r = search_client.request(method, f"/v1/documents/nope/{path}", json=body)
        assert r.status_code == 404, (method, path)


def test_a_file_edited_in_drive_is_refused(search_client, search_state, policy):
    doc = search_state.store.document(policy)
    search_state.vault.write_atomic(doc.rel_path, b"%PDF-1.4 written over")
    owner = "p2" if doc.owner != "p2" else "p1"
    r = search_client.post(
        f"/v1/documents/{policy}/move", json={"doc_type": "health_policy", "owner": owner}
    )
    assert r.status_code == 409 and "Nothing was changed" in r.json()["detail"]


def test_a_password_is_never_in_an_answer_or_a_log(search_client, policy, caplog):
    with caplog.at_level("DEBUG"):
        r = search_client.post(
            f"/v1/documents/{policy}/retype",
            json={"doc_type": "life_policy", "password": "open-sesame-77"},
        )
    assert "open-sesame-77" not in r.text and "open-sesame-77" not in caplog.text
