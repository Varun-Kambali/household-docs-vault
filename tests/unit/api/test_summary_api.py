import pytest

from tests.conftest import add_doc

BULLET = "••••"


@pytest.fixture
def client(search_client, search_state):
    add_doc(
        search_state.store,
        "pp",
        "passport",
        {"expiry_date": "2026-10-01", "number": "A1234567"},
        ["x"],
    )
    return search_client


def test_what_we_have_lists_a_person_s_documents(client):
    r = client.get("/v1/people/p1/what-we-have")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["person_id"] == "p1" and body["generated"] == "2026-11-20"
    assert body["window_days"] == 60
    passport = next(x for x in body["attention"] if x["document_id"] == "pp")
    assert passport["status"] == "expired" and passport["due"] == "2026-10-01"
    assert {"label": "number", "value": f"{BULLET} 4567", "identifier": True} in passport[
        "key_details"
    ]
    assert "A1234567" not in r.text
    assert body["groups"] and {"area", "rows"} <= set(body["groups"][0])


def test_an_unknown_person_is_404(client):
    assert client.get("/v1/people/nobody/what-we-have").status_code == 404


def test_the_checklist_refuses_unknown_people_and_types(client):
    assert client.get("/v1/settings/checklist").json() == {"checklist": {}}
    bad_person = client.put("/v1/settings/checklist", json={"checklist": {"zz": ["pan"]}})
    assert bad_person.status_code == 422 and "zz" in bad_person.json()["detail"]
    bad_type = client.put("/v1/settings/checklist", json={"checklist": {"p1": ["pan", "nope"]}})
    assert bad_type.status_code == 422 and "nope" in bad_type.json()["detail"]
    assert client.get("/v1/settings/checklist").json() == {"checklist": {}}  # nothing stored


def test_the_checklist_round_trips_and_makes_missing_rows(client):
    body = {"checklist": {"p1": ["pan", "passport", "pan"]}}
    r = client.put("/v1/settings/checklist", json=body)
    assert r.status_code == 200 and r.json() == {"checklist": {"p1": ["pan", "passport"]}}
    assert client.get("/v1/settings/checklist").json() == r.json()
    missing = [
        x
        for x in client.get("/v1/people/p1/what-we-have").json()["attention"]
        if x["status"] == "missing"
    ]
    assert [m["doc_type"] for m in missing] == ["pan"]
    assert missing[0]["document_id"] is None


def test_the_summary_window_is_bounded_and_changes_the_summary(client):
    assert client.get("/v1/settings/summary").json() == {"window_days": 60}
    for bad in (6, 366):
        assert client.put("/v1/settings/summary", json={"window_days": bad}).status_code == 422
    assert client.put("/v1/settings/summary", json={"window_days": 7}).json() == {"window_days": 7}
    assert client.get("/v1/people/p1/what-we-have").json()["window_days"] == 7


def test_home_has_its_own_page_and_checklist(client, search_state):
    r = client.get("/v1/people/home/what-we-have")
    assert r.status_code == 200 and r.json()["name"] == "Home"
    put = client.put("/v1/settings/checklist", json={"checklist": {"home": ["warranty_card"]}})
    assert put.status_code == 200, put.text
    home = client.get("/v1/people/home/what-we-have").json()
    assert [(x["status"], x["doc_type"]) for x in home["attention"]] == [
        ("missing", "warranty_card")
    ]
    p1 = client.get("/v1/people/p1/what-we-have").json()
    assert all(x["status"] != "missing" for x in p1["attention"])


def test_nobody_is_404_on_get_and_422_on_put(client):
    assert client.get("/v1/people/nobody/what-we-have").status_code == 404
    bad = client.put("/v1/settings/checklist", json={"checklist": {"nobody": ["pan"]}})
    assert bad.status_code == 422


def test_the_checklist_refuses_other(client):
    r = client.put("/v1/settings/checklist", json={"checklist": {"p1": ["pan", "other"]}})
    assert r.status_code == 422 and "other" in r.json()["detail"]
    assert client.get("/v1/settings/checklist").json() == {"checklist": {}}


def test_a_stored_checklist_with_other_does_not_break_the_page(client, search_state):
    search_state.store.set_setting("checklist", '{"p1": ["other", "pan"]}')
    r = client.get("/v1/people/p1/what-we-have")
    assert r.status_code == 200
    assert client.get("/v1/settings/checklist").json() == {"checklist": {"p1": ["pan"]}}


def test_an_unreadable_date_does_not_break_the_page(client, search_state):
    add_doc(search_state.store, "bad", "driving_licence", {"expiry_date": "junk"}, ["x"])
    r = client.get("/v1/people/p1/what-we-have")
    assert r.status_code == 200
    row = next(x for g in r.json()["groups"] for x in g["rows"] if x["document_id"] == "bad")
    assert row["status"] == "on file" and row["due"] is None


def test_a_row_says_when_its_date_was_not_found(client, search_state):
    add_doc(search_state.store, "bad", "driving_licence", {"expiry_date": "junk"}, ["x"])
    body = client.get("/v1/people/p1/what-we-have").json()
    rows = {x["document_id"]: x for g in body["groups"] for x in g["rows"]}
    assert rows["bad"]["date_missing"] is True and rows["pp"]["date_missing"] is False


def _no_page(client, person="p1", **kw):
    return client.post(f"/v1/people/{person}/what-we-have/reveal", **kw)


def test_show_the_pdf_reveals_the_written_page(client, search_state, fake_revealer):
    from household_vault.summary.pdf import summary_path

    rel = summary_path("p1", search_state.store.household())
    target = search_state.vault.path(rel)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(b"%PDF-1.4 x")
    r = _no_page(client, headers={"host": "127.0.0.1"})
    assert r.status_code == 204 and fake_revealer.paths == [target]


def test_show_the_pdf_says_when_no_page_is_written_yet(client, fake_revealer):
    r = _no_page(client)
    assert r.status_code == 404
    assert r.json()["detail"] == (
        "No What we have page yet. It is written after the next filing or tonight."
    )
    assert fake_revealer.paths == []


def test_show_the_pdf_refuses_an_unknown_person(client, fake_revealer):
    r = _no_page(client, "nobody")
    assert r.status_code == 404 and r.json()["detail"] == "That person is not in the household."
    assert fake_revealer.paths == []


def test_show_the_pdf_runs_on_the_mac_only(settings, tmp_path, clock, fake_revealer):
    from fastapi.testclient import TestClient

    from household_vault.api.app import create_app
    from tests.unit.api.conftest import _build

    wide = settings.model_copy(update={"host": "0.0.0.0"})
    s = _build(wide, tmp_path, clock, revealer=fake_revealer)
    try:
        c = TestClient(create_app(s, start_worker=False), base_url="http://vault.example.ts.net")
        r = c.post("/v1/people/p1/what-we-have/reveal")
        assert r.status_code == 409 and r.json()["detail"] == (
            "Show the PDF works only on the Mac that holds the vault. "
            "The PDF is at the path shown above."
        )
        assert fake_revealer.paths == []
    finally:
        s.gate.lock()
        s.store.conn.close()


def test_show_the_pdf_says_when_the_mac_could_not_open_it(
    client, search_state, fake_revealer, monkeypatch
):
    from household_vault.reveal import RevealFailed
    from household_vault.summary.pdf import summary_path

    target = search_state.vault.path(summary_path("p1", search_state.store.household()))
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(b"%PDF-1.4 x")

    def boom(path):
        raise RevealFailed("no")

    monkeypatch.setattr(fake_revealer, "reveal", boom)
    r = _no_page(client)
    assert r.status_code == 409 and r.json()["detail"] == (
        "The folder did not open. The PDF is at the path shown above."
    )


def test_show_the_pdf_maps_a_bad_vault_path_to_404(client, search_state, monkeypatch):
    from household_vault.vaultroot import VaultPathError

    def bad(rel):
        raise VaultPathError("x")

    monkeypatch.setattr(search_state.vault, "exists", bad)
    r = _no_page(client)
    assert r.status_code == 404


def test_the_page_names_its_pdf(client, search_state):
    from household_vault.summary.pdf import summary_path

    body = client.get("/v1/people/p1/what-we-have").json()
    assert body["pdf_path"] == summary_path("p1", search_state.store.household())
    assert body["pdf_path"].endswith(" - What we have.pdf")
    home = client.get("/v1/people/home/what-we-have").json()
    assert home["pdf_path"] == summary_path("home", search_state.store.household())


def test_a_key_detail_says_whether_it_is_an_identifier(client):
    body = client.get("/v1/people/p1/what-we-have").json()
    passport = next(x for x in body["attention"] if x["document_id"] == "pp")
    flags = {d["label"]: d["identifier"] for d in passport["key_details"]}
    assert flags["number"] is True
    assert flags and not all(flags.values())


def test_the_page_says_whether_its_pdf_exists(client, search_state):
    from household_vault.summary.pdf import summary_path

    first = client.get("/v1/people/p1/what-we-have").json()
    assert first["pdf_exists"] is False
    target = search_state.vault.path(summary_path("p1", search_state.store.household()))
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(b"%PDF-1.4 x")
    assert client.get("/v1/people/p1/what-we-have").json()["pdf_exists"] is True
