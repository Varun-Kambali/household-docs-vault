"""Join staged photos (JPEG, PNG, HEIC) into a single upright PDF.

JPEGs are embedded as DCTDecode streams without re-encoding, with EXIF orientation applied via
the PDF page transformation matrix so the upright page size and image pixels match. Their
metadata is removed first (`without_metadata`): a phone photo carries where and when it was
taken and on which phone, and none of that belongs in the filed paper.
PNGs are embedded losslessly (FlateDecode), and HEICs are converted first via `reading/heic.py`;
both are redrawn from their pixels, so their metadata never reaches the PDF.
"""

from __future__ import annotations

import io
import threading
from collections.abc import Sequence

from PIL import Image, ImageOps, UnidentifiedImageError
from reportlab import rl_config
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

from household_vault.intake.sniff import FileKind
from household_vault.reading import heic
from household_vault.reading.render import DamagedFileError

_ORIENTATION = 0x0112
_SWAPS_AXES = frozenset({5, 6, 7, 8})
_RL_LOCK = threading.Lock()

_SOI, _EOI = b"\xff\xd8", b"\xff\xd9"
_SOS, _COM = 0xDA, 0xFE
_NO_LENGTH = frozenset({0x01, *range(0xD0, 0xD8)})  # TEM and the restart markers
# The APPn segments a decoder or a colour-managed viewer uses; every other APPn (EXIF, XMP,
# IPTC, the multi-picture index) and every comment is metadata and is dropped.
_KEEP_APP = {0xE0: b"JFIF\x00", 0xE2: b"ICC_PROFILE\x00", 0xEE: b"Adobe"}


def without_metadata(data: bytes) -> bytes:
    """The JPEG with its metadata segments and anything after its end removed.

    Walks the header segments up to each scan and copies the compressed data untouched, so the
    pixels are byte for byte the same. Kept: the tables, frame and scans a decoder needs, JFIF,
    the ICC colour profile and Adobe's segment (it says how a CMYK photo's colours are stored).
    A photo cut off mid scan is closed with an end marker, as a decoder would read it.
    """
    if not data.startswith(_SOI):
        raise DamagedFileError("the photo could not be read")
    out = bytearray(_SOI)
    pos, end, scanned = 2, len(data), False
    while pos < end:
        if data[pos] != 0xFF:
            raise DamagedFileError("the photo could not be read")
        while pos < end and data[pos] == 0xFF:  # fill bytes may pad a marker
            pos += 1
        if pos >= end:
            break
        marker = data[pos]
        pos += 1
        if marker == 0xD9:
            out += _EOI
            return bytes(out)
        if marker in _NO_LENGTH:
            out += bytes((0xFF, marker))
            continue
        if pos + 2 > end:
            raise DamagedFileError("the photo could not be read")
        length = int.from_bytes(data[pos : pos + 2], "big")
        if length < 2 or pos + length > end:
            raise DamagedFileError("the photo could not be read")
        payload = data[pos + 2 : pos + length]
        segment = data[pos - 2 : pos + length]
        pos += length
        is_app = 0xE0 <= marker <= 0xEF
        kept_app = marker in _KEEP_APP and payload.startswith(_KEEP_APP[marker])
        if marker == _COM or (is_app and not kept_app):
            continue
        out += segment
        if marker == _SOS:
            scanned = True
            pos = _copy_scan(data, pos, out)
    if not scanned:
        raise DamagedFileError("the photo could not be read")
    out += _EOI
    return bytes(out)


def _copy_scan(data: bytes, pos: int, out: bytearray) -> int:
    """Copy compressed scan data from `pos` up to the next marker; return where it starts.

    Inside a scan a 0xFF data byte is always followed by 0x00, and restart markers belong to the
    scan, so the first 0xFF followed by anything else starts the next segment. Extra 0xFF bytes
    may pad a marker, here as anywhere.
    """
    start = pos
    while True:
        i = data.find(b"\xff", pos)
        if i < 0 or i + 1 >= len(data):  # cut off mid scan: keep what there is
            out += data[start : len(data) if i < 0 else i]
            return len(data)
        after = i + 1
        while after < len(data) and data[after] == 0xFF:
            after += 1
        if after < len(data) and (data[after] == 0x00 or 0xD0 <= data[after] <= 0xD7):
            pos = after + 1
            continue
        out += data[start:i]
        return i


def _orientation_matrix(
    orientation: int, width: int, height: int
) -> tuple[int, int, int, int, int, int]:
    """PDF `cm` affine matrix mapping raw `[0, width] x [0, height]` into upright page coords."""
    matrices = {
        1: (1, 0, 0, 1, 0, 0),
        2: (-1, 0, 0, 1, width, 0),
        3: (-1, 0, 0, -1, width, height),
        4: (1, 0, 0, -1, 0, height),
        5: (0, -1, -1, 0, height, width),
        6: (0, -1, 1, 0, 0, width),
        7: (0, 1, 1, 0, 0, 0),
        8: (0, 1, -1, 0, height, 0),
    }
    return matrices.get(orientation, (1, 0, 0, 1, 0, 0))


def _draw_jpeg(pdf: canvas.Canvas, data: bytes) -> None:
    try:
        with Image.open(io.BytesIO(data)) as img:
            width, height = img.size
            orientation = int(img.getexif().get(_ORIENTATION, 1))
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError) as exc:
        raise DamagedFileError("the photo could not be read") from exc

    if orientation not in range(1, 9):
        orientation = 1
    clean = without_metadata(data)  # after reading the orientation, which lives in the EXIF
    page_w, page_h = (height, width) if orientation in _SWAPS_AXES else (width, height)
    pdf.setPageSize((page_w, page_h))
    pdf.saveState()
    pdf.transform(*_orientation_matrix(orientation, width, height))
    pdf.drawImage(ImageReader(io.BytesIO(clean)), 0, 0, width=width, height=height)
    pdf.restoreState()


def _draw_png(pdf: canvas.Canvas, data: bytes) -> None:
    try:
        with Image.open(io.BytesIO(data)) as img:
            upright = ImageOps.exif_transpose(img)
            if upright.mode not in ("1", "L", "RGB", "RGBA", "CMYK"):
                has_alpha = "A" in upright.mode or "transparency" in upright.info
                upright = upright.convert("RGBA" if has_alpha else "RGB")
            else:
                upright.load()
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError) as exc:
        raise DamagedFileError("the photo could not be read") from exc

    page_w, page_h = upright.size
    pdf.setPageSize((page_w, page_h))
    mask = "auto" if upright.mode == "RGBA" else None
    pdf.drawImage(ImageReader(upright), 0, 0, width=page_w, height=page_h, mask=mask)


def join_photos(pages: Sequence[tuple[FileKind, bytes]]) -> bytes:
    """Join one or more photo pages (`jpeg`, `png`, `heic`) into a single upright PDF."""
    if not pages:
        raise ValueError("at least one page is required")

    for kind, _ in pages:
        if kind not in (FileKind.jpeg, FileKind.png, FileKind.heic):
            raise ValueError(f"cannot join {kind.value} as a photo")

    buf = io.BytesIO()
    with _RL_LOCK:
        # Disable ASCII85 so ReportLab embeds raw JPEG bytes directly under /DCTDecode.
        # Trade-off: rl_config.useA85 is process-global, so concurrent ReportLab draws on other
        # threads meanwhile emit raw (unencoded) stream bytes, which is still a valid PDF.
        prev_a85 = rl_config.useA85
        rl_config.useA85 = 0
        try:
            pdf = canvas.Canvas(buf)
            for kind, data in pages:
                if kind is FileKind.jpeg:
                    _draw_jpeg(pdf, data)
                else:
                    png_data = heic.heic_to_png(data) if kind is FileKind.heic else data
                    _draw_png(pdf, png_data)
                pdf.showPage()
            pdf.save()
        finally:
            rl_config.useA85 = prev_a85
    return buf.getvalue()
