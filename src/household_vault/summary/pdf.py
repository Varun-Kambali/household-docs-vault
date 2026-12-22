"""`<Name> - What we have.pdf`: the What we have page of one person (or Home) as a printable A4
file in that person's folder of the vault.

The PDF draws the `Summary` it is given and never reads a stored field itself, so every value
in it was already masked by the model (identifiers keep their last four, card numbers never
reach a row). Notes are masked by the model too, so the web page and the PDF agree.

Known limit: the font is Helvetica, which holds Latin-1 only. A character outside it (Devanagari,
Kannada, an emoji) is written as "?" and the page still comes out. The page is made from the
stored fields on the day it is written; settings changes (the checklist, the window) wait for the
nightly run (Task 44), which writes every page again.
"""

import re
import unicodedata
from collections.abc import Callable
from datetime import date
from io import BytesIO
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfgen.canvas import Canvas
from reportlab.platypus import (
    CondPageBreak,
    Flowable,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from household_vault.db import Store
from household_vault.doctypes import AREA_FOLDER
from household_vault.filing.names import clean_component, person_folder
from household_vault.people import Household
from household_vault.search.answer import format_amount, format_date
from household_vault.search.vocab import TYPE_LABELS
from household_vault.summary.model import (
    Row,
    Summary,
    SummarySettings,
    load_summary_settings,
    summarise,
    valid_owner_ids,
)
from household_vault.vaultroot import MAX_NAME_BYTES, VaultGone, VaultRoot, check_component

__all__ = ["format_amount", "render_pdf", "summary_path", "write_all", "write_summary"]

SUFFIX = " - What we have.pdf"
NOTHING = "Nothing on file."
_STATUS = {"on file": "On file", "running out": "Running out", "expired": "Expired",
           "renewed": "Renewed", "missing": "Not on file"}  # fmt: skip
_MARGIN = 14 * mm
_ROOM = 50 * mm  # a heading never ends a page: room for it and a few rows
_INK = colors.HexColor("#1a1a1a")
_RULE = colors.HexColor("#b8b8b8")
_HEAD_BG = colors.HexColor("#ececec")

_BASE = ParagraphStyle("base", fontName="Helvetica", fontSize=8, leading=10, textColor=_INK)
_CELL = _BASE
_HEAD = ParagraphStyle("head", parent=_BASE, fontName="Helvetica-Bold")
_TITLE = ParagraphStyle("title", parent=_BASE, fontName="Helvetica-Bold", fontSize=18, leading=22)
_H2 = ParagraphStyle("h2", parent=_BASE, fontName="Helvetica-Bold", fontSize=12, leading=15,
                     spaceBefore=12, spaceAfter=4)  # fmt: skip
_SMALL = ParagraphStyle("small", parent=_BASE, fontSize=9, leading=12)

# A table row cannot be taller than a page, so a cell shows at most this many characters and
# lines and a clipped value ends in "...". 400 characters in the narrowest column (about 11
# characters a line) is under 40 lines, a third of a page.
_MAX_CELL_CHARS = 400
_MAX_CELL_LINES = 12
_CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")


def _latin1(text: str) -> str:
    out: list[str] = []
    for char in unicodedata.normalize("NFC", text):
        try:
            char.encode("cp1252")
        except UnicodeEncodeError:
            char = "?"
        out.append(char)
    return "".join(out)


def _markup(text: str) -> str:
    """Plain text made safe for a Paragraph: control characters out, `&`, `<` and `>` escaped,
    line breaks kept, and anything Helvetica cannot draw written as "?"."""
    cleaned = _CONTROL.sub(" ", _latin1(text.replace("\r\n", "\n").replace("\r", "\n")))
    return escape(cleaned).replace("\n", "<br/>")


def _clip(text: str) -> str:
    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    clipped = len(lines) > _MAX_CELL_LINES
    text = "\n".join(lines[:_MAX_CELL_LINES])
    if len(text) > _MAX_CELL_CHARS:
        text, clipped = text[: _MAX_CELL_CHARS - 3].rstrip(), True
    return text + "..." if clipped else text


def _cell(text: str, style: ParagraphStyle = _CELL) -> Paragraph:
    return Paragraph(_markup(_clip(text)) or "-", style)


def _sentence(label: str) -> str:
    """Only the first letter is raised, so "PAN card" and "Aadhaar card" stay as they are."""
    return label[:1].upper() + label[1:]


def _details(row: Row) -> str:
    return "\n".join(f"{_sentence(label)}: {value}" for label, value in row.key_details)


def _due(row: Row) -> str:
    return format_date(row.due) if row.due is not None else ""


def _type_status(row: Row) -> tuple[str, str]:
    status = _STATUS[row.status]
    return _sentence(TYPE_LABELS[row.doc_type]), f"{status}\n{_due(row)}" if row.due else status


def _table(header: list[str], rows: list[list[Paragraph]], widths: list[float]) -> Table:
    table = Table(
        [[Paragraph(_markup(h), _HEAD) for h in header], *rows],
        colWidths=widths,
        repeatRows=1,
    )
    table.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("BACKGROUND", (0, 0), (-1, 0), _HEAD_BG),
                ("LINEBELOW", (0, 0), (-1, -1), 0.4, _RULE),
                ("LEFTPADDING", (0, 0), (-1, -1), 3),
                ("RIGHTPADDING", (0, 0), (-1, -1), 3),
                ("TOPPADDING", (0, 0), (-1, -1), 3),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
            ]
        )
    )
    return table


def _attention(rows: list[Row], width: float) -> Table:
    body = []
    for row in rows:
        label, _status = _type_status(row)
        body.append(
            [
                _cell(row.reason or _STATUS[row.status]),
                _cell(label),
                _cell(_details(row)),
                _cell(_due(row)),
            ]
        )
    widths = [width * f for f in (0.22, 0.22, 0.38, 0.18)]
    return _table(["Why", "Type", "Details", "Due"], body, widths)


def _area(rows: list[Row], width: float) -> Table:
    body = []
    for row in rows:
        label, status = _type_status(row)
        body.append(
            [
                _cell(label),
                _cell(status),
                _cell(_details(row)),
                _cell(row.paper),
                _cell(row.login),
                _cell(row.rel_path or ""),
            ]
        )
    widths = [width * f for f in (0.14, 0.13, 0.22, 0.17, 0.17, 0.17)]
    return _table(["Type", "Status", "Details", "Paper", "Login", "Path"], body, widths)


def _neutral(canvas: Canvas, _doc: SimpleDocTemplate) -> None:
    """The library names itself as Producer by default; the page carries the title only."""
    canvas.setProducer("")
    canvas.setCreator("")


def render_pdf(summary: Summary) -> bytes:
    """The page as A4 PDF bytes. The same summary gives the same bytes. The only metadata is
    the title."""
    buffer = BytesIO()
    title = f"{summary.name} - What we have"
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=_MARGIN,
        rightMargin=_MARGIN,
        topMargin=_MARGIN,
        bottomMargin=_MARGIN,
        title=_latin1(title),
        author="",
        subject="",
        creator="",
        invariant=1,
    )
    width = A4[0] - 2 * _MARGIN
    story: list[Flowable] = [
        Paragraph(_markup(title), _TITLE),
        Spacer(1, 3),
        Paragraph(_markup(f"Made on {format_date(summary.generated)}"), _SMALL),
    ]
    if not summary.attention and not summary.groups:
        story += [Spacer(1, 12), Paragraph(NOTHING, _SMALL)]
    else:
        story += [CondPageBreak(_ROOM), Paragraph("Needs attention", _H2)]
        if summary.attention:
            story.append(_attention(summary.attention, width))
        else:
            story.append(Paragraph("Nothing needs attention.", _SMALL))
        for area, rows in summary.groups:
            story += [CondPageBreak(_ROOM), Paragraph(_markup(AREA_FOLDER[area]), _H2)]
            story.append(_area(rows, width))
    doc.build(story, onFirstPage=_neutral, onLaterPages=_neutral)
    return buffer.getvalue()


def summary_path(person_id: str, household: Household) -> str:
    """`<person folder>/<Name> - What we have.pdf`, inside that person's folder."""
    return page_in(person_folder(person_id, household))


def page_in(folder: str) -> str:
    """The page's path in a person's folder."""
    stem = clean_component(folder, max_bytes=MAX_NAME_BYTES - len(SUFFIX.encode()))
    return f"{folder}/{check_component(stem + SUFFIX)}"


def write_summary(
    root: VaultRoot,
    store: Store,
    person_id: str,
    today: date,
    settings: SummarySettings | None = None,
) -> str | None:
    """Write one person's page and return its path in the vault. A person with no documents
    and no checklist gets no page, so None, unless a page is there already: it is written
    again as "Nothing on file". A page whose bytes are the same as the file's is not
    written, so Drive has nothing to sync. `VaultGone` and OS errors reach the caller, who
    tries again later; `write_atomic` leaves no partial file."""
    summary = summarise(store, person_id, today, settings or load_summary_settings(store))
    rel = summary_path(person_id, store.household())
    present = root.exists(rel)
    if not present and not summary.attention and not summary.groups:
        return None
    data = render_pdf(summary)
    if present and root.read_bytes(rel) == data:
        return rel
    root.mkdirs(rel.rsplit("/", 1)[0])
    root.write_atomic(rel, data)
    return rel


def write_all(
    root: VaultRoot,
    store: Store,
    today: date,
    settings: SummarySettings,
    record_error: Callable[[str, str], None],
) -> None:
    """Every owner with something on file, a checklist, or a page already: a page emptied by
    an undo reads "Nothing on file" instead of going stale. One owner's failure never stops
    the others: a page that cannot be drawn is passed to `record_error` as the owner id and the
    error's type name (never the content). A vault that is gone is gone for everyone, so
    `VaultGone` ends the run at once; another OS error is raised after the loop, so the caller
    tries again later."""
    later: OSError | None = None
    for person_id in sorted(valid_owner_ids(store)):
        try:
            write_summary(root, store, person_id, today, settings)
        except VaultGone:
            raise
        except OSError as exc:
            later = later or exc
        except Exception as exc:
            record_error(person_id, type(exc).__name__)
    if later is not None:
        raise later
