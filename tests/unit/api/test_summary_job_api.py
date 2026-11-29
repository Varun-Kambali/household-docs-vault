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
