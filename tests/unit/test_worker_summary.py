import pypdfium2 as pdfium

from household_vault.activity import Step
from household_vault.doctypes import DocType
from household_vault.leakscan import scan_outputs, unscanned_files
from household_vault.summary.pdf import SUFFIX, summary_path
from household_vault.vaultroot import VaultGone
from tests.conftest import drop, fileable


def pdf_text(world, rel):
    doc = pdfium.PdfDocument(world.vault.read_bytes(rel))
    try:
        return " ".join(doc[0].get_textpage().get_text_range().split())
    finally:
        doc.close()


def file_policy(world):
    d = fileable(DocType.health_policy)
    drop(world.vault, "a.pdf", d.data)
    world.drain()
    (doc,) = world.store.documents_of_type(DocType.health_policy)
    return doc, summary_path(doc.owner, world.store.household())


def summary_jobs(world, *states):
    store = world.store
    with store.lock:
        rows = store.conn.execute(
            "select state from jobs where kind = 'summary' order by id"
        ).fetchall()
    return [r[0] for r in rows if not states or r[0] in states]


def test_filing_a_document_rewrites_that_persons_pdf(world):
    _doc, rel = file_policy(world)
    assert world.vault.exists(rel)
    assert "Health insurance policy" in pdf_text(world, rel)
    assert set(summary_jobs(world)) == {"done"}


def test_undoing_a_document_leaves_a_page_that_says_nothing_is_on_file(world):
    doc, rel = file_policy(world)
    world.filer.undo(doc.id)
    world.drain()
    assert "Nothing on file" in pdf_text(world, rel)


def test_a_later_filing_gets_its_owners_page_too(world):
    _doc, rel = file_policy(world)
    d = fileable(DocType.tax_invoice)
    drop(world.vault, "b.pdf", d.data)
    world.drain()
    assert world.vault.exists(rel)
    (inv,) = world.store.documents_of_type(DocType.tax_invoice)
    assert world.vault.exists(summary_path(inv.owner, world.store.household()))


def test_summary_pdf_waits_for_drive(world, monkeypatch):  # Review Focus 20
    real = world.vault.write_atomic
    state = {"down": True}

    def flaky(rel, data):
        if rel.endswith(SUFFIX) and state["down"]:
            raise VaultGone(f"no such file or folder in the vault: {rel}")
        real(rel, data)

    monkeypatch.setattr(world.vault, "write_atomic", flaky)
    d = fileable(DocType.health_policy)
    drop(world.vault, "a.pdf", d.data)
    world.drain()
    (doc,) = world.store.documents_of_type(DocType.health_policy)
    rel = summary_path(doc.owner, world.store.household())
    assert not world.vault.exists(rel)
    assert summary_jobs(world, "queued") == ["queued"]
    waits = [e for e in world.activity.entries() if e.step is Step.waiting]
    assert len(waits) == 1 and "What we have" in waits[0].detail
    world.clock.advance(seconds=9 * 60)
    world.drain()
    assert summary_jobs(world, "queued") == ["queued"] and not world.vault.exists(rel)
    world.clock.advance(seconds=2 * 60)  # ten minutes are up: it runs, fails again, says nothing
    world.drain()
    assert summary_jobs(world, "queued") == ["queued"]
    assert len([e for e in world.activity.entries() if e.step is Step.waiting]) == 1
    state["down"] = False
    world.clock.advance(seconds=11 * 60)
    world.drain()
    assert world.vault.exists(rel) and not summary_jobs(world, "queued")
    leftovers = [e.name for e in world.vault.list_dir(rel.split("/")[0]) if e.name.endswith(".tmp")]
    assert leftovers == []


def test_a_summary_job_is_queued_once_while_one_waits(world):
    item = world.store.items(["queued", "filed", "held", "asked", "gone", "reading"])
    assert item == []
    from tests.conftest import item_id

    first = item_id(world.store)
    assert world.store.enqueue_summary(first) is True
    assert world.store.enqueue_summary(first) is False
    assert summary_jobs(world) == ["queued"]
    job = world.store.claim_next(world.clock())
    assert job is not None and job.kind == "summary"
    assert world.store.enqueue_summary(first) is True  # a change during a run needs its own run
    assert summary_jobs(world) == ["running", "queued"]


def test_a_summary_job_is_not_counted_as_filing_work(world):
    from tests.conftest import item_id

    world.store.enqueue_summary(item_id(world.store))
    assert world.worker.progress().waiting == 0


def test_a_summary_job_cut_off_by_a_stop_runs_again(world):
    from tests.conftest import item_id

    world.store.enqueue_summary(item_id(world.store))
    assert world.store.claim_next(world.clock()) is not None
    world.worker.start_up()
    assert summary_jobs(world) == ["done", "queued"]


def test_the_pdf_is_never_taken_for_a_document(world):
    _doc, rel = file_policy(world)
    before = len(world.store.items(["queued", "reading", "filed", "held", "asked", "gone"]))
    assert world.worker.scan() == 0
    world.drain()
    assert len(world.store.items(["queued", "reading", "filed", "held", "asked", "gone"])) == before
    assert rel not in unscanned_files(world.vault)
    assert scan_outputs(world.vault, world.db_dir / "vault.db", world.db_dir / "log") == []


def _two_pages(world, monkeypatch, boom):
    """Home has a checklist page; the policy's owner has one too. `boom(person_id)` is called
    before each write and may raise."""
    from household_vault.summary import checklist
    from household_vault.summary.pdf import write_summary as real

    checklist.save_checklist(world.store, {"home": [DocType.pan]})

    def wrapped(root, store, person_id, today, settings=None):
        boom(person_id)
        return real(root, store, person_id, today, settings)

    monkeypatch.setattr("household_vault.summary.pdf.write_summary", wrapped)


def test_one_owners_failure_does_not_stop_the_others(world, monkeypatch):
    def boom(person_id):
        if person_id == "home":  # sorts before the people
            raise RuntimeError("secret content 4111 1111 1111 1111")

    _two_pages(world, monkeypatch, boom)
    _doc, rel = file_policy(world)
    assert world.vault.exists(rel)
    assert not world.vault.exists("Home/Home - What we have.pdf")
    lines = [e for e in world.activity.entries() if e.step is Step.error]
    assert len(lines) == 1 and "home" in lines[0].detail
    assert "4111" not in lines[0].detail and "secret" not in lines[0].detail
    assert summary_jobs(world) == ["done"]


def test_vault_gone_for_one_owner_still_defers_the_whole_job(world, monkeypatch):
    def boom(person_id):
        if person_id == "home":
            raise VaultGone("no such folder")

    _two_pages(world, monkeypatch, boom)
    d = fileable(DocType.health_policy)
    drop(world.vault, "a.pdf", d.data)
    world.drain()
    assert summary_jobs(world, "queued") == ["queued"]
    assert not [e for e in world.activity.entries() if e.step is Step.error]


def test_a_failing_summary_job_ends_failed_and_the_queue_goes_on(world, monkeypatch):
    def broken(_store):
        raise RuntimeError("settings unreadable")

    monkeypatch.setattr("household_vault.worker.load_summary_settings", broken)
    _doc, _rel = file_policy(world)
    assert summary_jobs(world) == ["failed"]
    assert not summary_jobs(world, "queued", "running")
