from datetime import date
from pathlib import Path

import pypdfium2 as pdfium
import pytest

from household_vault.checks import TEST_CARD_NUMBERS
from household_vault.doctypes import DocType
from household_vault.leakscan import scan_outputs, scan_text
from household_vault.summary.model import SummarySettings, summarise
from household_vault.summary.pdf import render_pdf, summary_path, write_summary
from household_vault.vaultroot import VaultGone, VaultRoot
from tests.conftest import add_doc

TODAY = date(2026, 11, 20)
CARD = sorted(TEST_CARD_NUMBERS)[0]
NAME = "Ravi Kumar Rao"
WHERE = f"{NAME}/{NAME} - What we have.pdf"


def pdf_pages(data: bytes) -> list[str]:
    doc = pdfium.PdfDocument(data)
    try:
        return [" ".join(doc[i].get_textpage().get_text_range().split()) for i in range(len(doc))]
    finally:
        doc.close()


def pdf_text(data: bytes) -> str:
    return "\n".join(pdf_pages(data))


def make(store, person="p1", checklist=None):
    return summarise(store, person, TODAY, SummarySettings(checklist=checklist or {}))


def test_the_pdf_lists_attention_then_areas(store):
    add_doc(store, "old", "passport", {"expiry_date": "2026-10-01"}, ["x"])
    add_doc(store, "far", "health_policy", {"insurer": "Star", "end_date": "2030-01-10",
                                            "nominee": "Kavita Rao"}, ["x"])  # fmt: skip
    text = pdf_text(render_pdf(make(store, checklist={"p1": [DocType.pan]})))
    assert text.startswith(f"{NAME} - What we have")
    assert "Made on 20 Nov 2026" in text
    attention, insurance, identity = (
        text.index("Needs attention"),
        text.index("Insurance"),
        text.index("Identity"),
    )
    assert attention < insurance < identity  # areas in the app's order
    assert text.index("Expired") < text.index("Not on file") < insurance
    assert "Star" in text and "10 Jan 2030" in text


def test_the_pdf_holds_no_secret_and_masks_identifiers(store, tmp_path):
    add_doc(store, "pan", "pan", {"holder": NAME, "number": "ABCDE1234F"}, ["x"])
    add_doc(store, "aad", "aadhaar", {"holder": NAME, "number": "2345 6789 0123"}, ["x"])
    add_doc(store, "c", "card_front", {"bank": f"HDFC {CARD}", "card_name": "Regalia"}, ["x"])
    add_doc(store, "pol", "health_policy", {"insurer": "Star", "policy_number": "P/12/3456789"}, [])
    store.set_notes("pol", f"cupboard, card {CARD}, PAN ABCDE1234F", "login P/12/3456789")
    data = render_pdf(make(store))
    text = pdf_text(data)
    flat = text.replace(" ", "")
    for secret in (CARD, "ABCDE1234F", "234567890123", "3456789"):
        assert secret not in flat
    assert scan_text(text, allow_test_cards=False) == []
    assert "•••• 234F" in text and "•••• 0123" in text
    root = VaultRoot(tmp_path / "scan", mode="dev")
    root.mkdirs("Ravi Kumar Rao")
    root.write_atomic(WHERE, data)
    assert scan_outputs(root, tmp_path / "none.db", tmp_path / "nolog", [CARD, "ABCDE1234F"]) == []


def test_text_is_escaped_before_it_reaches_the_layout(store):
    add_doc(store, "pol", "health_policy", {"insurer": "Star"}, [])
    store.set_notes("pol", "A&B <blue file> <b>x</b> <para>", "<font color=red>y</font>")
    text = pdf_text(render_pdf(make(store)))
    assert "A&B <blue file> <b>x</b> <para>" in text
    assert "<font color=red>y</font>" in text


def test_text_outside_latin1_does_not_crash_the_page(store):
    add_doc(store, "pol", "health_policy", {"insurer": "\u0938\u094d\u091f\u093e\u0930 Star"}, [])
    store.set_notes("pol", "\u0905\u0932\u092e\u093e\u0930\u0940 \U0001f4da shelf", "")
    text = pdf_text(render_pdf(make(store)))
    assert "Star" in text and "shelf" in text


def test_the_metadata_names_only_the_title(store):
    add_doc(store, "pol", "health_policy", {"insurer": "Star"}, [])
    doc = pdfium.PdfDocument(render_pdf(make(store)))
    meta = doc.get_metadata_dict()
    doc.close()
    assert meta["Title"] == f"{NAME} - What we have"
    for key in ("Author", "Subject", "Keywords", "Creator", "Producer"):
        assert meta.get(key, "") == ""
    assert "Star" not in " ".join(meta.values())


def test_the_same_summary_gives_the_same_bytes(store):
    add_doc(store, "pol", "health_policy", {"insurer": "Star"}, [])
    assert render_pdf(make(store)) == render_pdf(make(store))


def test_an_empty_page_says_so(store):
    assert "Nothing on file" in pdf_text(render_pdf(make(store)))


def test_amounts_read_rs(store):
    add_doc(store, "inv", "tax_invoice", {"seller": "Croma", "amount": "1,00,000"}, ["x"])
    assert "Rs 1,00,000" in pdf_text(render_pdf(make(store)))


def test_a_no_claim_bonus_reads_as_a_percent(store, monkeypatch):
    from household_vault.summary import model

    key = {**model.KEY_FIELDS, DocType.vehicle_policy: ("insurer", "ncb_percent")}
    monkeypatch.setattr(model, "KEY_FIELDS", key)
    add_doc(store, "veh", "vehicle_policy", {"insurer": "ICICI", "ncb_percent": "20"}, ["x"])
    text = pdf_text(render_pdf(make(store)))
    assert "20%" in text and "Rs 20" not in text


def test_a_long_page_repeats_its_header_row(store):
    for i in range(70):
        add_doc(store, f"d{i}", "tax_invoice", {"seller": f"Shop {i}", "product": "Mixer"}, ["x"])
    pages = pdf_pages(render_pdf(make(store)))
    assert len(pages) >= 2
    assert all(page.count("Type Status Details Paper Login Path") == 1 for page in pages)


def test_the_paths_and_notes_are_in_the_rows(store):
    add_doc(store, "pol", "health_policy", {"insurer": "Star"}, [])
    store.set_notes("pol", "blue file, top shelf", "mail login in the family password book")
    text = pdf_text(render_pdf(make(store)))
    assert "blue file, top shelf" in text
    assert "family password book" in text
    assert "RaviKumarRao/Insurance/pol.pdf" in text.replace(" ", "")


# -- writing -------------------------------------------------------------------------------------


def test_the_file_goes_in_the_persons_folder(store, vault):
    add_doc(store, "pol", "health_policy", {"insurer": "Star"}, [])
    assert write_summary(vault, store, "p1", TODAY) == WHERE
    assert "Star" in pdf_text(vault.read_bytes(WHERE))
    assert summary_path("home", store.household()) == "Home/Home - What we have.pdf"


def test_a_person_with_nothing_gets_no_file(store, vault):
    assert write_summary(vault, store, "p2", TODAY) is None
    assert not vault.exists("Kavita Rao")


def test_a_page_that_became_empty_is_written_again(store, vault):
    add_doc(store, "pol", "health_policy", {"insurer": "Star"}, [])
    write_summary(vault, store, "p1", TODAY)
    store.remove_document("pol")
    write_summary(vault, store, "p1", TODAY)
    assert "Nothing on file" in pdf_text(vault.read_bytes(WHERE))


def test_a_checklist_alone_makes_a_page(store, vault):
    from household_vault.summary.checklist import save_checklist

    save_checklist(store, {"p2": [DocType.pan]})
    assert write_summary(vault, store, "p2", TODAY) == "Kavita Rao/Kavita Rao - What we have.pdf"


def test_unchanged_bytes_are_not_written_again(store, vault, monkeypatch):
    add_doc(store, "pol", "health_policy", {"insurer": "Star"}, [])
    write_summary(vault, store, "p1", TODAY)
    calls: list[str] = []
    real = vault.write_atomic
    monkeypatch.setattr(
        vault, "write_atomic", lambda rel, data: (calls.append(rel), real(rel, data))
    )
    write_summary(vault, store, "p1", TODAY)
    assert calls == []
    write_summary(vault, store, "p1", date(2026, 11, 21))  # the date changed the page
    assert calls == [WHERE]


def test_a_missing_vault_raises_and_leaves_nothing(store, tmp_path):
    gone = VaultRoot(tmp_path / "no-such-vault", mode="app")
    add_doc(store, "pol", "health_policy", {"insurer": "Star"}, [])
    with pytest.raises(VaultGone):
        write_summary(gone, store, "p1", TODAY)
    assert not Path(tmp_path / "no-such-vault").exists()


def test_identifier_shapes_typed_in_notes_never_reach_the_pdf(store):
    add_doc(store, "pol", "health_policy", {"insurer": "Star"}, [])
    add_doc(store, "inv", "tax_invoice", {"seller": "Croma"}, [])
    store.set_notes("pol", "firm 22AAAAA0000A1Z5 filed", "aadhaar 2345 6789 0123 of Kavita")
    store.set_notes("inv", "ref 987654321098 stapled", "")
    flat = pdf_text(render_pdf(make(store))).replace(" ", "")
    for secret in ("22AAAAA0000A1Z5", "234567890123", "987654321098"):
        assert secret not in flat
    assert "•••• 0123" in pdf_text(render_pdf(make(store)))


def test_a_very_long_note_and_field_value_still_make_a_page(store):
    add_doc(store, "pol", "health_policy", {"insurer": "Star", "plan": "plan " * 1000}, [])
    add_doc(store, "inv", "tax_invoice", {"seller": "S" * 5000, "product": "word " * 1000}, [])
    store.set_notes("pol", "paper " * 800, "x" * 5000)
    store.set_notes("inv", "line\n" * 2000, "y" * 5000)
    text = pdf_text(render_pdf(make(store)))
    assert "Star" in text and "..." in text
    assert "x" * 1000 not in text


def test_a_render_error_for_one_person_leaves_their_page_untouched(store, vault, monkeypatch):
    from reportlab.platypus.doctemplate import LayoutError

    from household_vault.summary import pdf as pdf_module

    add_doc(store, "pol", "health_policy", {"insurer": "Star"}, [])
    write_summary(vault, store, "p1", TODAY)
    before = vault.read_bytes(WHERE)

    def boom(_summary):
        raise LayoutError("too tall")

    monkeypatch.setattr(pdf_module, "render_pdf", boom)
    with pytest.raises(LayoutError):
        write_summary(vault, store, "p1", date(2026, 11, 21))
    assert vault.read_bytes(WHERE) == before


def test_labels_start_with_a_capital_and_keep_acronyms(store):
    add_doc(store, "pp", "passport", {"holder": NAME, "expiry_date": "2031-01-10"}, ["x"])
    add_doc(store, "pol", "health_policy", {"insurer": "Star"}, [])
    add_doc(store, "pan", "pan", {"holder": NAME, "number": "ABCDE1234F"}, ["x"])
    text = pdf_text(render_pdf(make(store)))
    assert "Passport" in text and "Health insurance policy" in text and "PAN card" in text
    assert "Holder:" in text and "Insurer: Star" in text
    assert "passport " not in text and "health insurance policy" not in text
    assert "holder:" not in text and "insurer:" not in text


def test_a_missing_checklist_row_reads_not_on_file_in_both_tables(store):
    text = pdf_text(render_pdf(make(store, checklist={"p1": [DocType.pan]})))
    assert text.count("Not on file") == 2
    assert "Missing" not in text


def test_a_renewed_policy_reads_renewed_in_the_pdf_and_is_not_in_attention(store):
    fields = {"insurer": "Star", "policy_number": "P1", "nominee": "Kavita Rao"}
    add_doc(store, "old", "health_policy", {"end_date": "2026-10-01", **fields}, ["x"])
    add_doc(store, "new", "health_policy", {"end_date": "2027-10-01", **fields}, ["x"])
    text = pdf_text(render_pdf(make(store)))
    assert "Renewed" in text and "Expired" not in text
    assert "Nothing needs attention" in text
