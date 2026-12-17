"""The built web app, served by the API: the app CSP, the fallback to the app for its own paths,
and no fallback for the API's."""

import pytest
from fastapi.testclient import TestClient
from vault_synth.household import HOUSEHOLD

from household_vault.api.app import create_app
from household_vault.app_state import build_app_state
from household_vault.reading.engines import Engines
from tests.fakes import TruthModels, TruthPages

CSP = (
    "default-src 'self'; img-src 'self' blob:; style-src 'self'; script-src 'self'; "
    "connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; "
    "form-action 'self'"
)


@pytest.fixture
def dist(tmp_path):
    folder = tmp_path / "dist"
    (folder / "assets").mkdir(parents=True)
    (folder / "index.html").write_text("<!doctype html><title>Vault</title><div id=root></div>")
    (folder / "assets" / "app-abc123.js").write_text("export {}")
    (folder / "assets" / "app-abc123.css").write_text("body{}")
    (folder / "favicon.svg").write_text("<svg xmlns='http://www.w3.org/2000/svg'/>")
    (folder / "sw.js").write_text("self.addEventListener('install', () => {})")
    (folder / "manifest.webmanifest").write_text('{"name": "Arca"}')
    (folder / "icons").mkdir()
    (folder / "icons" / "icon-192.png").write_bytes(b"\x89PNG\r\n\x1a\n")
    secret = tmp_path / "outside.txt"
    secret.write_text("not for the web")
    return folder


@pytest.fixture
def client_with_dist(settings, tmp_path, clock, dist):
    people = tmp_path / "household.json"
    people.write_text(HOUSEHOLD.model_dump_json())
    ready = settings.model_copy(update={"household_path": people, "settle_seconds": 0.0})
    state = build_app_state(ready, engines=Engines(TruthPages(), TruthModels()), clock=clock)
    yield TestClient(
        create_app(state, start_worker=False, web_dist=dist), base_url="http://localhost"
    )
    state.gate.lock()
    state.store.conn.close()


def test_the_app_is_served_with_a_strict_csp(client_with_dist):
    response = client_with_dist.get("/")
    assert response.status_code == 200
    assert response.headers["content-security-policy"] == CSP
    assert "<title>Vault</title>" in response.text


def test_app_paths_fall_back_to_the_app_but_api_paths_do_not(client_with_dist):
    assert client_with_dist.get("/inbox").status_code == 200
    assert client_with_dist.get("/doc/12").text.startswith("<!doctype html>")
    assert client_with_dist.get("/area/insurance").status_code == 200
    assert client_with_dist.get("/v1/nothing").status_code == 404
    assert (
        client_with_dist.get("/v1/nothing").headers["content-type"].startswith("application/json")
    )
    assert client_with_dist.get("/healthz").json()["status"] == "ok"
    assert client_with_dist.get("/healthz/x").status_code == 404
    cal = client_with_dist.get("/cal/anything")
    assert cal.status_code == 404
    assert cal.headers["content-type"].startswith("application/json")


def test_built_files_are_served_with_their_types_and_the_csp(client_with_dist):
    js = client_with_dist.get("/assets/app-abc123.js")
    assert js.status_code == 200
    assert "javascript" in js.headers["content-type"]
    assert js.headers["content-security-policy"] == CSP
    assert "immutable" in js.headers["cache-control"]
    assert "text/css" in client_with_dist.get("/assets/app-abc123.css").headers["content-type"]
    assert client_with_dist.get("/favicon.svg").status_code == 200


def test_a_missing_file_is_a_404_not_the_app(client_with_dist):
    assert client_with_dist.get("/assets/gone.js").status_code == 404
    assert client_with_dist.get("/nothing.png").status_code == 404


def test_the_app_page_is_never_cached(client_with_dist):
    assert client_with_dist.get("/inbox").headers["cache-control"] == "no-store"


@pytest.mark.parametrize(
    "path", ["/../outside.txt", "/%2e%2e/outside.txt", "/assets/../../outside.txt", "//etc/passwd"]
)
def test_paths_cannot_leave_the_built_folder(client_with_dist, path):
    response = client_with_dist.get(path)
    assert "not for the web" not in response.text
    assert "root:" not in response.text


def test_only_get_and_head_reach_the_app_and_other_methods_on_a_missing_path_are_404(
    client_with_dist,
):
    assert client_with_dist.head("/inbox").status_code == 200
    for method in ("post", "put", "patch", "delete"):
        for path in ("/inbox", "/v1/nothing", "/healthz", "/nothing.png"):
            r = getattr(client_with_dist, method)(path)
            assert r.status_code == 404, (method, path)
    assert client_with_dist.get("/healthz").status_code == 200


def test_without_a_build_the_api_runs_as_before(state_no_dist):
    assert state_no_dist.get("/").status_code == 404
    assert state_no_dist.get("/healthz").status_code == 200


@pytest.fixture
def state_no_dist(settings, tmp_path, clock, tmp_path_factory):
    people = tmp_path / "household.json"
    people.write_text(HOUSEHOLD.model_dump_json())
    ready = settings.model_copy(update={"household_path": people, "settle_seconds": 0.0})
    state = build_app_state(ready, engines=Engines(TruthPages(), TruthModels()), clock=clock)
    missing = tmp_path_factory.mktemp("empty") / "dist"
    yield TestClient(
        create_app(state, start_worker=False, web_dist=missing), base_url="http://localhost"
    )
    state.gate.lock()
    state.store.conn.close()


def test_the_web_apps_areas_match_the_vaults_areas_in_order():
    """web/src/app/areas.ts lists the sidebar's twelve areas; it must follow `Area` and the
    labels the search vocabulary uses (sentence case)."""
    import re
    from pathlib import Path

    from household_vault.doctypes import Area
    from household_vault.search.vocab import AREA_LABELS

    source = (Path(__file__).parents[3] / "web" / "src" / "app" / "areas.ts").read_text()
    listed = re.findall(r"id: '(\w+)', label: '([^']+)'", source)
    assert [a for a, _ in listed] == [a.value for a in Area]
    assert [label for _, label in listed] == [AREA_LABELS[a].capitalize() for a in Area]


def test_the_web_apps_type_labels_and_masked_fields_match_the_vault():
    """web/src/common/labels.ts holds the type labels a result row shows, the card types and the
    ID fields a row masks; all of it must follow doctypes.py and the search vocabulary."""
    import re
    from pathlib import Path

    from household_vault.doctypes import LABEL
    from household_vault.search.vocab import MASKED_FIELDS

    source = (Path(__file__).parents[3] / "web" / "src" / "common" / "labels.ts").read_text()
    listed = dict(re.findall(r"^  (\w+): '([^']+)',$", source, flags=re.M))
    assert listed == {t.value: label for t, label in LABEL.items()}
    masked = re.search(r"MASKED_TYPES = \[([^\]]+)\]", source)
    assert masked is not None
    assert {t.strip(" '\n") for t in masked.group(1).split(",") if t.strip()} == {
        t.value for t, field in MASKED_FIELDS if field == "number"
    }
    assert {f for _, f in MASKED_FIELDS} == {"number"}
    cards = re.search(r"CARD_TYPES = \[([^\]]+)\]", source)
    assert cards is not None
    assert {t.strip(" '\n") for t in cards.group(1).split(",") if t.strip()} == {
        "card_front",
        "card_statement",
        "card_welcome_letter",
    }


def test_the_web_apps_field_labels_match_the_search_vocabulary():
    """web/src/common/fieldLabels.ts names the stored fields in the viewer; it must follow
    FIELD_LABELS."""
    import re
    from pathlib import Path

    from household_vault.search.vocab import FIELD_LABELS

    source = (Path(__file__).parents[3] / "web" / "src" / "common" / "fieldLabels.ts").read_text()
    listed = dict(re.findall(r"^  (\w+): '([^']+)',$", source, flags=re.M))
    assert listed == FIELD_LABELS


def test_default_dist_follows_the_environment_and_needs_a_built_page(dist, tmp_path, monkeypatch):
    from household_vault.api.web import default_dist

    monkeypatch.setenv("VAULT_WEB_DIST", str(dist))
    assert default_dist() == dist
    monkeypatch.setenv("VAULT_WEB_DIST", str(tmp_path / "nothing"))
    assert default_dist() is None


def test_create_app_serves_the_app_only_when_given_a_build(
    settings, tmp_path, clock, dist, monkeypatch
):
    """A build lying in the working tree must not change the API a test builds."""
    monkeypatch.setenv("VAULT_WEB_DIST", str(dist))
    people = tmp_path / "household.json"
    people.write_text(HOUSEHOLD.model_dump_json())
    ready = settings.model_copy(update={"household_path": people, "settle_seconds": 0.0})
    state = build_app_state(ready, engines=Engines(TruthPages(), TruthModels()), clock=clock)
    try:
        client = TestClient(create_app(state, start_worker=False), base_url="http://localhost")
        assert client.get("/inbox").status_code == 404
    finally:
        state.gate.lock()
        state.store.conn.close()


def test_a_path_the_filesystem_rejects_is_a_404_not_a_500(client_with_dist):
    response = client_with_dist.get("/%00")
    assert response.status_code == 404


@pytest.mark.parametrize(
    "path",
    [
        "/..%2f..%2fetc/passwd",
        "/%2e%2e/outside.txt",
        "/..%2foutside.txt",
        "/assets/..%2f..%2foutside.txt",
    ],
)
def test_a_path_traversal_serves_nothing_outside_the_build(client_with_dist, path):
    response = client_with_dist.get(path)
    assert "not for the web" not in response.text
    assert "root:" not in response.text
    assert response.status_code in (404, 200)
    if response.status_code == 200:
        assert response.text.startswith("<!doctype html>")


def test_the_web_apps_checklist_types_match_each_area():
    """web/src/common/typeAreas.ts groups the document kinds a checklist can hold by area; it
    must follow the vault's own grouping, in order."""
    import re
    from pathlib import Path

    from household_vault.doctypes import AREA, Area

    source = (Path(__file__).parents[3] / "web" / "src" / "common" / "typeAreas.ts").read_text()
    listed = {
        area: re.findall(r"'(\w+)'", body)
        for area, body in re.findall(r"^  (\w+): \[([^\]]*)\],$", source, flags=re.M)
    }
    assert list(listed) == [a.value for a in Area]
    for area in Area:
        assert listed[area.value] == [t.value for t, a in AREA.items() if a is area]


def test_service_worker_and_manifest_are_public_and_not_cached(settings, tmp_path, clock, dist):
    """The shell, the manifest, the icons and the service worker load without a session (a phone
    installs the app before it signs in); only /v1 needs one. The service worker file and the
    manifest are never cached, so a new build reaches a phone at its next visit."""
    from household_vault.access.password import PASSWORD_KEY, hash_password

    host = "vault.test.ts.net"
    people = tmp_path / "household.json"
    people.write_text(HOUSEHOLD.model_dump_json())
    ready = settings.model_copy(update={"household_path": people, "ts_host": host})
    state = build_app_state(ready, engines=Engines(TruthPages(), TruthModels()), clock=clock)
    state.store.set_setting(PASSWORD_KEY, hash_password("synthetic-household-password"))
    try:
        phone = TestClient(
            create_app(state, start_worker=False, web_dist=dist),
            base_url=f"https://{host}",
            headers={"Tailscale-User-Login": "a@x"},
        )
        # No session: the API is refused, the shell's files are not.
        assert phone.get("/v1/activity").status_code == 401

        worker = phone.get("/sw.js")
        assert worker.status_code == 200
        assert "javascript" in worker.headers["content-type"]
        assert worker.headers["cache-control"] == "no-cache"
        assert worker.headers["content-security-policy"] == CSP

        manifest = phone.get("/manifest.webmanifest")
        assert manifest.status_code == 200
        assert manifest.headers["content-type"].startswith("application/manifest+json")
        assert manifest.headers["cache-control"] == "no-cache"

        icon = phone.get("/icons/icon-192.png")
        assert icon.status_code == 200
        assert icon.headers["content-type"] == "image/png"

        assert phone.get("/").status_code == 200
        assert phone.get("/doc/3").status_code == 200
    finally:
        state.gate.lock()
        state.store.conn.close()
