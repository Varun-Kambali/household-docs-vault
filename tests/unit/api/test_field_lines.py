"""GET /v1/documents/{id}: where each stored field is printed, found the way answers cite it."""

import json
from datetime import date

import pytest

from household_vault.db import DocumentRow, StoredLine
from household_vault.doctypes import DocType
from household_vault.fieldlines import field_lines_of


def set_doc(state, doc_id, fields, lines):
    """Give a filed document these fields and these lines (page, text), top to bottom."""
    with state.store.lock, state.store.transaction():
        state.store.conn.execute(
            "update documents set fields = ? where id = ?", (json.dumps(fields), doc_id)
        )
        state.store.conn.execute("delete from lines where document_id = ?", (doc_id,))
        seen: dict[int, int] = {}
        for page, text in lines:
            idx = seen.get(page, 0)
            seen[page] = idx + 1
            state.store.conn.execute(
                "insert into lines values (?, ?, ?, ?, ?, null)",
                (
                    doc_id,
                    page,
                    idx,
                    text,
                    json.dumps([0.1, 0.1 * (idx + 1), 0.9, 0.1 * (idx + 1) + 0.05]),
                ),
            )


def test_field_lines_point_at_the_line_that_prints_each_value(
    search_client, search_state, filed_ids
):
    d = filed_ids[0]
    set_doc(
        search_state,
        d,
        {"seller": "Rajesh Electronics", "invoice_number": "INV-2041", "note": None},
        [(0, "TAX INVOICE"), (0, "Rajesh Electronics"), (0, "Invoice No INV-2041")],
    )
    got = search_client.get(f"/v1/documents/{d}").json()["field_lines"]
    assert got["seller"] == {"page": 1, "lines": [1]}
    assert got["invoice_number"] == {"page": 1, "lines": [2]}
    assert "note" not in got


def test_a_value_printed_twice_takes_the_first_page_and_first_line(
    search_client, search_state, filed_ids
):
    d = filed_ids[0]
    set_doc(
        search_state,
        d,
        {"seller": "Rajesh Electronics"},
        [
            (0, "Header"),
            (1, "Rajesh Electronics"),
            (1, "Rajesh Electronics"),
            (2, "Rajesh Electronics"),
        ],
    )
    got = search_client.get(f"/v1/documents/{d}").json()["field_lines"]
    assert got["seller"] == {"page": 2, "lines": [0]}


def test_a_field_nothing_prints_is_absent(search_client, search_state, filed_ids):
    d = filed_ids[0]
    set_doc(search_state, d, {"seller": "Zzyzx Traders"}, [(0, "Something else entirely")])
    assert search_client.get(f"/v1/documents/{d}").json()["field_lines"] == {}


def test_a_card_document_gets_no_field_lines(search_client, search_state, filed_ids):
    d = filed_ids[0]
    set_doc(search_state, d, {"bank": "Axis Bank"}, [(0, "Axis Bank")])
    sha = search_state.store.document(d).sha256
    with search_state.store.lock:
        search_state.store.conn.execute(
            "update items set overrides = json_set(overrides, '$.was_card', 1) where sha256 = ?",
            (sha,),
        )
        search_state.store.conn.commit()
    assert search_client.get(f"/v1/documents/{d}").json()["field_lines"] == {}


def test_a_card_type_gets_no_field_lines(search_client, search_state, filed_ids):
    d = filed_ids[0]
    set_doc(search_state, d, {"bank": "Axis Bank"}, [(0, "Axis Bank")])
    with search_state.store.lock:
        search_state.store.conn.execute(
            "update documents set doc_type = 'card_front' where id = ?", (d,)
        )
        search_state.store.conn.commit()
    assert search_client.get(f"/v1/documents/{d}").json()["field_lines"] == {}


def test_a_secret_field_gets_no_line():
    doc = DocumentRow(
        id="x",
        item_id=1,
        doc_type=DocType.card_front,
        owner="a",
        area="cards",
        rel_path="a.pdf",
        sha256="s",
        doc_date=date(2026, 1, 1),
        date_source="document",
        description="",
        fields={"bank": "Axis Bank", "number": "4111111111111111", "cvv": "123"},
    )
    lines = [
        StoredLine(0, 0, "Axis Bank", (0.1, 0.1, 0.9, 0.2)),
        StoredLine(0, 1, "4111 1111 1111 1111", (0.1, 0.2, 0.9, 0.3)),
        StoredLine(0, 2, "CVV 123", (0.1, 0.3, 0.9, 0.4)),
    ]
    got = field_lines_of(doc, lines)
    assert set(got) == {"bank"}


@pytest.mark.parametrize("none", [[], None])
def test_a_document_with_no_lines_has_no_field_lines(none):
    doc = DocumentRow(
        id="x",
        item_id=1,
        doc_type=DocType.tax_invoice,
        owner="a",
        area="bills",
        rel_path="a.pdf",
        sha256="s",
        doc_date=date(2026, 1, 1),
        date_source="document",
        description="",
        fields={"seller": "Rajesh"},
    )
    assert field_lines_of(doc, []) == {}


def _first_by_locate(doc, lines):
    """The per-field path as it was: `locate` on the raw lines for each field."""
    from household_vault.schemas import SCHEMAS
    from household_vault.schemas._coerce import field_kind, secret_fields
    from household_vault.search.answer import locate

    schema = SCHEMAS.get(doc.doc_type)
    secret = secret_fields(schema) if schema else frozenset()
    out = {}
    for name, value in doc.fields.items():
        if name in secret:
            continue
        kind = field_kind(schema, name) if schema and name in schema.model_fields else "text"
        refs = locate(value, kind, lines)
        if refs:
            first = min(refs, key=lambda r: (r.page, r.idx))
            out[name] = (first.page + 1, [first.idx])
    return out


def test_shared_normalisation_gives_the_same_lines_as_locating_each_field_alone():
    from evals.search_set import search_vault_docs

    checked = 0
    for split in ("val", "test"):
        for synth in search_vault_docs(split):  # type: ignore[arg-type]
            lines = [
                StoredLine(ln.page, i, ln.text, tuple(ln.bbox))  # type: ignore[arg-type]
                for page in sorted({ln.page for ln in synth.lines})
                for i, ln in enumerate(x for x in synth.lines if x.page == page)
            ]
            doc = DocumentRow(
                id=synth.doc_id,
                item_id=1,
                doc_type=synth.doc_type,
                owner="a",
                area="x",
                rel_path="a.pdf",
                sha256="s",
                doc_date=date(2026, 1, 1),
                date_source="document",
                description="",
                fields={k: v for k, v in synth.fields.items() if v is not None},
            )
            assert field_lines_of(doc, lines) == _first_by_locate(doc, lines), synth.doc_id
            checked += 1
    assert checked > 100


def test_each_line_is_normalised_once_however_many_fields_there_are(monkeypatch):
    import household_vault.search.answer as answer

    calls = []
    real = answer.normalise_name
    monkeypatch.setattr(answer, "normalise_name", lambda s: calls.append(s) or real(s))
    n_lines = 40
    lines = [StoredLine(0, i, f"filler words number {i}", (0, 0, 1, 1)) for i in range(n_lines)]
    fields = {
        f: f"Zzyzx {f}"
        for f in ("insurer", "product", "policyholder", "nominee", "agent", "premium_frequency")
    }
    doc = DocumentRow(
        id="x",
        item_id=1,
        doc_type=DocType.health_policy,
        owner="a",
        area="insurance",
        rel_path="a.pdf",
        sha256="s",
        doc_date=date(2026, 1, 1),
        date_source="document",
        description="",
        fields=fields,
    )
    assert field_lines_of(doc, lines) == {}
    line_calls = [c for c in calls if c.startswith("filler")]
    assert len(line_calls) == n_lines


def test_the_first_page_and_line_win_whatever_order_the_lines_come_in():
    doc = DocumentRow(
        id="x",
        item_id=1,
        doc_type=DocType.tax_invoice,
        owner="a",
        area="bills",
        rel_path="a.pdf",
        sha256="s",
        doc_date=date(2026, 1, 1),
        date_source="document",
        description="",
        fields={"seller": "Rajesh Electronics"},
    )
    box = (0.1, 0.1, 0.9, 0.2)
    lines = [
        StoredLine(1, 0, "Rajesh Electronics", box),
        StoredLine(0, 3, "Rajesh Electronics", box),
        StoredLine(0, 1, "Rajesh Electronics", box),
    ]
    assert field_lines_of(doc, lines) == {"seller": (1, [1])}
