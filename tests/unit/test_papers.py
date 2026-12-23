"""Unit tests for paper intake, state mapping, validation, and failure cleanup."""

from __future__ import annotations

import io
from pathlib import Path
from typing import get_args
from uuid import uuid4

import pytest
from PIL import Image

from household_vault.activity import Activity
from household_vault.db import ItemState
from household_vault.intake.papers import (
    MAX_PAPER_BYTES,
    MAX_UPLOAD_BYTES,
    PaperIntake,
    PaperState,
    PaperTooLargeError,
    PaperValidationError,
    UnsupportedPageError,
    paper_state,
)
from household_vault.intake.sniff import FileKind
from household_vault.intake.staging import Staging
from household_vault.reasons import Reason
from tests.conftest import AwareClock, item_id, row


def _jpeg_bytes(color: tuple[int, int, int] = (200, 210, 220)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (40, 60), color).save(buf, format="JPEG")
    return buf.getvalue()


def test_paper_states_map_to_the_phone_words(store) -> None:
    expected: dict[ItemState, PaperState] = {
        "queued": "reading",
        "reading": "reading",
        "filing": "reading",
        "undoing": "reading",
        "moving": "reading",
        "removing": "filed",
        "filed_pending_clear": "filed",
        "filed": "filed",
        "asked": "needs-answer",
        "held": "needs-answer",
        "waiting_secrets": "waiting-secrets",
        "gone": "not-read",
        "discarded": "not-read",
    }
    assert set(expected) == set(get_args(ItemState))
    iid = item_id(store)
    for raw_state, phone_word in expected.items():
        store.update_item(iid, state=raw_state)
        assert paper_state(store.item(iid)) == phone_word


def test_receive_rolls_back_partial_staging_on_db_failure(
    store, vault, tmp_path: Path, clock: AwareClock, monkeypatch: pytest.MonkeyPatch
) -> None:
    staging = Staging(tmp_path / "staging")
    intake = PaperIntake(store, staging, clock, Activity(store, vault, clock))
    cid = uuid4()

    def boom(*args: object, **kwargs: object) -> None:
        raise RuntimeError("disk full")

    monkeypatch.setattr(store, "enqueue", boom)

    with pytest.raises(RuntimeError, match="disk full"):
        intake.receive(cid, [("p1.jpg", _jpeg_bytes())], "dev1")

    assert not (staging.root / f"{cid}.partial").exists()
    assert not (staging.root / str(cid)).exists()
    assert store.items(["queued"]) == []


def test_receive_returns_existing_row_without_staging_again(
    store, vault, tmp_path: Path, clock: AwareClock
) -> None:
    staging = Staging(tmp_path / "staging")
    intake = PaperIntake(store, staging, clock, Activity(store, vault, clock))
    cid = uuid4()
    jpeg = _jpeg_bytes()

    winning_item = store.add_item("a" * 64, "winner.jpg", None, clock(), origin="upload")
    store.conn.execute(
        "insert into uploads (client_id, item_id, device_id, staged, pages, created_at)"
        " values (?, ?, ?, ?, ?, ?)",
        (str(cid), winning_item.id, "dev-winner", str(cid), 1, clock().isoformat()),
    )
    receipt = intake.receive(cid, [("p1.jpg", jpeg)], "dev-loser")
    assert receipt.created is False
    assert receipt.item_id == winning_item.id
    assert not (staging.root / f"{cid}.partial").exists()
    assert not (staging.root / str(cid)).exists()


def test_receive_integrity_error_removes_partial_and_returns_winner(
    store, vault, tmp_path: Path, clock: AwareClock, monkeypatch: pytest.MonkeyPatch
) -> None:
    staging = Staging(tmp_path / "staging")
    intake = PaperIntake(store, staging, clock, Activity(store, vault, clock))
    cid = uuid4()
    jpeg = _jpeg_bytes()

    winner = store.add_item("b" * 64, "winner.jpg", None, clock(), origin="upload")
    store.conn.execute(
        "insert into uploads (client_id, item_id, device_id, staged, pages, created_at)"
        " values (?, ?, ?, ?, ?, ?)",
        (str(cid), winner.id, "dev-winner", str(cid), 1, clock().isoformat()),
    )

    calls = 0
    real_lookup = intake._find_upload

    def miss_first(target: object) -> object:
        nonlocal calls
        calls += 1
        if calls == 1:
            return None
        return real_lookup(target)  # type: ignore[arg-type]

    monkeypatch.setattr(intake, "_find_upload", miss_first)

    before_items = store.conn.execute("select count(*) from items").fetchone()[0]
    receipt = intake.receive(cid, [("p1.jpg", jpeg)], "dev-loser")
    after_items = store.conn.execute("select count(*) from items").fetchone()[0]

    assert receipt.created is False
    assert receipt.item_id == winner.id
    assert after_items == before_items  # rolled back loser's item
    assert not (staging.root / f"{cid}.partial").exists()


def test_receive_rejects_mixed_pdf_and_photos_or_multiple_pdfs(
    store, vault, tmp_path: Path, clock: AwareClock, clean_pdf_bytes: bytes
) -> None:
    staging = Staging(tmp_path / "staging")
    intake = PaperIntake(store, staging, clock, Activity(store, vault, clock))
    jpeg = _jpeg_bytes()

    with pytest.raises(PaperValidationError):
        intake.receive(uuid4(), [("doc.pdf", clean_pdf_bytes), ("p.jpg", jpeg)], "dev1")

    with pytest.raises(PaperValidationError):
        intake.receive(uuid4(), [("a.pdf", clean_pdf_bytes), ("b.pdf", clean_pdf_bytes)], "dev1")

    with pytest.raises(PaperValidationError):
        intake.receive(uuid4(), [], "dev1")

    assert list(staging.root.glob("*")) == [] if staging.root.exists() else True


def test_receive_rejects_unsupported_and_oversized_inputs(
    store, vault, tmp_path: Path, clock: AwareClock
) -> None:
    staging = Staging(tmp_path / "staging")
    intake = PaperIntake(store, staging, clock, Activity(store, vault, clock))

    with pytest.raises(UnsupportedPageError):
        intake.receive(uuid4(), [("doc.docx", b"PK\x03\x04not-a-pdf")], "dev1")

    with pytest.raises(PaperTooLargeError):
        intake.receive(uuid4(), [("big.jpg", b"\xff\xd8\xff" + b"\0" * MAX_UPLOAD_BYTES)], "dev1")

    # 5 pages of 21 MB each: each under 25 MB, total > 100 MB.
    chunk = b"\xff\xd8\xff" + b"\0" * (21 * 1024 * 1024)
    assert len(chunk) <= MAX_UPLOAD_BYTES
    assert 5 * len(chunk) > MAX_PAPER_BYTES
    with pytest.raises(PaperTooLargeError):
        intake.receive(uuid4(), [(f"p{i}.jpg", chunk) for i in range(5)], "dev1")


def test_status_returns_document_where_and_reason(
    store, vault, tmp_path: Path, clock: AwareClock
) -> None:
    staging = Staging(tmp_path / "staging")
    intake = PaperIntake(store, staging, clock, Activity(store, vault, clock))

    filed_cid = uuid4()
    r1 = intake.receive(filed_cid, [("a.jpg", _jpeg_bytes((1, 2, 3)))], "dev1")
    doc = row("doc-1", item_id=r1.item_id, rel_path="Ravi Kumar Rao/Insurance/policy.pdf")
    store.add_document(doc, [("p1", "owner")], [])
    store.update_item(r1.item_id, state="filed", document_id=doc.id)

    asked_cid = uuid4()
    r2 = intake.receive(asked_cid, [("b.jpg", _jpeg_bytes((4, 5, 6)))], "dev1")
    store.update_item(
        r2.item_id,
        state="asked",
        reasons=[Reason.person_unknown],
        question={"reason": "person_unknown", "text": "Whose is it?"},
    )

    statuses = intake.status([asked_cid, filed_cid, uuid4()])
    assert [(s.client_id, s.state, s.document_id, s.where, s.reason) for s in statuses] == [
        (asked_cid, "needs-answer", None, None, "Whose is it?"),
        (filed_cid, "filed", "doc-1", "Ravi Kumar Rao/Insurance", None),
    ]
    assert staging.pages(str(filed_cid))[0][0] == FileKind.jpeg


def test_reason_of_contract_for_all_paper_states(
    store, vault, tmp_path: Path, clock: AwareClock
) -> None:
    staging = Staging(tmp_path / "staging")
    intake = PaperIntake(store, staging, clock, Activity(store, vault, clock))

    # 1. asked with question -> stored question text
    c_asked = uuid4()
    r_asked = intake.receive(c_asked, [("a.jpg", _jpeg_bytes((1, 1, 1)))], "dev1")
    store.update_item(
        r_asked.item_id,
        state="asked",
        reasons=[Reason.duplicate],
        question={"reason": "duplicate", "text": "This is the same file as x.pdf."},
    )

    # 2. asked without question -> None (never enum value)
    c_no_q = uuid4()
    r_no_q = intake.receive(c_no_q, [("b.jpg", _jpeg_bytes((2, 2, 2)))], "dev1")
    store.update_item(r_no_q.item_id, state="asked", reasons=[Reason.person_unknown], question=None)

    # 3. held -> plain sentence (never enum)
    c_held = uuid4()
    r_held = intake.receive(c_held, [("c.jpg", _jpeg_bytes((3, 3, 3)))], "dev1")
    store.update_item(r_held.item_id, state="held", reasons=[Reason.person_unknown], question=None)

    # 4. discarded duplicate that still holds old question -> fixed discarded sentence
    c_disc = uuid4()
    r_disc = intake.receive(c_disc, [("d.jpg", _jpeg_bytes((4, 4, 4)))], "dev1")
    store.update_item(
        r_disc.item_id,
        state="discarded",
        reasons=[Reason.duplicate],
        question={"reason": "duplicate", "text": "This is the same file as x.pdf."},
    )

    # 5. gone -> fixed gone sentence (never enum or old question)
    c_gone = uuid4()
    r_gone = intake.receive(c_gone, [("e.jpg", _jpeg_bytes((5, 5, 5)))], "dev1")
    store.update_item(
        r_gone.item_id,
        state="gone",
        reasons=[Reason.read_failed],
        question={"reason": "read_failed", "text": "Old question"},
    )

    # 6. waiting_secrets -> None
    c_sec = uuid4()
    r_sec = intake.receive(c_sec, [("f.jpg", _jpeg_bytes((6, 6, 6)))], "dev1")
    store.update_item(r_sec.item_id, state="waiting_secrets", reasons=[Reason.card_unreadable])

    by_id = {
        s.client_id: s for s in intake.status([c_asked, c_no_q, c_held, c_disc, c_gone, c_sec])
    }
    assert by_id[c_asked].reason == "This is the same file as x.pdf."
    assert by_id[c_no_q].reason is None
    assert by_id[c_held].reason is not None and "person_unknown" not in by_id[c_held].reason
    assert by_id[c_disc].reason is not None
    assert "same file" not in by_id[c_disc].reason and "duplicate" not in by_id[c_disc].reason
    assert by_id[c_gone].reason is not None
    assert "Old question" not in by_id[c_gone].reason and "read_failed" not in by_id[c_gone].reason
    assert by_id[c_sec].reason is None
