"""Join staged photos (JPEG, PNG, HEIC) into a single upright PDF.

JPEGs are embedded verbatim as DCTDecode streams without re-encoding, with EXIF orientation
applied via the PDF page transformation matrix so the upright page size and image pixels match.
PNGs are embedded losslessly (FlateDecode), and HEICs are converted first via `reading/heic.py`.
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
    page_w, page_h = (height, width) if orientation in _SWAPS_AXES else (width, height)
    pdf.setPageSize((page_w, page_h))
    pdf.saveState()
    pdf.transform(*_orientation_matrix(orientation, width, height))
    pdf.drawImage(ImageReader(io.BytesIO(data)), 0, 0, width=width, height=height)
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
