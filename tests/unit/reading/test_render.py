import io
import threading
import time

import pypdfium2 as pdfium
import pytest
from reportlab.pdfgen import canvas

from household_vault.reading.render import (
    DamagedFileError,
    LockedPdfError,
    page_count,
    png_bytes,
    render_page,
    text_layer,
)


def _pdf_of_size(width: float, height: float) -> bytes:
    buf = io.BytesIO()
    pdf = canvas.Canvas(buf, pagesize=(width, height))
    pdf.drawString(10, 10, "big")
    pdf.save()
    return buf.getvalue()


def test_render_closes_the_document(monkeypatch, clean_pdf_bytes):
    closed = []
    monkeypatch.setattr(pdfium.PdfDocument, "close", lambda self: closed.append(True))
    render_page(clean_pdf_bytes, 0)
    assert closed == [True]


def test_render_gives_an_rgb_image_at_the_dpi(clean_pdf_bytes):
    image = render_page(clean_pdf_bytes, 0, dpi=144)
    assert image.mode == "RGB" and image.size == (600, 800)
    assert png_bytes(image).startswith(b"\x89PNG")


def test_locked_pdf_needs_its_password(locked_pdf_bytes):
    with pytest.raises(LockedPdfError):
        page_count(locked_pdf_bytes)
    assert page_count(locked_pdf_bytes, password="pw") == 1
    assert render_page(locked_pdf_bytes, 0, password="pw").mode == "RGB"


def test_garbage_is_a_damaged_file():
    with pytest.raises(DamagedFileError):
        page_count(b"not a pdf")


def test_a_huge_page_is_rendered_no_larger_than_5000_pixels():  # range review minor 7
    image = render_page(_pdf_of_size(14400, 7200), 0, dpi=200)  # 200 x 100 in
    assert max(image.size) <= 5000 and max(image.size) >= 4990
    assert image.size[0] == 2 * image.size[1] or abs(image.size[0] - 2 * image.size[1]) <= 2


def test_only_one_thread_is_ever_inside_pdfium(monkeypatch, clean_pdf_bytes):
    """Two phones opening a paper at once drew two pages at once, and pdfium took Arca down with it:
    it must never be entered by two threads, not even for two different files."""
    inside: list[int] = []
    most = 0
    opened, close = pdfium.PdfDocument, pdfium.PdfDocument.close

    def slow_open(*args, **kwargs):
        nonlocal most
        inside.append(1)
        most = max(most, len(inside))
        time.sleep(0.02)  # long enough for every other thread to arrive
        return opened(*args, **kwargs)

    def slow_close(self):
        close(self)
        inside.pop()

    monkeypatch.setattr(opened, "close", slow_close)
    monkeypatch.setattr(pdfium, "PdfDocument", slow_open)
    failed: list[BaseException] = []

    def run(work):
        try:
            work()
        except BaseException as exc:
            failed.append(exc)

    jobs = [
        lambda: render_page(clean_pdf_bytes, 0, dpi=30),
        lambda: page_count(clean_pdf_bytes),
        lambda: text_layer(clean_pdf_bytes, 0),
    ]
    threads = [threading.Thread(target=run, args=(job,)) for job in jobs * 2]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=10)
    assert not any(thread.is_alive() for thread in threads)
    assert (failed, most) == ([], 1)


def test_a_file_that_cannot_be_opened_gives_the_turn_back(clean_pdf_bytes, locked_pdf_bytes):
    with pytest.raises(DamagedFileError):
        page_count(b"not a pdf")
    with pytest.raises(LockedPdfError):
        render_page(locked_pdf_bytes, 0)
    with pytest.raises(pdfium.PdfiumError):
        render_page(clean_pdf_bytes, 99)
    counted: list[int] = []
    other = threading.Thread(target=lambda: counted.append(page_count(clean_pdf_bytes)))
    other.start()
    other.join(timeout=5)
    assert counted == [1]
