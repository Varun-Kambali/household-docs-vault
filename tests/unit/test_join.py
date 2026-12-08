import io
import subprocess
import sys
from pathlib import Path

import pypdfium2 as pdfium
import pytest
from PIL import Image

from household_vault.intake.join import join_photos
from household_vault.intake.sniff import FileKind
from household_vault.reading import heic
from household_vault.reading.render import DamagedFileError

ORIENTATION = 0x0112

_TO_STORED = {
    1: lambda im: im,
    2: lambda im: im.transpose(Image.Transpose.FLIP_LEFT_RIGHT),
    3: lambda im: im.transpose(Image.Transpose.ROTATE_180),
    4: lambda im: im.transpose(Image.Transpose.FLIP_TOP_BOTTOM),
    5: lambda im: im.transpose(Image.Transpose.TRANSPOSE),
    6: lambda im: im.transpose(Image.Transpose.ROTATE_90),
    7: lambda im: im.transpose(Image.Transpose.TRANSVERSE),
    8: lambda im: im.transpose(Image.Transpose.ROTATE_270),
}


def _asymmetric_upright() -> Image.Image:
    """120 x 80 image with four distinct corner colours so any flip or rotation is caught."""
    img = Image.new("RGB", (120, 80), (128, 128, 128))
    img.paste((255, 0, 0), (0, 0, 24, 20))  # top-left: red
    img.paste((0, 255, 0), (96, 0, 120, 20))  # top-right: green
    img.paste((0, 0, 255), (0, 60, 24, 80))  # bottom-left: blue
    img.paste((255, 255, 0), (96, 60, 120, 80))  # bottom-right: yellow
    return img


def _oriented_photo(orientation: int, fmt: str = "JPEG") -> bytes:
    exif = Image.Exif()
    exif[ORIENTATION] = orientation
    buf = io.BytesIO()
    _TO_STORED[orientation](_asymmetric_upright()).save(buf, format=fmt, quality=95, exif=exif)
    return buf.getvalue()


@pytest.mark.parametrize("orientation", [1, 3, 6, 8])
def test_joined_pdf_keeps_page_order_and_orientation(orientation: int) -> None:
    jpeg_bytes = _oriented_photo(orientation, "JPEG")
    pdf_bytes = join_photos([(FileKind.jpeg, jpeg_bytes)])

    assert jpeg_bytes in pdf_bytes

    doc = pdfium.PdfDocument(pdf_bytes)
    try:
        assert len(doc) == 1
        assert doc[0].get_size() == (120.0, 80.0)
        rendered = doc[0].render(scale=1).to_pil().convert("RGB")
    finally:
        doc.close()

    assert rendered.size == (120, 80)
    tl = rendered.getpixel((6, 6))
    tr = rendered.getpixel((114, 6))
    bl = rendered.getpixel((6, 74))
    br = rendered.getpixel((114, 74))
    assert tl[0] > 220 and tl[1] < 30 and tl[2] < 30
    assert tr[1] > 220 and tr[0] < 30 and tr[2] < 30
    assert bl[2] > 220 and bl[0] < 30 and bl[1] < 30
    assert br[0] > 220 and br[1] > 220 and br[2] < 30


def test_three_pages_stay_in_order() -> None:
    colours = [(255, 0, 0), (0, 255, 0), (0, 0, 255)]
    sizes = [(100, 60), (60, 100), (80, 80)]
    pages: list[tuple[FileKind, bytes]] = []
    for (w, h), colour in zip(sizes, colours, strict=True):
        buf = io.BytesIO()
        Image.new("RGB", (w, h), colour).save(buf, format="PNG")
        pages.append((FileKind.png, buf.getvalue()))

    pdf_bytes = join_photos(pages)
    doc = pdfium.PdfDocument(pdf_bytes)
    try:
        assert len(doc) == 3
        for idx, ((w, h), colour) in enumerate(zip(sizes, colours, strict=True)):
            assert doc[idx].get_size() == (float(w), float(h))
            rendered = doc[idx].render(scale=1).to_pil().convert("RGB")
            assert rendered.getpixel((w // 2, h // 2)) == colour
    finally:
        doc.close()


def test_a_png_page_is_lossless() -> None:
    src = Image.new("RGB", (40, 30))
    for x in range(40):
        for y in range(30):
            src.putpixel((x, y), ((x * 7) % 256, (y * 11) % 256, ((x + y) * 5) % 256))
    buf = io.BytesIO()
    src.save(buf, format="PNG")

    pdf_bytes = join_photos([(FileKind.png, buf.getvalue())])
    doc = pdfium.PdfDocument(pdf_bytes)
    try:
        rendered = doc[0].render(scale=1).to_pil().convert("RGB")
    finally:
        doc.close()

    assert rendered.size == src.size
    assert list(rendered.get_flattened_data()) == list(src.get_flattened_data())


def test_empty_or_non_photo_or_damaged_pages_are_refused() -> None:
    with pytest.raises(ValueError):
        join_photos([])
    with pytest.raises(ValueError):
        join_photos([(FileKind.pdf, b"%PDF-1.4")])
    with pytest.raises(DamagedFileError):
        join_photos([(FileKind.jpeg, b"not-a-jpeg")])


def test_heic_goes_through_reading_heic(monkeypatch: pytest.MonkeyPatch) -> None:
    png_buf = io.BytesIO()
    Image.new("RGB", (50, 40), (12, 34, 56)).save(png_buf, format="PNG")
    seen: list[bytes] = []

    def fake_convert(data: bytes) -> bytes:
        seen.append(data)
        return png_buf.getvalue()

    monkeypatch.setattr(heic, "heic_to_png", fake_convert)
    pdf_bytes = join_photos([(FileKind.heic, b"fake-heic-bytes")])
    assert seen == [b"fake-heic-bytes"]

    doc = pdfium.PdfDocument(pdf_bytes)
    try:
        assert len(doc) == 1
        assert doc[0].get_size() == (50.0, 40.0)
    finally:
        doc.close()


@pytest.mark.skipif(sys.platform != "darwin", reason="sips is a macOS tool")
def test_a_heic_page_is_joined(photo: bytes, tmp_path: Path) -> None:
    jpg, out = tmp_path / "a.jpg", tmp_path / "a.heic"
    jpg.write_bytes(photo)
    made = subprocess.run(
        ["/usr/bin/sips", "-s", "format", "heic", str(jpg), "--out", str(out)],
        capture_output=True,
        check=False,
    )
    if made.returncode != 0 or not out.exists():
        pytest.skip("this Mac cannot write HEIC")

    pdf_bytes = join_photos([(FileKind.heic, out.read_bytes())])
    doc = pdfium.PdfDocument(pdf_bytes)
    try:
        assert len(doc) == 1
        w, h = doc[0].get_size()
        assert w > 0 and h > 0
    finally:
        doc.close()
