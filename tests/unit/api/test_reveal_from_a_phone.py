"""The Mac-only reveal routes decide by the gate's classification, not by the Host header."""

import pytest
from fastapi.testclient import TestClient

from household_vault.access.password import PASSWORD_KEY, hash_password
from household_vault.api.app import create_app
from household_vault.api.pages import NOT_HERE
from household_vault.api.summary import PDF_NOT_HERE
from tests.conftest import HOUSEHOLD_PASSWORD
from tests.unit.api.conftest import _build, _file

TS = "vault.test.ts.net"
PASSWORD = HOUSEHOLD_PASSWORD
COOKIE = "__Host-arca_session"


@pytest.fixture
def phone_world(settings, tmp_path, clock, fake_revealer, fast_hashing):
    ready = settings.model_copy(update={"ts_host": TS})
    s = _build(ready, tmp_path, clock, revealer=fake_revealer)
    _file(s, "tax_invoice-1-photo")
    s.store.set_setting(PASSWORD_KEY, hash_password(PASSWORD))
    from household_vault.summary.pdf import summary_path

    page = s.vault.path(summary_path("p1", s.store.household()))
    page.parent.mkdir(parents=True, exist_ok=True)
    page.write_bytes(b"%PDF-1.4 x")
    app = create_app(s, start_worker=False)
    signed_in = TestClient(app, base_url=f"https://{TS}", headers={"Tailscale-User-Login": "a@x"})
    assert signed_in.post("/v1/session", json={"password": PASSWORD}).status_code == 200
    raw = signed_in.cookies[COOKIE]
    with s.store.lock:
        (doc_id,) = [r[0] for r in s.store.conn.execute("select id from documents")]
    yield app, raw, doc_id, fake_revealer
    s.gate.lock()
    s.store.conn.close()


def _loopback_with_identity(app, raw) -> TestClient:
    """What a signed-in phone sends if it claims a loopback Host: serve still adds its identity
    header, and the phone's cookie is valid."""
    return TestClient(
        app,
        base_url="http://127.0.0.1",
        headers={"Tailscale-User-Login": "a@x", "Cookie": f"{COOKIE}={raw}"},
    )


def test_a_phone_claiming_a_loopback_host_cannot_reveal_a_document(phone_world):
    app, raw, doc_id, revealer = phone_world
    r = _loopback_with_identity(app, raw).post(f"/v1/documents/{doc_id}/reveal")
    assert (r.status_code, r.json()) == (409, {"detail": NOT_HERE})
    assert revealer.paths == []


def test_a_phone_claiming_a_loopback_host_cannot_reveal_the_summary_pdf(phone_world):
    app, raw, _, revealer = phone_world
    r = _loopback_with_identity(app, raw).post("/v1/people/p1/what-we-have/reveal")
    assert (r.status_code, r.json()) == (409, {"detail": PDF_NOT_HERE})
    assert revealer.paths == []


def test_the_mac_itself_still_reveals(phone_world):
    app, _, doc_id, revealer = phone_world
    mac = TestClient(app, base_url="http://127.0.0.1")
    assert mac.post(f"/v1/documents/{doc_id}/reveal").status_code == 204
    assert mac.post("/v1/people/p1/what-we-have/reveal").status_code == 204
    assert len(revealer.paths) == 2


def test_a_phone_that_is_not_the_mac_gets_the_exact_wording(phone_world):
    app, raw, doc_id, _ = phone_world
    phone = _loopback_with_identity(app, raw)
    assert phone.post(f"/v1/documents/{doc_id}/reveal").json()["detail"] == (
        "Show in folder works on the Mac itself, so the Drive path was copied instead."
    )
    assert phone.post("/v1/people/p1/what-we-have/reveal").json()["detail"] == (
        "Show the PDF works only on the Mac that holds the vault. "
        "The PDF is at the path shown above."
    )
