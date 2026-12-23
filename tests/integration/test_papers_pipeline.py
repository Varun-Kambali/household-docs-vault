"""Integration tests for the worker pipeline over staged papers."""

from __future__ import annotations

import contextlib
import io
import json
import os
import sqlite3
import threading
from collections.abc import Callable, Iterator
from dataclasses import replace
from pathlib import Path
from typing import Any
from uuid import uuid4

import pypdfium2 as pdfium
import pytest
from fastapi.testclient import TestClient
from PIL import Image
from vault_synth.cli import generate
from vault_synth.household import HOUSEHOLD
from vault_synth.model import SynthDoc
from vault_synth.sets import SETS

from household_vault.access.password import PASSWORD_KEY, hash_password
from household_vault.api.app import ONLY_COPY_HERE, create_app
from household_vault.app_state import AppState, build_app_state
from household_vault.doctypes import DocType
from household_vault.filing.filer import UndoError
from household_vault.filing.records import read_record
from household_vault.intake.join import without_metadata
from household_vault.intake.sniff import FileKind
from household_vault.leakscan import scan_outputs
from household_vault.reading import engines as reading_engines
from household_vault.reading import heic as reading_heic
from household_vault.reading import pipeline as reading_pipeline
from household_vault.reading.engines import Engines, PageReader, VisionPageReader
from household_vault.reading.lines import Line, PageText
from household_vault.reasons import Reason
from household_vault.secrets.store import SecretsStore
from household_vault.vaultroot import INBOX, NEEDS_A_LOOK, SECRETS_FILE, VaultRoot
from household_vault.worker import Worker
from tests.conftest import (
    HOUSEHOLD_PASSWORD,
    MASTER_PASSWORD,
    AwareClock,
    drop,
    fileable,
)
from tests.fakes import FakeModels, FakeOcr, TruthModels, TruthPages

TS = "vault.test.ts.net"
ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel) Chrome/130 Mobile Safari/537.36"
IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148"

ORIENTATION = 0x0112
_TO_STORED = {
    1: lambda im: im,
    3: lambda im: im.transpose(Image.Transpose.ROTATE_180),
    6: lambda im: im.transpose(Image.Transpose.ROTATE_90),
    8: lambda im: im.transpose(Image.Transpose.ROTATE_270),
}


def _asymmetric_upright(bg: tuple[int, int, int] = (128, 128, 128)) -> Image.Image:
    """120 x 80 image with four distinct corner colours so any flip or rotation is caught."""
    img = Image.new("RGB", (120, 80), bg)
    img.paste((255, 0, 0), (0, 0, 24, 20))  # top-left: red
    img.paste((0, 255, 0), (96, 0, 120, 20))  # top-right: green
    img.paste((0, 0, 255), (0, 60, 24, 80))  # bottom-left: blue
    img.paste((255, 255, 0), (96, 60, 120, 80))  # bottom-right: yellow
    return img


def _oriented_jpeg(orientation: int, bg: tuple[int, int, int]) -> bytes:
    exif = Image.Exif()
    exif[ORIENTATION] = orientation
    buf = io.BytesIO()
    _TO_STORED[orientation](_asymmetric_upright(bg)).save(buf, format="JPEG", quality=95, exif=exif)
    return buf.getvalue()


def _png_bytes(color: tuple[int, int, int] = (20, 40, 60)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (120, 80), color).save(buf, format="PNG")
    return buf.getvalue()


def _heic_stub() -> bytes:
    return b"\x00\x00\x00\x18ftypheic\x00\x00\x00\x00mif1heic" + b"\x00" * 64


def _vault_files(vault: VaultRoot) -> list[str]:
    found: list[str] = []
    todo = [""]
    while todo:
        folder = todo.pop()
        for entry in vault.list_dir(folder) if folder else vault.list_root():
            rel = f"{folder}/{entry.name}" if folder else entry.name
            if entry.kind == "dir":
                todo.append(rel)
            else:
                found.append(rel)
    return sorted(found)


class _ReadsMaskedAs(TruthPages):
    """Truth pages for the card photos; the masked copy reads as the given lines."""

    def __init__(self, docs: list[SynthDoc], folder: Path, masked_lines: list[str]) -> None:
        super().__init__(docs, folder)
        self.masked_lines = masked_lines

    def read_pages(self, source: Any, sha256: str, password: str | None) -> list[PageText]:
        try:
            return super().read_pages(source, sha256, password)
        except ValueError:
            lines = [
                Line(text=t, bbox=(0.1, 0.1 + 0.1 * i, 0.9, 0.18 + 0.1 * i))
                for i, t in enumerate(self.masked_lines)
            ]
            return [PageText(page=0, width=1000, height=700, lines=lines)]


@pytest.fixture
def pipeline_card_set(tmp_path: Path) -> tuple[list[SynthDoc], Path]:
    out = tmp_path / "pipeline-cards"
    spec = replace(
        SETS["eval-v1"], outsider_rate=0.0, ambiguous_rate=0.0, missing_required_rate=0.0
    )
    docs = generate("eval-v1", out, splits=("test",), types=[DocType.card_front], spec=spec)
    return docs, out


@pytest.fixture
def pipeline_secrets_file(tmp_path: Path) -> bytes:
    root = tmp_path / "kdbx-vault"
    vault = VaultRoot(root, mode="dev")
    vault.mkdirs("Inbox")
    SecretsStore.create(vault, MASTER_PASSWORD)
    return vault.read_bytes(SECRETS_FILE)


@pytest.fixture
def make_pipeline(
    settings: Any, tmp_path: Path, clock: AwareClock, fast_hashing: None
) -> Iterator[Callable[..., AppState]]:
    built: list[AppState] = []

    def build(
        *,
        pages: PageReader | None = None,
        models: Any = None,
        secrets: bytes | None = None,
        unlock: bool = True,
    ) -> AppState:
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
        if secrets is not None:
            VaultRoot.from_settings(ready).write_atomic(SECRETS_FILE, secrets)
        s = build_app_state(
            ready,
            engines=Engines(pages or TruthPages(), models or TruthModels()),
            clock=clock,
        )
        s.store.set_setting(PASSWORD_KEY, hash_password(HOUSEHOLD_PASSWORD))
        if secrets is not None and unlock:
            s.gate.unlock(MASTER_PASSWORD)
        built.append(s)
        return s

    yield build
    for s in built:
        s.gate.lock()
        s.store.conn.close()


def _phone(
    app: Any, login: str = "a@x", ua: str = ANDROID, person: str | None = None
) -> TestClient:
    """A signed-in phone, which has said that it is `person`'s when one is given."""
    client = TestClient(
        app, base_url=f"https://{TS}", headers={"Tailscale-User-Login": login, "User-Agent": ua}
    )
    signed_in = client.post("/v1/session", json={"password": HOUSEHOLD_PASSWORD})
    assert signed_in.status_code == 200
    if person is not None:
        said = f"/v1/devices/{signed_in.json()['device']['id']}/person"
        assert client.put(said, json={"person": person}).status_code == 200
    return client


def _post_paper(client: TestClient, client_id: str, pages: list[tuple[str, bytes]]) -> Any:
    files = [("page", (name, payload, "application/octet-stream")) for name, payload in pages]
    return client.post("/v1/papers", data={"client_id": client_id}, files=files)


def test_same_paper_from_two_devices_files_once(make_pipeline: Callable[..., AppState]) -> None:
    s = make_pipeline()
    app = create_app(s, start_worker=False)
    dev_a = _phone(app, "a@x", ANDROID)
    dev_b = _phone(app, "b@x", IPHONE)

    invoice = fileable(DocType.tax_invoice, variant="photo")
    cid_a, cid_b = str(uuid4()), str(uuid4())
    assert _post_paper(dev_a, cid_a, [("a.jpg", invoice.data)]).status_code == 201
    assert _post_paper(dev_b, cid_b, [("b.jpg", invoice.data)]).status_code == 201

    s.worker.drain()

    assert len(s.store.documents_of_type(DocType.tax_invoice)) == 1
    (dup_item,) = s.store.items(["asked"])
    assert dup_item.reasons == [Reason.duplicate]
    assert not (s.staging.root / cid_a).exists()
    assert (s.staging.root / cid_b).is_dir()

    statuses = {p["client_id"]: p for p in dev_a.get(f"/v1/papers?ids={cid_a},{cid_b}").json()}
    assert statuses[cid_a]["state"] == "filed"
    assert statuses[cid_b]["state"] == "needs-answer"


def test_inbox_and_app_copy_file_once(make_pipeline: Callable[..., AppState]) -> None:
    s = make_pipeline()
    app = create_app(s, start_worker=False)
    dev = _phone(app)

    # First: app copy files (joined into PDF), then same original photo arrives in Drive Inbox.
    photo_doc = fileable(DocType.tax_invoice, variant="photo")
    cid = str(uuid4())
    assert _post_paper(dev, cid, [("bill.jpg", photo_doc.data)]).status_code == 201
    s.worker.drain()
    assert len(s.store.documents_of_type(DocType.tax_invoice)) == 1

    drop(s.vault, "bill.jpg", photo_doc.data)
    s.worker.drain()
    assert len(s.store.documents_of_type(DocType.tax_invoice)) == 1
    assert [i.reasons for i in s.store.items(["asked"])] == [[Reason.duplicate]]

    # Second: PDF dropped in Drive Inbox first, then same PDF uploaded from the app.
    pdf_doc = fileable(DocType.warranty_card, variant="clean")
    drop(s.vault, "warranty.pdf", pdf_doc.data)
    s.worker.drain()
    assert len(s.store.documents_of_type(DocType.warranty_card)) == 1

    cid2 = str(uuid4())
    assert _post_paper(dev, cid2, [("warranty.pdf", pdf_doc.data)]).status_code == 201
    s.worker.drain()
    assert len(s.store.documents_of_type(DocType.warranty_card)) == 1
    asked_reasons = [i.reasons for i in s.store.items(["asked"])]
    assert len(asked_reasons) == 2 and all(r == [Reason.duplicate] for r in asked_reasons)


def test_a_heic_page_is_staged_and_joined(
    make_pipeline: Callable[..., AppState], monkeypatch: pytest.MonkeyPatch
) -> None:
    heic_bytes = _heic_stub()
    png_bytes = _png_bytes((30, 60, 90))
    converted_calls: list[bytes] = []

    def fake_convert(data: bytes) -> bytes:
        converted_calls.append(data)
        return png_bytes

    monkeypatch.setattr(reading_heic, "heic_to_png", fake_convert)
    monkeypatch.setattr(reading_pipeline, "heic_to_png", fake_convert)
    monkeypatch.setattr(reading_engines, "heic_to_png", fake_convert)

    models = FakeModels(
        "tax_invoice",
        json.dumps(
            {
                "seller": "Croma",
                "invoice_date": "2026-11-10",
                "amount": 1200.0,
                "buyer": "Ravi Kumar Rao",
            }
        ),
    )
    s = make_pipeline(
        pages=VisionPageReader(FakeOcr(text="Tax invoice Ravi Kumar Rao")),
        models=models,
    )
    app = create_app(s, start_worker=False)
    dev = _phone(app)

    cid = str(uuid4())
    assert _post_paper(dev, cid, [("page.heic", heic_bytes)]).status_code == 201
    assert s.staging.pages(cid) == [(FileKind.heic, heic_bytes)]

    s.worker.drain()

    (doc,) = s.store.documents_of_type(DocType.tax_invoice)
    assert doc.rel_path.endswith(".pdf")
    assert len(converted_calls) >= 1 and all(c == heic_bytes for c in converted_calls)
    assert not (s.staging.root / cid).exists()

    filed_pdf = s.vault.read_bytes(doc.rel_path)
    pdf = pdfium.PdfDocument(filed_pdf)
    try:
        assert len(pdf) == 1
        assert pdf[0].get_size() == (120.0, 80.0)
    finally:
        pdf.close()


def test_joined_pdf_keeps_page_order_and_orientation(
    make_pipeline: Callable[..., AppState],
) -> None:
    bgs = [(40, 40, 40), (110, 110, 110), (190, 190, 190)]
    orientations = [6, 8, 3]
    jpegs = [_oriented_jpeg(o, bg) for o, bg in zip(orientations, bgs, strict=True)]

    models = FakeModels(
        "tax_invoice",
        json.dumps(
            {
                "seller": "Star Mart",
                "invoice_date": "2026-11-12",
                "amount": 250.0,
                "buyer": "Ravi Kumar Rao",
            }
        ),
    )
    s = make_pipeline(
        pages=VisionPageReader(FakeOcr(text="Tax invoice Ravi Kumar Rao")),
        models=models,
    )
    app = create_app(s, start_worker=False)
    dev = _phone(app)

    cid = str(uuid4())
    pages = [(f"p{i}.jpg", data) for i, data in enumerate(jpegs)]
    assert _post_paper(dev, cid, pages).status_code == 201

    s.worker.drain()

    (doc,) = s.store.documents_of_type(DocType.tax_invoice)
    assert doc.rel_path.endswith(".pdf")
    assert not (s.staging.root / cid).exists()

    pdf_bytes = s.vault.read_bytes(doc.rel_path)
    for jpeg in jpegs:
        assert without_metadata(jpeg) in pdf_bytes  # pixels as sent, metadata gone
    assert b"Exif\x00\x00" not in pdf_bytes

    pdf = pdfium.PdfDocument(pdf_bytes)
    try:
        assert len(pdf) == 3
        for idx, bg in enumerate(bgs):
            assert pdf[idx].get_size() == (120.0, 80.0)
            rendered = pdf[idx].render(scale=1).to_pil().convert("RGB")
            assert rendered.size == (120, 80)
            tl = rendered.getpixel((6, 6))
            tr = rendered.getpixel((114, 6))
            bl = rendered.getpixel((6, 74))
            br = rendered.getpixel((114, 74))
            center = rendered.getpixel((60, 40))
            assert tl[0] > 220 and tl[1] < 30 and tl[2] < 30
            assert tr[1] > 220 and tr[0] < 30 and tr[2] < 30
            assert bl[2] > 220 and bl[0] < 30 and bl[1] < 30
            assert br[0] > 220 and br[1] > 220 and br[2] < 30
            assert all(abs(center[c] - bg[c]) <= 12 for c in range(3))
    finally:
        pdf.close()


def test_staged_card_photo_goes_to_keepass_and_staging_is_removed(
    make_pipeline: Callable[..., AppState],
    pipeline_card_set: tuple[list[SynthDoc], Path],
    pipeline_secrets_file: bytes,
) -> None:
    docs, folder = pipeline_card_set
    card_doc = next(d for d in docs if d.doc_id == "card_front-10-photo")
    card_files = [(folder / name).read_bytes() for name in card_doc.files]
    assert len(card_files) == 2  # front and back
    card_number = str(card_doc.fields["number"])
    card_cvv = str(card_doc.fields["cvv"])

    s = make_pipeline(
        pages=_ReadsMaskedAs(docs, folder, []),
        models=TruthModels(docs, folder),
        secrets=pipeline_secrets_file,
        unlock=True,
    )
    app = create_app(s, start_worker=False)
    dev = _phone(app)

    cid = str(uuid4())
    r = _post_paper(dev, cid, [("front.jpg", card_files[0]), ("back.jpg", card_files[1])])
    assert r.status_code == 201

    s.worker.drain()

    (doc,) = s.store.documents_of_type(DocType.card_front)
    assert doc.rel_path.startswith(card_doc.folder + "/")
    assert doc.rel_path.endswith(".jpg")
    assert doc.secret_ref is not None
    assert not (s.staging.root / cid).exists()
    assert s.store.staged_name(doc.item_id) is None

    secrets = s.gate.store()
    fields = secrets.entry_fields(doc.secret_ref)
    assert fields["number"] == card_number
    assert fields["cvv"] == card_cvv
    names = secrets.attachment_names(doc.secret_ref)
    assert names == ["front.jpg", "back.jpg"]
    assert secrets.attachment(doc.secret_ref, "front.jpg") == card_files[0]
    assert secrets.attachment(doc.secret_ref, "back.jpg") == card_files[1]

    for rel in _vault_files(s.vault):
        if rel != SECRETS_FILE:
            data = s.vault.read_bytes(rel)
            for raw in card_files:
                assert raw not in data

    for log_file in s.settings.log_dir.rglob("*"):
        if log_file.is_file():
            raw_log = log_file.read_bytes()
            for raw in card_files:
                assert raw not in raw_log

    stored = read_record(s.vault, doc.id)
    assert doc.fields["cvv"] is None and doc.fields["number"] is None
    assert card_cvv not in [ln.text for page in stored.pages for ln in page.lines]
    item = s.store.item(doc.item_id)
    assert item.reading is not None
    assert card_cvv not in [ln["text"] for p in item.reading["pages"] for ln in p["lines"]]

    assert (
        scan_outputs(
            s.vault,
            s.settings.db_path,
            s.settings.log_dir,
            known_secrets=[card_number, MASTER_PASSWORD],
        )
        == []
    )


def test_staged_card_photo_waits_for_the_secrets_file(
    make_pipeline: Callable[..., AppState],
    pipeline_card_set: tuple[list[SynthDoc], Path],
    pipeline_secrets_file: bytes,
) -> None:
    docs, folder = pipeline_card_set
    card_doc = next(d for d in docs if d.doc_id == "card_front-5-photo")
    card_files = [(folder / name).read_bytes() for name in card_doc.files]
    card_number = str(card_doc.fields["number"])

    s = make_pipeline(
        pages=_ReadsMaskedAs(docs, folder, []),
        models=TruthModels(docs, folder),
        secrets=pipeline_secrets_file,
        unlock=False,
    )
    app = create_app(s, start_worker=False)
    dev = _phone(app)

    cid = str(uuid4())
    assert _post_paper(dev, cid, [("card.jpg", card_files[0])]).status_code == 201
    s.worker.drain()

    assert s.store.items(["waiting_secrets"])
    assert (s.staging.root / cid).is_dir()
    assert dev.get(f"/v1/papers?ids={cid}").json()[0]["state"] == "waiting-secrets"
    assert s.vault.list_dir(NEEDS_A_LOOK) == []
    assert not s.store.documents_of_type(DocType.card_front)

    assert s.gate.unlock(MASTER_PASSWORD) is None
    assert s.gate.is_open()
    s.worker.drain()

    (doc,) = s.store.documents_of_type(DocType.card_front)
    assert doc.secret_ref is not None
    assert s.gate.store().entry_fields(doc.secret_ref)["number"] == card_number
    assert not (s.staging.root / cid).exists()
    out = dev.get(f"/v1/papers?ids={cid}").json()[0]
    assert out["state"] == "filed" and out["document_id"] == doc.id


def test_staged_paper_waits_for_the_reader_and_drive(
    make_pipeline: Callable[..., AppState],
) -> None:
    # Part 1: ModelUnavailable keeps state reading and staging intact, then files when back.
    s = make_pipeline(models=TruthModels(down_first=1))
    app = create_app(s, start_worker=False)
    dev = _phone(app)

    policy = fileable(DocType.health_policy, variant="photo")
    cid1 = str(uuid4())
    assert _post_paper(dev, cid1, [("policy.jpg", policy.data)]).status_code == 201
    s.worker.drain()

    assert dev.get(f"/v1/papers?ids={cid1}").json()[0]["state"] == "reading"
    assert (s.staging.root / cid1).is_dir()

    s.worker.clock.advance(seconds=31)  # type: ignore[attr-defined]
    s.worker.drain()
    assert dev.get(f"/v1/papers?ids={cid1}").json()[0]["state"] == "filed"
    assert not (s.staging.root / cid1).exists()

    # Part 2: VaultGone keeps state reading and staging intact, then files once Drive comes back.
    invoice = fileable(DocType.tax_invoice, variant="photo")
    cid2 = str(uuid4())
    assert _post_paper(dev, cid2, [("inv.jpg", invoice.data)]).status_code == 201

    root = s.vault.root
    aside = Path(str(root) + "-unmounted")
    s.vault.mode = "app"
    os.rename(root, aside)
    try:
        s.worker.drain()
        assert dev.get(f"/v1/papers?ids={cid2}").json()[0]["state"] == "reading"
        assert (s.staging.root / cid2).is_dir()
    finally:
        os.rename(aside, root)
        s.vault.mode = "dev"

    s.worker.clock.advance(seconds=31)  # type: ignore[attr-defined]
    s.worker.drain()
    assert dev.get(f"/v1/papers?ids={cid2}").json()[0]["state"] == "filed"
    assert not (s.staging.root / cid2).exists()


def test_a_staged_paper_cut_off_by_a_stop_reads_again(
    make_pipeline: Callable[..., AppState],
) -> None:
    s = make_pipeline()
    app = create_app(s, start_worker=False)
    dev = _phone(app)

    doc1 = fileable(DocType.tax_invoice, variant="photo")
    doc2 = fileable(DocType.warranty_card, variant="photo")
    cid1, cid2 = str(uuid4()), str(uuid4())
    assert _post_paper(dev, cid1, [("a.jpg", doc1.data)]).status_code == 201
    assert _post_paper(dev, cid2, [("b.jpg", doc2.data)]).status_code == 201

    # Case 1: stopped mid-job while job was running and item was reading.
    job = s.store.claim_next(s.worker.clock())
    assert job is not None
    s.store.update_item(job.item_id, state="reading")

    # Case 2: item left in reading with no open job (finished/dropped job before restart).
    job2 = s.store.claim_next(s.worker.clock())
    assert job2 is not None
    s.store.update_item(job2.item_id, state="reading")
    s.store.finish(job2.id, "done")

    fresh = Worker(
        s.settings,
        s.vault,
        s.store,
        s.activity,
        s.engines,
        s.filer,
        s.cards,
        s.worker.clock,
        s.vectors,
        staging=s.staging,
    )
    fresh.start_up()
    fresh.drain()

    assert s.store.items(["asked"]) == []
    assert len(s.store.items(["filed"])) == 2
    assert not (s.staging.root / cid1).exists()
    assert not (s.staging.root / cid2).exists()
    statuses = {p["client_id"]: p for p in dev.get(f"/v1/papers?ids={cid1},{cid2}").json()}
    assert statuses[cid1]["state"] == "filed"
    assert statuses[cid2]["state"] == "filed"


def test_a_stop_between_staging_and_commit_leaves_no_orphan(
    make_pipeline: Callable[..., AppState],
) -> None:
    s = make_pipeline()
    app = create_app(s, start_worker=False)
    dev = _phone(app)

    # 1. Partial folder left before DB commit.
    partial_id = uuid4()
    s.staging.put(partial_id, [(FileKind.jpeg, b"\xff\xd8\xffpartial")])

    # 2. Committed orphan folder with no uploads row.
    orphan_id = uuid4()
    s.staging.put(orphan_id, [(FileKind.jpeg, b"\xff\xd8\xfforphan")])
    s.staging.commit(str(orphan_id))

    # 3. Finished (filed) upload whose staging folder survived a crash.
    filed_cid = str(uuid4())
    _post_paper(dev, filed_cid, [("filed.jpg", fileable(DocType.tax_invoice, "photo").data)])
    filed_item_id = s.store.items(["queued"])[-1].id
    s.store.update_item(filed_item_id, state="filed")

    # 4. Discarded upload whose staging folder survived.
    disc_cid = str(uuid4())
    _post_paper(dev, disc_cid, [("disc.jpg", fileable(DocType.warranty_card, "photo").data)])
    disc_item_id = s.store.items(["queued"])[-1].id
    s.store.update_item(disc_item_id, state="discarded")

    # 5, 6, 7. Active / unfinished uploads (queued, asked, waiting_secrets) must be kept.
    queued_cid, asked_cid, secrets_cid = str(uuid4()), str(uuid4()), str(uuid4())
    _post_paper(dev, queued_cid, [("q.jpg", fileable(DocType.health_policy, "photo").data)])
    _post_paper(dev, asked_cid, [("ask.jpg", fileable(DocType.lab_report, "photo").data)])
    asked_id = s.store.items(["queued"])[-1].id
    s.store.update_item(asked_id, state="asked")
    _post_paper(dev, secrets_cid, [("sec.jpg", fileable(DocType.card_front, "photo").data)])
    sec_id = s.store.items(["queued"])[-1].id
    s.store.update_item(sec_id, state="waiting_secrets")

    s.worker.sweep_staging()
    s.worker.start_up()

    assert not (s.staging.root / f"{partial_id}.partial").exists()
    assert not (s.staging.root / str(orphan_id)).exists()
    assert not (s.staging.root / filed_cid).exists()
    assert not (s.staging.root / disc_cid).exists()
    assert (s.staging.root / queued_cid).is_dir()
    assert (s.staging.root / asked_cid).is_dir()
    assert (s.staging.root / secrets_cid).is_dir()


def test_undo_of_an_app_paper_goes_to_inbox_and_card_undo_is_refused(
    make_pipeline: Callable[..., AppState],
    pipeline_card_set: tuple[list[SynthDoc], Path],
    pipeline_secrets_file: bytes,
) -> None:
    docs, folder = pipeline_card_set
    card_doc = next(d for d in docs if d.doc_id == "card_front-10-photo")
    card_files = [(folder / name).read_bytes() for name in card_doc.files]
    policy = fileable(DocType.health_policy, variant="photo")

    class _BothPages(PageReader):
        def __init__(self) -> None:
            self.card = _ReadsMaskedAs(docs, folder, [])
            self.default = TruthPages()

        def read_pages(self, source: Any, sha256: str, password: str | None) -> list[PageText]:
            try:
                return self.default.read_pages(source, sha256, password)
            except ValueError:
                return self.card.read_pages(source, sha256, password)

    class _BothModels(TruthModels):
        def __init__(self) -> None:
            super().__init__(docs, folder)
            self.default = TruthModels()

        def classify(self, ocr_text: str, sha256: str) -> str:
            try:
                return super().classify(ocr_text, sha256)
            except ValueError:
                return self.default.classify(ocr_text, sha256)

        def fill(self, doc_type: DocType, images: list[bytes], ocr_text: str, sha256: str) -> str:
            try:
                return super().fill(doc_type, images, ocr_text, sha256)
            except ValueError:
                return self.default.fill(doc_type, images, ocr_text, sha256)

    s = make_pipeline(
        pages=_BothPages(),
        models=_BothModels(),
        secrets=pipeline_secrets_file,
        unlock=True,
    )

    app = create_app(s, start_worker=False)
    dev = _phone(app)

    cid_paper = str(uuid4())
    cid_card = str(uuid4())
    assert _post_paper(dev, cid_paper, [("policy.jpg", policy.data)]).status_code == 201
    assert (
        _post_paper(
            dev, cid_card, [("front.jpg", card_files[0]), ("back.jpg", card_files[1])]
        ).status_code
        == 201
    )
    s.worker.drain()

    (paper_doc,) = s.store.documents_of_type(DocType.health_policy)
    (card_filed,) = s.store.documents_of_type(DocType.card_front)
    paper_sha = paper_doc.sha256

    # Non-card paper Undo puts the filed PDF back in Drive's Inbox as a waiting (held) item.
    r_undo = _phone(app, person=paper_doc.owner).post(f"/v1/documents/{paper_doc.id}/undo")
    assert r_undo.status_code == 200
    held = s.store.item(paper_doc.item_id)
    assert held.state == "held"
    assert held.rel_path is not None and held.rel_path.startswith(f"{INBOX}/")
    assert s.vault.sha256(held.rel_path) == paper_sha
    assert not s.vault.exists(paper_doc.rel_path)
    assert s.store.document(paper_doc.id) is None

    # Card paper Undo is refused, leaving the masked copy filed and Inbox untouched.
    r_card_undo = _phone(app, person=card_filed.owner).post(f"/v1/documents/{card_filed.id}/undo")
    assert r_card_undo.status_code == 409
    with pytest.raises(UndoError):
        s.actions.undo_document(card_filed.id)
    assert s.store.document(card_filed.id) is not None
    assert s.vault.exists(card_filed.rel_path)
    assert len(s.vault.list_dir(INBOX)) == 1


def test_waiting_answer_keeps_staging_until_answered_or_discarded(
    make_pipeline: Callable[..., AppState],
) -> None:
    s = make_pipeline(models=TruthModels(patch={"patient": "Anita Sharma"}))
    app = create_app(s, start_worker=False)
    dev = _phone(app, person="p1")

    # 1. Asked for missing/unknown person -> keeps staging until answered, then files and removes.
    rx = fileable(DocType.prescription, variant="photo")
    cid1 = str(uuid4())
    assert _post_paper(dev, cid1, [("rx.jpg", rx.data)]).status_code == 201
    s.worker.drain()

    (asked1,) = s.store.items(["asked"])
    assert (s.staging.root / cid1).is_dir()
    assert dev.get(f"/v1/papers?ids={cid1}").json()[0]["state"] == "needs-answer"

    assert (
        dev.post(
            f"/v1/needs-a-look/{asked1.id}/answer", json={"kind": "person", "value": "p2"}
        ).status_code
        == 200
    )
    assert (s.staging.root / cid1).is_dir()
    s.worker.drain()
    assert s.store.item(asked1.id).state == "filed"
    assert not (s.staging.root / cid1).exists()

    # 2. Asked and discarded -> removes staging copy.
    cid2 = str(uuid4())
    assert _post_paper(dev, cid2, [("rx2.jpg", rx.data)]).status_code == 201
    s.worker.drain()
    (asked2,) = s.store.items(["asked"])
    assert (s.staging.root / cid2).is_dir()
    assert (
        dev.post(
            f"/v1/needs-a-look/{asked2.id}/answer", json={"kind": "discard", "value": ""}
        ).status_code
        == 200
    )
    assert s.store.item(asked2.id).state == "discarded"
    assert not (s.staging.root / cid2).exists()

    # 3. Locked PDF uploaded via app -> keeps staging until unlocked, then files and removes.
    locked = fileable(DocType.health_policy, variant="locked")
    assert locked.doc.password is not None
    cid3 = str(uuid4())
    assert _post_paper(dev, cid3, [("locked.pdf", locked.data)]).status_code == 201
    s.worker.drain()
    (asked3,) = s.store.items(["asked"])
    assert asked3.reasons == [Reason.locked]
    assert (s.staging.root / cid3).is_dir()
    assert (
        dev.post(
            f"/v1/needs-a-look/{asked3.id}/unlock", json={"password": locked.doc.password}
        ).status_code
        == 200
    )
    s.worker.drain()
    assert s.store.item(asked3.id).state == "filed"
    assert not (s.staging.root / cid3).exists()


def test_discarding_a_paper_from_the_phone_needs_the_confirm_flag(
    make_pipeline: Callable[..., AppState],
) -> None:
    s = make_pipeline(models=TruthModels(patch={"patient": "Anita Sharma"}))
    dev = _phone(create_app(s, start_worker=False), person="p1")
    rx = fileable(DocType.prescription, variant="photo")
    cid = str(uuid4())
    assert _post_paper(dev, cid, [("rx.jpg", rx.data)]).status_code == 201
    s.worker.drain()
    (asked,) = s.store.items(["asked"])
    url = f"/v1/needs-a-look/{asked.id}/answer"

    unsure = dev.post(url, json={"kind": "discard", "value": ""})
    assert unsure.status_code == 409 and unsure.json() == {"detail": ONLY_COPY_HERE}
    assert (s.staging.root / cid).is_dir()
    sure = dev.post(url, json={"kind": "discard", "value": "", "confirm": True})
    assert sure.status_code == 200
    assert not (s.staging.root / cid).exists()


def test_sweep_between_put_and_commit_leaves_no_orphan_row_and_allows_resend(
    make_pipeline: Callable[..., AppState], monkeypatch: pytest.MonkeyPatch
) -> None:
    s = make_pipeline()
    app = create_app(s, start_worker=False)
    dev = _phone(app)

    invoice = fileable(DocType.tax_invoice, variant="photo")
    cid = str(uuid4())
    real_commit = s.staging.commit

    def sweep_before_commit(name: str) -> str:
        s.worker.sweep_staging()
        return real_commit(name)

    monkeypatch.setattr(s.staging, "commit", sweep_before_commit)
    r1 = _post_paper(dev, cid, [("inv.jpg", invoice.data)])
    assert not (200 <= r1.status_code < 300)
    with s.store.lock:
        assert s.store.conn.execute("select count(*) from uploads").fetchone()[0] == 0
        assert s.store.conn.execute("select count(*) from items").fetchone()[0] == 0
        assert s.store.conn.execute("select count(*) from jobs").fetchone()[0] == 0

    monkeypatch.undo()
    r2 = _post_paper(dev, cid, [("inv.jpg", invoice.data)])
    assert r2.status_code == 201
    s.worker.drain()
    assert len(s.store.documents_of_type(DocType.tax_invoice)) == 1
    assert not (s.staging.root / cid).exists()


def test_the_worker_never_claims_a_paper_before_its_pages_are_in_place(
    make_pipeline: Callable[..., AppState], monkeypatch: pytest.MonkeyPatch
) -> None:
    """The phone drops its copy on the 201, so a worker that wakes while the paper is being
    saved must not find a job whose photos are not there yet."""
    s = make_pipeline()
    invoice = fileable(DocType.tax_invoice, variant="photo")
    cid = uuid4()
    real_commit = s.staging.commit
    workers: list[threading.Thread] = []

    def commit_while_the_worker_wakes(name: str) -> str:
        worker = threading.Thread(target=s.worker.drain, daemon=True)
        workers.append(worker)
        worker.start()
        worker.join(0.5)
        return real_commit(name)

    monkeypatch.setattr(s.staging, "commit", commit_while_the_worker_wakes)
    receipt = s.papers.receive(cid, [("inv.jpg", invoice.data)], "dev-1")
    assert receipt.created is True
    workers[0].join(30)
    assert not workers[0].is_alive()
    s.worker.drain()
    assert s.store.item(receipt.item_id).state == "filed"
    assert not (s.staging.root / str(cid)).exists()


def test_a_stop_before_the_pages_are_in_place_leaves_no_row_behind(
    make_pipeline: Callable[..., AppState], monkeypatch: pytest.MonkeyPatch
) -> None:
    """A row without its pages would answer the phone's resend as received, and the phone would
    drop the only copy. Another connection sees what a stop at that point would keep."""
    s = make_pipeline()
    invoice = fileable(DocType.tax_invoice, variant="photo")
    db = s.store.conn.execute("pragma database_list").fetchone()[2]
    real_commit = s.staging.commit
    kept: list[int] = []

    def look_from_outside(name: str) -> str:
        with contextlib.closing(sqlite3.connect(db)) as other:
            kept.append(other.execute("select count(*) from uploads").fetchone()[0])
        return real_commit(name)

    monkeypatch.setattr(s.staging, "commit", look_from_outside)
    s.papers.receive(uuid4(), [("inv.jpg", invoice.data)], "dev-1")
    assert kept == [0]


def test_a_save_that_fails_after_the_pages_moved_is_undone_and_can_be_resent(
    make_pipeline: Callable[..., AppState], monkeypatch: pytest.MonkeyPatch
) -> None:
    s = make_pipeline()
    invoice = fileable(DocType.tax_invoice, variant="photo")
    cid = uuid4()
    real_commit = s.staging.commit

    def move_then_fail(name: str) -> str:
        real_commit(name)
        raise OSError("disk full")

    monkeypatch.setattr(s.staging, "commit", move_then_fail)
    with pytest.raises(OSError):
        s.papers.receive(cid, [("inv.jpg", invoice.data)], "dev-1")
    assert not (s.staging.root / str(cid)).exists()
    assert not (s.staging.root / f"{cid}.partial").exists()
    with s.store.lock:
        for table in ("uploads", "items", "jobs"):
            assert s.store.conn.execute(f"select count(*) from {table}").fetchone()[0] == 0

    monkeypatch.undo()
    assert s.papers.receive(cid, [("inv.jpg", invoice.data)], "dev-1").created is True
    s.worker.drain()
    assert len(s.store.documents_of_type(DocType.tax_invoice)) == 1


def test_the_pages_stay_until_the_filed_copy_verifies(
    make_pipeline: Callable[..., AppState], monkeypatch: pytest.MonkeyPatch
) -> None:
    s = make_pipeline()
    invoice = fileable(DocType.tax_invoice, variant="photo")
    cid = uuid4()
    receipt = s.papers.receive(cid, [("inv.jpg", invoice.data)], "dev-1")
    monkeypatch.setattr(s.filer, "_finish_clear", lambda item: False)
    s.worker.drain()
    assert s.store.item(receipt.item_id).state == "filed_pending_clear"
    assert (s.staging.root / str(cid)).is_dir()

    monkeypatch.undo()
    s.worker.start_up()
    assert s.store.item(receipt.item_id).state == "filed"
    assert not (s.staging.root / str(cid)).exists()


def test_failure_after_staging_commit_keeps_the_paper_and_a_resend_finds_it(
    make_pipeline: Callable[..., AppState], monkeypatch: pytest.MonkeyPatch
) -> None:
    from household_vault.intake import papers as papers_module

    s = make_pipeline()
    invoice = fileable(DocType.tax_invoice, variant="photo")
    cid = uuid4()
    real_state = papers_module.paper_state
    calls = {"n": 0}

    def fail_once(item: Any) -> Any:
        calls["n"] += 1
        if calls["n"] == 1:
            raise RuntimeError("after commit")
        return real_state(item)

    monkeypatch.setattr(papers_module, "paper_state", fail_once)
    with pytest.raises(RuntimeError):
        s.papers.receive(cid, [("inv.jpg", invoice.data)], "dev-1")
    assert (s.staging.root / str(cid)).is_dir()
    with s.store.lock:
        assert s.store.conn.execute("select count(*) from uploads").fetchone()[0] == 1

    again = s.papers.receive(cid, [("inv.jpg", invoice.data)], "dev-1")
    assert again.created is False
    s.worker.drain()
    assert len(s.store.documents_of_type(DocType.tax_invoice)) == 1
    assert not (s.staging.root / str(cid)).exists()


def test_lifespan_sweeps_staging_before_first_request(
    make_pipeline: Callable[..., AppState],
) -> None:
    s = make_pipeline()
    orphan_id = uuid4()
    partial_id = uuid4()
    s.staging.put(orphan_id, [(FileKind.jpeg, b"\xff\xd8\xfforphan")])
    s.staging.commit(str(orphan_id))
    s.staging.put(partial_id, [(FileKind.jpeg, b"\xff\xd8\xffpartial")])

    app = create_app(s, start_worker=False)
    with TestClient(app, base_url=f"https://{TS}") as client:
        assert client.get("/healthz").status_code == 200
        assert not (s.staging.root / str(orphan_id)).exists()
        assert not (s.staging.root / f"{partial_id}.partial").exists()


def test_start_up_failure_leaves_worker_loop_running(
    make_pipeline: Callable[..., AppState],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    import logging
    import threading

    s = make_pipeline()
    app = create_app(s, start_worker=False)
    dev = _phone(app)
    invoice = fileable(DocType.tax_invoice, variant="photo")
    cid = str(uuid4())
    assert _post_paper(dev, cid, [("inv.jpg", invoice.data)]).status_code == 201

    stop = threading.Event()
    original_drain = s.worker.drain

    def fail_start_up() -> None:
        raise RuntimeError("secret-boom-details")

    def drain_once(max_seconds: float = 600.0, stop: threading.Event | None = None) -> None:
        original_drain(max_seconds, stop)
        if stop is not None:
            stop.set()

    monkeypatch.setattr(s.worker, "start_up", fail_start_up)
    monkeypatch.setattr(s.worker, "drain", drain_once)
    with caplog.at_level(logging.WARNING, logger="household_vault.worker"):
        s.worker.run_forever(stop)

    assert len(s.store.documents_of_type(DocType.tax_invoice)) == 1
    assert "RuntimeError" in caplog.text
    assert "secret-boom-details" not in caplog.text


def test_heic_conversion_in_app_wiring_writes_under_staging_root(
    make_pipeline: Callable[..., AppState],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import subprocess
    import sys
    import tempfile

    s = make_pipeline(
        pages=VisionPageReader(FakeOcr(text="Tax invoice Ravi Kumar Rao")),
        models=FakeModels(
            "tax_invoice",
            json.dumps(
                {
                    "seller": "Croma",
                    "invoice_date": "2026-11-10",
                    "amount": 1200.0,
                    "buyer": "Ravi Kumar Rao",
                }
            ),
        ),
    )
    app = create_app(s, start_worker=False)
    dev = _phone(app)

    monkeypatch.setattr(sys, "platform", "darwin")
    created_dirs: list[Path] = []
    real_mkdtemp = tempfile.mkdtemp
    png_bytes = _png_bytes((30, 60, 90))

    def spy_mkdtemp(*args: Any, **kwargs: Any) -> str:
        made = real_mkdtemp(*args, **kwargs)
        created_dirs.append(Path(made))
        return made

    def fake_run(cmd: list[str], **kwargs: Any) -> subprocess.CompletedProcess[bytes]:
        out_path = Path(cmd[cmd.index("--out") + 1])
        out_path.write_bytes(png_bytes)
        return subprocess.CompletedProcess(cmd, 0, b"", b"")

    monkeypatch.setattr(reading_heic.tempfile, "mkdtemp", spy_mkdtemp)
    monkeypatch.setattr(reading_heic.subprocess, "run", fake_run)

    cid = str(uuid4())
    assert _post_paper(dev, cid, [("page.heic", _heic_stub())]).status_code == 201
    s.worker.drain()

    assert len(s.store.documents_of_type(DocType.tax_invoice)) == 1
    assert created_dirs
    for folder in created_dirs:
        assert folder.parent.resolve() == s.staging.root.resolve()
        assert folder.name.startswith(".heic-")
        assert not folder.exists()

    # Leftover .heic-* directory from a kill mid-sips is removed by sweep_staging.
    leftover = s.staging.root / ".heic-leftover"
    leftover.mkdir(parents=True, exist_ok=True)
    (leftover / "in.heic").write_bytes(b"card")
    s.worker.sweep_staging()
    assert not leftover.exists()


def test_duplicate_staged_label_is_readable_and_has_no_internal_id(
    make_pipeline: Callable[..., AppState],
) -> None:
    s = make_pipeline(models=TruthModels(patch={"patient": "Anita Sharma"}))
    app = create_app(s, start_worker=False)
    dev = _phone(app)

    rx = fileable(DocType.prescription, variant="photo")
    cid1, cid2 = str(uuid4()), str(uuid4())
    assert _post_paper(dev, cid1, [("scan.jpg", rx.data)]).status_code == 201
    assert _post_paper(dev, cid2, [("copy.jpg", rx.data)]).status_code == 201
    s.worker.drain()

    asked = s.store.items(["asked"])
    assert len(asked) == 2
    dup = next(i for i in asked if Reason.duplicate in i.reasons)
    assert dup.question is not None
    text = dup.question["text"]
    assert "scan.jpg (sent from the app)" in text
    assert "upload:" not in text

    assert s.actions.other_copy_path(dup) == "scan.jpg (sent from the app)"


def test_recover_of_staged_item_stopped_in_file_new(
    make_pipeline: Callable[..., AppState],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # 1. Stop before target bytes are written: recover requeues with staging kept, then files once.
    s = make_pipeline()
    app = create_app(s, start_worker=False)
    dev = _phone(app)

    doc1 = fileable(DocType.tax_invoice, variant="photo")
    cid1 = str(uuid4())
    assert _post_paper(dev, cid1, [("inv.jpg", doc1.data)]).status_code == 201

    def stop_write(*args: Any, **kwargs: Any) -> None:
        raise KeyboardInterrupt

    monkeypatch.setattr(s.filer, "_write_bytes", stop_write)
    with pytest.raises(KeyboardInterrupt):
        s.worker.drain()
    monkeypatch.undo()

    (filing_item,) = s.store.items(["filing"])
    assert (s.staging.root / cid1).is_dir()

    s.worker.start_up()
    assert s.store.item(filing_item.id).state == "queued"
    assert (s.staging.root / cid1).is_dir()

    s.worker.drain()
    assert len(s.store.documents_of_type(DocType.tax_invoice)) == 1
    assert s.store.item(filing_item.id).state == "filed"
    assert not (s.staging.root / cid1).exists()

    # 2. Stop after target bytes are written, before commit: start_up finishes & clears staging.
    doc2 = fileable(DocType.warranty_card, variant="photo")
    cid2 = str(uuid4())
    assert _post_paper(dev, cid2, [("w.jpg", doc2.data)]).status_code == 201

    def stop_commit(*args: Any, **kwargs: Any) -> Any:
        raise KeyboardInterrupt

    monkeypatch.setattr(s.filer, "_commit", stop_commit)
    with pytest.raises(KeyboardInterrupt):
        s.worker.drain()
    monkeypatch.undo()

    (filing2,) = s.store.items(["filing"])
    s.worker.start_up()
    assert s.store.item(filing2.id).state == "filed"
    assert len(s.store.documents_of_type(DocType.warranty_card)) == 1
    assert not (s.staging.root / cid2).exists()
    assert s.store.staged_name(filing2.id) is None


def test_paper_title_starts_as_filename_and_becomes_document_title(
    make_pipeline: Callable[..., AppState],
) -> None:
    s = make_pipeline()
    app = create_app(s, start_worker=False)
    dev = _phone(app)

    invoice = fileable(DocType.tax_invoice, variant="photo")
    cid = str(uuid4())
    created = _post_paper(dev, cid, [("bill-front.jpg", invoice.data)])
    assert created.status_code == 201
    assert created.json()["title"] == "bill-front.jpg"

    resent = _post_paper(dev, cid, [("bill-front.jpg", invoice.data)])
    assert resent.status_code == 200
    assert resent.json()["title"] == "bill-front.jpg"
    assert dev.get(f"/v1/papers?ids={cid}").json()[0]["title"] == "bill-front.jpg"
    assert dev.get("/v1/papers/recent").json()[0]["title"] == "bill-front.jpg"

    s.worker.drain()

    (doc,) = s.store.documents_of_type(DocType.tax_invoice)
    assert " - " in doc.description
    expected = doc.description.replace(" - ", ", ")
    by_id = dev.get(f"/v1/papers?ids={cid}").json()[0]
    assert by_id["state"] == "filed"
    assert by_id["title"] == expected
    recent = dev.get("/v1/papers/recent").json()[0]
    assert recent["state"] == "filed"
    assert recent["title"] == expected
    resent_filed = _post_paper(dev, cid, [("bill-front.jpg", invoice.data)])
    assert resent_filed.status_code == 200
    assert resent_filed.json()["state"] == "filed"
    assert resent_filed.json()["title"] == expected


def test_paper_title_formats_filed_description_and_falls_back_for_generic_document(
    make_pipeline: Callable[..., AppState],
) -> None:
    from uuid import UUID

    from tests.conftest import row as make_doc

    s = make_pipeline()
    app = create_app(s, start_worker=False)
    dev = _phone(app)

    invoice = fileable(DocType.tax_invoice, variant="photo")
    cid_policy = str(uuid4())
    r1 = _post_paper(dev, cid_policy, [("accident.jpg", invoice.data)])
    assert r1.status_code == 201
    item1 = r1.json()["item_id"]
    policy_doc = make_doc(
        "doc-acc",
        item_id=item1,
        doc_type=DocType.accident_policy,
        description="Accident policy - Western Ghats Life Assurance Limited",
        rel_path="Kiran Rao/Insurance/accident.pdf",
    )
    s.store.add_document(policy_doc, [("p3", "owner")], [])
    s.store.update_item(item1, state="filed", document_id=policy_doc.id)

    cid_generic = str(uuid4())
    other = fileable(DocType.warranty_card, variant="photo")
    r2 = _post_paper(dev, cid_generic, [("scan.jpg", other.data)])
    assert r2.status_code == 201
    item2 = r2.json()["item_id"]
    generic_doc = make_doc(
        "doc-gen",
        item_id=item2,
        doc_type=DocType.other,
        description="Document",
        rel_path="Kiran Rao/Other/scan.pdf",
    )
    s.store.add_document(generic_doc, [("p3", "owner")], [])
    s.store.update_item(item2, state="filed", document_id=generic_doc.id)

    statuses = {
        p["client_id"]: p for p in dev.get(f"/v1/papers?ids={cid_policy},{cid_generic}").json()
    }
    assert statuses[cid_policy]["title"] == "Accident policy, Western Ghats Life Assurance Limited"
    assert statuses[cid_generic]["title"] == "scan.jpg"
    assert s.papers.status([UUID(cid_policy)])[0].title == (
        "Accident policy, Western Ghats Life Assurance Limited"
    )
    assert (
        s.papers.receive(UUID(cid_generic), [("scan.jpg", other.data)], "dev").title == "scan.jpg"
    )


def test_deferred_paper_reason_mappings_and_zero_attempts(
    make_pipeline: Callable[..., AppState],
) -> None:
    from household_vault.activity import Step
    from household_vault.reading.ollama import ModelUnavailable
    from household_vault.worker import FOLDER_GONE, READER_DOWN, VAULT_AWAY

    class DownPages(TruthPages):
        def read_pages(self, *args: Any, **kwargs: Any) -> Any:
            raise ModelUnavailable("Ollama is not running")

    s = make_pipeline(pages=DownPages())
    app = create_app(s, start_worker=False)
    dev = _phone(app)

    invoice = fileable(DocType.tax_invoice, variant="photo")
    fresh_cid = str(uuid4())
    r_fresh = _post_paper(dev, fresh_cid, [("fresh.jpg", invoice.data)])
    assert r_fresh.status_code == 201
    # Attempts == 0: queued paper has no reason even if an activity row exists.
    s.activity.record(r_fresh.json()["item_id"], Step.waiting, "waiting", READER_DOWN)
    assert dev.get(f"/v1/papers?ids={fresh_cid}").json()[0]["reason"] is None

    # Real worker deferral on ModelUnavailable sets attempts > 0 and activity READER_DOWN.
    s.worker.drain()
    reader_down = dev.get(f"/v1/papers?ids={fresh_cid}").json()[0]
    assert reader_down["state"] == "reading"
    assert reader_down["reason"] == "Waiting for the reader on the Mac. Arca tries again by itself."

    expected_by_detail = [
        (VAULT_AWAY, "Waiting for the vault folder on the Mac to come back."),
        (FOLDER_GONE, "Waiting for its folder on the Mac to come back."),
        ("Some other mac wait", "Waiting on the Mac. Arca tries again by itself."),
    ]
    for idx, (detail, expected) in enumerate(expected_by_detail):
        cid = str(uuid4())
        r = _post_paper(dev, cid, [(f"wait-{idx}.jpg", invoice.data)])
        assert r.status_code == 201
        item_id = r.json()["item_id"]
        with s.store.transaction():
            s.store.conn.execute(
                "update jobs set attempts = 1 where item_id = ? and state = 'queued'",
                (item_id,),
            )
        s.activity.record(item_id, Step.waiting, "waiting", detail)
        by_id = dev.get(f"/v1/papers?ids={cid}").json()[0]
        assert by_id["state"] == "reading"
        assert by_id["reason"] == expected
        recent = next(p for p in dev.get("/v1/papers/recent").json() if p["client_id"] == cid)
        assert recent["reason"] == expected
