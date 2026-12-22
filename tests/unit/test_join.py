import io
import subprocess
import sys
from pathlib import Path

import pypdfium2 as pdfium
import pytest
from PIL import Image

from household_vault.intake.join import join_photos, without_metadata
from household_vault.intake.sniff import FileKind
from household_vault.reading import heic
from household_vault.reading.render import DamagedFileError

ORIENTATION = 0x0112
MAKE = 0x010F
MODEL = 0x0110
GPS_IFD = 0x8825
XMP = (
    b"http://ns.adobe.com/xap/1.0/\x00"
    b"<x:xmpmeta><exif:GPSLatitude>12,58.5N</exif:GPSLatitude></x:xmpmeta>"
)
_SOI_TEM = b"\xff\xd8\xff\x01"
ICC = b"ICC_PROFILE\x00\x01\x01" + b"\x00" * 32


def _segment(marker: int, payload: bytes) -> bytes:
    return bytes((0xFF, marker)) + (len(payload) + 2).to_bytes(2, "big") + payload


def _markers(data: bytes) -> list[int]:
    """The markers of a JPEG's header segments, in order, up to and including the first scan."""
    found, pos = [], 2
    while True:
        marker = data[pos + 1]
        found.append(marker)
        if marker == 0xDA:
            return found
        pos += 2 + int.from_bytes(data[pos + 2 : pos + 4], "big")


def _scan(data: bytes) -> bytes:
    """Everything from the first scan marker on: the compressed pixels."""
    pos = 2
    while data[pos + 1] != 0xDA:
        pos += 2 + int.from_bytes(data[pos + 2 : pos + 4], "big")
    return data[pos:]


def _photo_with_location(**save: object) -> bytes:
    """A phone-like JPEG: EXIF with camera and GPS, an XMP block with GPS, a comment, an ICC
    profile segment and a second picture after the end (as phones append a depth or HDR map)."""
    exif = Image.Exif()
    exif[ORIENTATION] = 1
    exif[MAKE] = "PhoneMaker"
    exif[MODEL] = "Phone 15"
    gps = exif.get_ifd(GPS_IFD)
    gps[1], gps[2], gps[3], gps[4] = "N", (12.0, 58.0, 30.0), "E", (77.0, 35.0, 40.0)
    buf = io.BytesIO()
    _asymmetric_upright().save(
        buf, format="JPEG", quality=95, exif=exif, comment=b"taken at home", **save
    )
    data = buf.getvalue()
    assert Image.open(io.BytesIO(data)).getexif().get_ifd(GPS_IFD)  # the test photo has GPS

    extra = Image.Exif()
    extra[MAKE] = "SecondPicture"
    second = io.BytesIO()
    Image.new("L", (8, 8), 7).save(second, format="JPEG", exif=extra)
    return data[:2] + _segment(0xE1, XMP) + _segment(0xE2, ICC) + data[2:] + second.getvalue()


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

    assert _scan(jpeg_bytes) in pdf_bytes  # the compressed pixels go in unchanged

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


def test_a_phone_photo_is_filed_without_its_location_or_camera_data() -> None:
    photo = _photo_with_location()
    pdf_bytes = join_photos([(FileKind.jpeg, photo)])

    for leak in (b"Exif\x00\x00", b"PhoneMaker", b"Phone 15", b"ns.adobe.com/xap", b"GPSLatitude"):
        assert leak not in pdf_bytes
    assert b"taken at home" not in pdf_bytes
    assert b"SecondPicture" not in pdf_bytes
    assert _scan(without_metadata(photo)) in pdf_bytes  # the pixels themselves are not re-encoded


@pytest.mark.parametrize(
    "save",
    [{}, {"progressive": True}, {"restart_marker_blocks": 1}],
    ids=["baseline", "progressive", "restart-markers"],
)
def test_without_metadata_keeps_every_pixel_and_drops_every_metadata_segment(
    save: dict[str, object],
) -> None:
    photo = _photo_with_location(**save)
    clean = without_metadata(photo)

    markers = _markers(clean)
    assert 0xE1 not in markers  # EXIF and XMP
    assert 0xFE not in markers  # comment
    assert 0xE2 in markers  # the colour profile stays
    assert clean.endswith(b"\xff\xd9")
    assert b"SecondPicture" not in clean
    original = Image.open(io.BytesIO(photo))
    stripped = Image.open(io.BytesIO(clean))
    assert stripped.tobytes() == original.tobytes()
    assert not stripped.getexif()


def test_without_metadata_keeps_the_adobe_segment_a_cmyk_photo_needs() -> None:
    buf = io.BytesIO()
    Image.new("CMYK", (16, 16), (10, 20, 30, 40)).save(buf, format="JPEG", comment=b"note")
    photo = buf.getvalue()
    clean = without_metadata(photo)

    assert 0xEE in _markers(clean)
    assert Image.open(io.BytesIO(clean)).tobytes() == Image.open(io.BytesIO(photo)).tobytes()


def test_without_metadata_keeps_a_padded_restart_marker_inside_the_scan() -> None:
    """The JPEG standard lets a marker be padded with extra 0xFF bytes, also inside a scan."""
    header = b"\xff\xd8\xff\xda\x00\x02"
    scan = b"\x11\x22\xff\xff\xd0\x33\x44\xff\x00\x55"
    assert without_metadata(header + scan + b"\xff\xd9") == header + scan + b"\xff\xd9"


def test_without_metadata_closes_a_photo_cut_off_mid_scan() -> None:
    photo = _photo_with_location()
    first_end = photo.index(b"\xff\xd9") + 2
    cut = photo[: first_end - 40]

    clean = without_metadata(cut)
    assert clean.endswith(b"\xff\xd9")
    assert b"PhoneMaker" not in clean


@pytest.mark.parametrize(
    "broken",
    [
        b"",
        b"not-a-jpeg",
        b"\xff\xd8",
        b"\xff\xd8\xff\xe1\x00",
        b"\xff\xd8\xff\xe1\x00\x01",
        b"\xff\xd8\x00\x00",
        b"\xff\xd8\xff\xff",
    ],
    ids=[
        "empty",
        "not-jpeg",
        "soi-only",
        "short-length",
        "length-under-two",
        "no-marker",
        "fill-only",
    ],
)
def test_without_metadata_refuses_a_broken_header(broken: bytes) -> None:
    with pytest.raises(DamagedFileError):
        without_metadata(broken)


def test_without_metadata_reads_past_fill_bytes_and_a_marker_without_length() -> None:
    photo = _photo_with_location()
    expected = without_metadata(photo)

    padded = photo[:2] + b"\xff" + photo[2:]  # a fill byte before the first segment
    clean = without_metadata(padded)
    assert clean == expected
    assert Image.open(io.BytesIO(clean)).tobytes() == Image.open(io.BytesIO(photo)).tobytes()

    with_tem = photo[:2] + b"\xff\x01" + photo[2:]  # TEM has no length and is kept as is
    assert without_metadata(with_tem) == _SOI_TEM + expected[2:]


def test_without_metadata_drops_an_unknown_app_segment_whatever_it_starts_with() -> None:
    photo = _photo_with_location()
    odd = photo[:2] + _segment(0xE5, b"\xff\x00home address") + photo[2:]

    clean = without_metadata(odd)
    assert b"home address" not in clean
    assert 0xE5 not in _markers(clean)
