"""Integration tests for `/v1/papers` intake, idempotency, limits, and polling."""

from __future__ import annotations

import io
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from vault_synth.household import HOUSEHOLD

from household_vault.access.password import PASSWORD_KEY, hash_password
from household_vault.api.app import MAX_UPLOAD_BYTES, TOO_LARGE, create_app
from household_vault.app_state import build_app_state
from household_vault.doctypes import DocType
from household_vault.intake.papers import MAX_PAGES_PER_PAPER, MAX_PAPER_BYTES, PAPER_TOO_LARGE
from household_vault.intake.sniff import FileKind
from household_vault.reading.engines import Engines
from tests.conftest import HOUSEHOLD_PASSWORD, AwareClock, fileable, row
from tests.fakes import TruthModels, TruthPages

TS = "vault.test.ts.net"
ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel) Chrome/130 Mobile Safari/537.36"
IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148"


def _jpeg_bytes(color: tuple[int, int, int]) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (40, 60), color).save(buf, format="JPEG")
    return buf.getvalue()


def _png_bytes(color: tuple[int, int, int]) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (40, 60), color).save(buf, format="PNG")
    return buf.getvalue()


def _heic_bytes() -> bytes:
    return b"\x00\x00\x00\x18ftypheic\x00\x00\x00\x00mif1heic" + b"\x00" * 64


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
    s = build_app_state(ready, engines=Engines(TruthPages(), TruthModels()), clock=clock)
    s.store.set_setting(PASSWORD_KEY, hash_password(HOUSEHOLD_PASSWORD))
    yield s
    s.gate.lock()
    s.store.conn.close()


@pytest.fixture
def app(state):
    return create_app(state, start_worker=False)


def _phone(app, login: str = "a@x", ua: str = ANDROID) -> TestClient:
    client = TestClient(
        app, base_url=f"https://{TS}", headers={"Tailscale-User-Login": login, "User-Agent": ua}
    )
    assert client.post("/v1/session", json={"password": HOUSEHOLD_PASSWORD}).status_code == 200
    return client


def _anon_phone(app, login: str = "a@x") -> TestClient:
    return TestClient(
        app,
        base_url=f"https://{TS}",
        headers={"Tailscale-User-Login": login, "User-Agent": ANDROID},
    )


def _post_paper(
    client: TestClient,
    client_id: str | None,
    pages: list[tuple[str, bytes]],
):
    data = {} if client_id is None else {"client_id": client_id}
    files = [("page", (name, payload, "application/octet-stream")) for name, payload in pages]
    return client.post("/v1/papers", data=data, files=files)


def test_papers_one_photo_three_photos_and_a_pdf(app, state, clean_pdf_bytes: bytes) -> None:
    client = _phone(app)

    cid1 = str(uuid4())
    p1 = _jpeg_bytes((10, 20, 30))
    r1 = _post_paper(client, cid1, [("one.jpg", p1)])
    assert r1.status_code == 201
    b1 = r1.json()
    assert b1["client_id"] == cid1 and b1["state"] == "reading"

    cid2 = str(uuid4())
    pages2 = [
        ("a.jpg", _jpeg_bytes((100, 0, 0))),
        ("b.png", _png_bytes((0, 100, 0))),
        ("c.heic", _heic_bytes()),
    ]
    r2 = _post_paper(client, cid2, pages2)
    assert r2.status_code == 201
    b2 = r2.json()
    assert b2["client_id"] == cid2 and b2["state"] == "reading"
    assert b2["item_id"] != b1["item_id"]

    cid3 = str(uuid4())
    r3 = _post_paper(client, cid3, [("doc.pdf", clean_pdf_bytes)])
    assert r3.status_code == 201
    b3 = r3.json()
    assert b3["client_id"] == cid3 and b3["state"] == "reading"
    assert len({b1["item_id"], b2["item_id"], b3["item_id"]}) == 3

    items = state.store.items(["queued"])
    assert len(items) == 3
    assert all(i.origin == "upload" for i in items)
    assert state.staging.pages(cid1) == [(FileKind.jpeg, p1)]
    assert state.staging.pages(cid2) == [
        (FileKind.jpeg, pages2[0][1]),
        (FileKind.png, pages2[1][1]),
        (FileKind.heic, pages2[2][1]),
    ]
    assert state.staging.pages(cid3) == [(FileKind.pdf, clean_pdf_bytes)]


def test_papers_over_the_page_cap_are_refused(app, state) -> None:
    client = _phone(app)
    page = _jpeg_bytes((1, 2, 3))
    cid = str(uuid4())
    pages = [(f"p{i}.jpg", page) for i in range(MAX_PAGES_PER_PAPER + 1)]

    r = _post_paper(client, cid, pages)
    assert r.status_code == 413
    assert isinstance(r.json()["detail"], str) and r.json()["detail"]
    assert state.store.items(["queued"]) == []
    assert not state.staging.root.exists() or list(state.staging.root.iterdir()) == []


def test_a_file_over_25_mb_is_refused(app, state) -> None:
    client = _phone(app)
    big = b"\xff\xd8\xff" + b"\0" * MAX_UPLOAD_BYTES
    cid = str(uuid4())

    r = _post_paper(client, cid, [("huge.jpg", big)])
    assert r.status_code == 413
    assert r.json() == {"detail": TOO_LARGE}
    assert "photo" not in TOO_LARGE.lower()
    assert state.store.items(["queued"]) == []
    assert not state.staging.root.exists() or list(state.staging.root.iterdir()) == []


def test_unsupported_file_is_refused(app, state) -> None:
    client = _phone(app)
    cid = str(uuid4())

    r = _post_paper(client, cid, [("notes.docx", b"PK\x03\x04fake-docx")])
    assert r.status_code == 415
    detail = r.json()["detail"]
    assert isinstance(detail, str) and detail.endswith(".")
    assert state.store.items(["queued"]) == []
    assert not state.staging.root.exists() or list(state.staging.root.iterdir()) == []


def test_resend_with_same_client_id_returns_the_same_item(app, state) -> None:
    client = _phone(app)
    cid = str(uuid4())
    img = _jpeg_bytes((50, 60, 70))

    first = _post_paper(client, cid, [("page.jpg", img)])
    second = _post_paper(client, cid, [("page.jpg", img)])

    assert first.status_code == 201
    assert second.status_code == 200
    assert second.json()["item_id"] == first.json()["item_id"]
    assert second.json()["client_id"] == cid
    assert len(state.store.items(["queued"])) == 1
    assert [p.name for p in state.staging.root.iterdir()] == [cid]


def test_two_devices_add_at_once(app, state) -> None:
    dev_a = _phone(app, "a@x", ANDROID)
    dev_b = _phone(app, "b@x", IPHONE)
    cid_a, cid_b = str(uuid4()), str(uuid4())
    doc_a = fileable(DocType.tax_invoice, variant="photo")
    doc_b = fileable(DocType.warranty_card, variant="photo")

    with ThreadPoolExecutor(max_workers=2) as pool:
        fa = pool.submit(_post_paper, dev_a, cid_a, [("a.jpg", doc_a.data)])
        fb = pool.submit(_post_paper, dev_b, cid_b, [("b.jpg", doc_b.data)])
        ra, rb = fa.result(), fb.result()

    assert ra.status_code == 201 and rb.status_code == 201
    assert ra.json()["item_id"] != rb.json()["item_id"]
    assert len(state.store.items(["queued"])) == 2

    state.worker.drain()

    statuses = {p["client_id"]: p for p in dev_a.get(f"/v1/papers?ids={cid_a},{cid_b}").json()}
    assert statuses[cid_a]["state"] == "filed"
    assert statuses[cid_b]["state"] == "filed"
    assert len(state.store.items(["filed"])) == 2
    assert not (state.staging.root / cid_a).exists()
    assert not (state.staging.root / cid_b).exists()


def test_missing_or_malformed_client_id_and_mixed_pdf_give_400(
    app, state, clean_pdf_bytes: bytes
) -> None:
    client = _phone(app)

    assert _post_paper(client, None, [("a.jpg", _jpeg_bytes((1, 1, 1)))]).status_code == 400
    assert _post_paper(client, "not-a-uuid", [("a.jpg", _jpeg_bytes((1, 1, 1)))]).status_code == 400

    mixed = _post_paper(
        client,
        str(uuid4()),
        [("doc.pdf", clean_pdf_bytes), ("photo.jpg", _jpeg_bytes((2, 2, 2)))],
    )
    assert mixed.status_code == 400
    assert isinstance(mixed.json()["detail"], str) and mixed.json()["detail"]

    two_pdfs = _post_paper(
        client,
        str(uuid4()),
        [("a.pdf", clean_pdf_bytes), ("b.pdf", clean_pdf_bytes)],
    )
    assert two_pdfs.status_code == 400
    assert state.store.items(["queued"]) == []


def test_papers_status_and_recent_and_auth_gate(app, state, clock: AwareClock) -> None:
    # Unauthenticated tailnet requests are refused by SignInGate with 401.
    anon = _anon_phone(app)
    assert anon.post("/v1/papers").status_code == 401
    assert anon.get("/v1/papers").status_code == 401
    assert anon.get("/v1/papers/recent").status_code == 401

    dev_a = _phone(app, "a@x", ANDROID)
    dev_b = _phone(app, "b@x", IPHONE)

    # Device B uploads one paper; Device A uploads 22 papers across advancing timestamps.
    cid_b = str(uuid4())
    rb = _post_paper(dev_b, cid_b, [("b.jpg", _jpeg_bytes((9, 9, 9)))])
    assert rb.status_code == 201

    cids_a: list[str] = []
    for i in range(22):
        clock.advance(1)
        cid = str(uuid4())
        r = _post_paper(dev_a, cid, [(f"p{i}.jpg", _jpeg_bytes((i, i, i)))])
        assert r.status_code == 201
        cids_a.append(cid)

    # Mark the first paper as filed so GET /v1/papers reports document_id and where.
    first_item_id = state.papers.status([UUID(cids_a[0])])[0].item_id
    doc = row("doc-filed", item_id=first_item_id, rel_path="Ravi Kumar Rao/Insurance/p0.pdf")
    state.store.add_document(doc, [("p1", "owner")], [])
    state.store.update_item(first_item_id, state="filed", document_id=doc.id)

    # GET /v1/papers?ids=... returns only those requested IDs.
    picked = dev_a.get(f"/v1/papers?ids={cids_a[0]},{cid_b}")
    assert picked.status_code == 200
    assert [p["client_id"] for p in picked.json()] == [cids_a[0], cid_b]
    assert picked.json()[0]["state"] == "filed"
    assert picked.json()[0]["document_id"] == "doc-filed"
    assert picked.json()[0]["where"] == "Ravi Kumar Rao/Insurance"
    assert picked.json()[1]["state"] == "reading"

    assert dev_a.get("/v1/papers?ids=").json() == []
    assert dev_a.get("/v1/papers?ids=bad-uuid").status_code == 400

    # GET /v1/papers/recent returns only this device's papers, newest first, at most 20.
    recent_a = dev_a.get("/v1/papers/recent")
    assert recent_a.status_code == 200
    got_ids = [p["client_id"] for p in recent_a.json()]
    assert len(got_ids) == 20
    assert got_ids == list(reversed(cids_a[-20:]))
    assert cid_b not in got_ids

    recent_b = dev_b.get("/v1/papers/recent")
    assert recent_b.status_code == 200
    assert [p["client_id"] for p in recent_b.json()] == [cid_b]


def test_papers_route_allows_100_mb_while_cards_keeps_51_mb_limit(app) -> None:
    client = _phone(app)
    # 3 pages of 19 MB each = 57 MB total (> _MAX_BODY_BYTES of 51 MB, < 100 MB paper cap).
    page_19mb = b"\xff\xd8\xff" + b"\0" * (19 * 1024 * 1024 - 3)
    cid = str(uuid4())
    r = _post_paper(client, cid, [(f"p{i}.jpg", page_19mb) for i in range(3)])
    assert r.status_code == 201

    # Over 100 MB (but <= 101 MB BodyLimit) hits /v1/papers route check with PAPER_TOO_LARGE.
    page_20_1mb = b"\xff\xd8\xff" + b"\0" * (20 * 1024 * 1024 + 128 * 1024 - 3)
    assert len(page_20_1mb) <= MAX_UPLOAD_BYTES
    assert 5 * len(page_20_1mb) > MAX_PAPER_BYTES
    r_over = _post_paper(client, str(uuid4()), [(f"q{i}.jpg", page_20_1mb) for i in range(5)])
    assert r_over.status_code == 413
    assert r_over.json() == {"detail": PAPER_TOO_LARGE}

    # Over 101 MB hits BodyLimit on /v1/papers and also answers with PAPER_TOO_LARGE.
    page_21mb = b"\xff\xd8\xff" + b"\0" * (21 * 1024 * 1024 - 3)
    r_body = _post_paper(client, str(uuid4()), [(f"b{i}.jpg", page_21mb) for i in range(5)])
    assert r_body.status_code == 413
    assert r_body.json() == {"detail": PAPER_TOO_LARGE}

    # /v1/cards still rejects a body over 51 MB at BodyLimit.
    r_cards = client.post(
        "/v1/cards",
        files=[
            ("front", ("f.jpg", page_19mb, "image/jpeg")),
            ("back", ("b.jpg", page_19mb, "image/jpeg")),
            ("extra", ("e.jpg", page_19mb, "image/jpeg")),
        ],
        data={"master_password": "x"},
    )
    assert r_cards.status_code == 413
