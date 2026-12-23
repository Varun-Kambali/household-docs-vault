"""Turn a PDF page into an image. The PDF is opened from bytes and always closed.

pdfium must never be entered by two threads at once, not even for two different files: it corrupts
memory and takes the whole app down. Two phones opening a paper, or the reader at work while a page
is looked at, would do that, so every use of it goes through `_opened`, one at a time.
"""

from __future__ import annotations

import io
import threading
from collections.abc import Iterator
from contextlib import contextmanager

import pypdfium2 as pdfium
from PIL import Image

from household_vault.reading.lines import Line, line_lang


class LockedPdfError(Exception):
    """The PDF needs a password, or the one given is wrong."""


class DamagedFileError(Exception):
    """The file is not a readable PDF."""


_turn = threading.Lock()  # held for one page at most, so nobody waits long


@contextmanager
def _opened(data: bytes, password: str | None) -> Iterator[pdfium.PdfDocument]:
    """The open PDF, with pdfium to itself until it is closed (which closes its pages too)."""
    with _turn:
        pdf = _open(data, password)
        try:
            yield pdf
        finally:
            pdf.close()


def _open(data: bytes, password: str | None) -> pdfium.PdfDocument:
    try:
        return pdfium.PdfDocument(data, password=password)
    except pdfium.PdfiumError as exc:
        # the message is pdfium's own and never carries the password
        if "password" in str(exc).lower():
            raise LockedPdfError("the PDF needs a password") from None
        raise DamagedFileError("the file could not be read as a PDF") from None


def page_count(data: bytes, password: str | None = None) -> int:
    with _opened(data, password) as pdf:
        return len(pdf)


MAX_SIDE_PIXELS = 5000  # a page's long side; a 200 x 200 in MediaBox would be gigabytes at 200 dpi


def render_page(
    data: bytes, index: int, *, dpi: int = 200, password: str | None = None
) -> Image.Image:
    with _opened(data, password) as pdf:
        page = pdf[index]
        width, height = page.get_size()
        scale = dpi / 72
        long_side = max(width, height) * scale
        if long_side > MAX_SIDE_PIXELS:
            scale *= MAX_SIDE_PIXELS / long_side
        bitmap = page.render(scale=scale)
        try:
            image: Image.Image = bitmap.to_pil().convert("RGB")  # a copy, so the bitmap can go
        finally:
            bitmap.close()
        return image


def png_bytes(image: Image.Image) -> bytes:
    buf = io.BytesIO()
    image.save(buf, format="PNG")
    return buf.getvalue()


def text_layer(data: bytes, index: int, password: str | None = None) -> tuple[int, int, list[Line]]:
    """The page's text layer as (width, height in points, lines), boxes as fractions of the page
    with the origin top left. Empty when the page has no text layer."""
    with _opened(data, password) as pdf:
        page = pdf[index]
        width, height = page.get_size()
        textpage = page.get_textpage()
        lines: list[Line] = []
        for i in range(textpage.count_rects()):
            left, bottom, right, top = textpage.get_rect(i)
            text = textpage.get_text_bounded(left, bottom, right, top).strip()
            if not text or width <= 0 or height <= 0:
                continue
            lines.append(
                Line(
                    text=text,
                    page=index,
                    bbox=(
                        max(0.0, left / width),
                        max(0.0, 1 - top / height),
                        min(1.0, right / width),
                        min(1.0, 1 - bottom / height),
                    ),
                    lang=line_lang(text),
                )
            )
        return round(width), round(height), lines
