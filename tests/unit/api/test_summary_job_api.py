import pypdfium2 as pdfium
import pytest

from household_vault.summary.pdf import summary_path


def summary_states(state):
    with state.store.lock:
        rows = state.store.conn.execute("select state from jobs where kind = 'summary'")
        return [r[0] for r in rows.fetchall()]


@pytest.mark.parametrize("field", ["paper", "login"])
def test_a_notes_change_rewrites_the_page(search_client, search_state, field):
    with search_state.store.lock:
        (doc_id,) = [
            r[0]
            for r in search_state.store.conn.execute(
                "select id from documents where doc_type = 'health_policy'"
            )
        ]
    before = summary_states(search_state).count("queued")
    r = search_client.put(
        f"/v1/documents/{doc_id}/notes", json={"paper": "", "login": "", field: "top shelf box"}
    )
    assert r.status_code == 200
    assert summary_states(search_state).count("queued") == before + 1
    search_state.worker.drain()
    doc = search_state.store.document(doc_id)
    rel = summary_path(doc.owner, search_state.store.household())
    reader = pdfium.PdfDocument(search_state.vault.read_bytes(rel))
    text = " ".join(" ".join(p.get_textpage().get_text_range().split()) for p in reader)
    assert "top shelf box" in text


def test_a_refused_note_queues_nothing(search_client, search_state):
    with search_state.store.lock:
        doc_id = search_state.store.conn.execute("select id from documents limit 1").fetchone()[0]
    before = summary_states(search_state)
    r = search_client.put(
        f"/v1/documents/{doc_id}/notes", json={"paper": "4111 1111 1111 1111", "login": ""}
    )
    assert r.status_code == 422
    assert summary_states(search_state) == before


def _failing_page(monkeypatch):
    import household_vault.worker as worker_mod

    def failing_write_all(root, store, today, settings, record_error):
        record_error("p1", "LayoutError")

    monkeypatch.setattr(worker_mod, "write_all", failing_write_all)


def _health_policy(state):
    with state.store.lock:
        return state.store.conn.execute(
            "select id, item_id from documents where doc_type = 'health_policy'"
        ).fetchone()


def test_a_failed_page_line_leaves_the_filed_lines_open_and_undo(
    search_client, search_state, monkeypatch
):
    _failing_page(monkeypatch)
    doc_id, item_id = _health_policy(search_state)
    r = search_client.put(f"/v1/documents/{doc_id}/notes", json={"paper": "shelf", "login": ""})
    assert r.status_code == 200
    search_state.worker.drain()
    entries = search_client.get("/v1/activity").json()
    failed = [e for e in entries if "What we have page" in e["detail"]]
    assert failed and failed[0]["item_id"] is None and failed[0]["actions"] == []
    filed = [e for e in entries if e["item_id"] == item_id and e["step"] == "filed"]
    assert filed and filed[0]["actions"] == ["open", "undo"]


def test_a_failing_page_writes_one_line_a_day_for_each_owner_and_error(
    search_client, search_state, monkeypatch, clock
):
    from datetime import timedelta

    _failing_page(monkeypatch)
    doc_id, _item = _health_policy(search_state)

    def lines():
        return [
            e
            for e in search_client.get("/v1/activity").json()
            if "What we have page" in e["detail"]
        ]

    for text in ("a", "b", "c"):
        search_client.put(f"/v1/documents/{doc_id}/notes", json={"paper": text, "login": ""})
        search_state.worker.drain()
    assert len(lines()) == 1
    clock.set(clock() + timedelta(days=1))
    search_client.put(f"/v1/documents/{doc_id}/notes", json={"paper": "d", "login": ""})
    search_state.worker.drain()
    assert len(lines()) == 2
