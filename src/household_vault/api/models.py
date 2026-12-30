"""Request and response shapes. No response model has a field that can hold a secret."""

from __future__ import annotations

import unicodedata
from datetime import date, datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    JsonValue,
    StringConstraints,
    field_validator,
    model_validator,
)

from household_vault.doctypes import Area, DocType
from household_vault.filing.questions import AnswerKind
from household_vault.intake.papers import PaperState
from household_vault.search.dates import DateRange
from household_vault.search.query import Query
from household_vault.search.vocab import DateRole
from household_vault.visits.medicines import State, Why
from household_vault.visits.note import ChoiceId, Part
from household_vault.visits.store import VisitState
from household_vault.visits.strengths import Change


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


NOTE_MAX = 200


def _plain_text(value: object) -> object:
    """Plain text only: control and format characters (a bidi override, a NUL, an escape) are
    dropped, tabs and line breaks become one space, and the ends are trimmed."""
    if not isinstance(value, str):
        return value
    kept = [
        " " if c in "\n\r\t" else c
        for c in value
        if unicodedata.category(c) not in ("Cc", "Cf") or c in "\n\r\t"
    ]
    return " ".join("".join(kept).split())


class NotesIn(Strict):
    paper: Annotated[str, Field(max_length=NOTE_MAX)]
    login: Annotated[str, Field(max_length=NOTE_MAX)]

    @field_validator("paper", "login", mode="before")
    @classmethod
    def _plain(cls, value: object) -> object:
        return _plain_text(value)


class NotesOut(BaseModel):
    paper: str
    login: str


class Health(BaseModel):
    status: str
    version: str
    reader: str


class OptionOut(BaseModel):
    value: str
    label: str


class QuestionOut(BaseModel):
    reason: str
    text: str
    short: str
    answer_kind: str
    options: list[OptionOut]
    field: str | None = None


class ActivityOut(BaseModel):
    id: int
    time: datetime
    item_id: int | None
    step: str
    outcome: str
    file: str | None
    detail: str
    actions: list[str]
    # Set with `open` on a filed item: the document the viewer opens.
    document_id: str | None = None
    # On a filing that was taken back afterwards, maybe on another day.
    undone_later: bool = False
    # Who asked for it, by the names they had then. Neither on a step Arca took by itself.
    by_name: str | None = None
    by_device: str | None = None


class ActivityDayOut(BaseModel):
    day: str
    papers: int
    events: int
    filed: int
    needs_you: int
    problems: int


class ActivityDaysOut(BaseModel):
    days: list[ActivityDayOut]
    more: bool


class ProgressOut(BaseModel):
    waiting: int
    current: str | None
    step: str | None
    total_in_batch: int
    done_in_batch: int
    asked_in_batch: int
    batch_started_at: datetime | None


class NeedsALookOut(BaseModel):
    id: int
    name: str
    paper: str | None
    recording: bool
    file: str | None
    reasons: list[str]
    question: QuestionOut
    since: datetime
    locked: str | None = None  # why this phone may not answer it, in words, or None


class RemoveIn(Strict):
    confirm: bool = False


class AnswerIn(Strict):
    kind: AnswerKind
    value: str = ""
    field: str | None = None
    # Discarding a file that is not a copy deletes the only copy. The screen asks first and
    # then sends this flag.
    confirm: bool = False


class AnswerManyIn(Strict):
    item_ids: list[int] = Field(min_length=1, max_length=500)
    value: str


class UnlockIn(Strict):
    password: str
    save: bool = False
    master_password: str | None = None


class MasterPasswordIn(Strict):
    master_password: str


class SecretsStatusOut(BaseModel):
    exists: bool
    unlocked: bool


class SecretOut(BaseModel):
    """Returned only by `POST /v1/documents/{doc_id}/secret` with `Cache-Control: no-store`."""

    number: str
    expiry: str
    cvv: str | None = None


class ItemOut(BaseModel):
    id: int
    state: str


class CardOut(BaseModel):
    status: str
    document_id: str | None = None
    item_id: int | None = None


class FieldLine(BaseModel):
    page: int  # from 1
    lines: list[int]  # as the API counts them, from 0


class DocumentOut(BaseModel):
    id: str
    item_id: int
    doc_type: str
    owner: str
    area: str
    rel_path: str
    doc_date: date
    date_source: str
    description: str
    fields: dict[str, Any]
    issues: dict[str, Any]
    created_at: datetime
    drive_path: str
    people: list[str]
    field_kinds: dict[str, str]
    page_count: int
    field_lines: dict[str, FieldLine]
    has_secret: bool = False
    changing_to: str | None = None  # a change of kind that waits to be confirmed
    locked: str | None = None  # why this phone may not change it, in words, or None


# -- search ---------------------------------------------------------------------------------------

MAX_PROMPT = 300


class SearchIn(Strict):
    prompt: str
    full: bool = False
    # A reading the screen already holds, with one part of its sentence changed: runs again
    # without reading the prompt a second time.
    query: QueryIn | None = None
    change: PartChange | None = None

    @field_validator("prompt")
    @classmethod
    def _length(cls, value: str) -> str:
        value = value.strip()
        if not 1 <= len(value) <= MAX_PROMPT:
            raise ValueError("a prompt is 1 to 300 characters")
        return value


class LineRefOut(BaseModel):
    page: int
    idx: int
    bbox: tuple[float, float, float, float]


class RowOut(BaseModel):
    document_id: str
    doc_type: str
    owner: str
    people: list[str]
    area: str
    rel_path: str
    drive_path: str
    doc_date: date
    key_fields: dict[str, JsonValue]
    field_kinds: dict[str, str]
    date: date | None
    score: float
    lines: list[LineRefOut]
    locked: str | None = None  # why this phone may not change it


class QueryIn(Strict):
    """A query as the screen sends it back: the same shape the search returned."""

    intent: Literal["lookup", "list", "find"]
    people: list[Annotated[str, StringConstraints(max_length=64)]] = Field(
        default=[], max_length=20
    )
    types: list[DocType] = Field(default=[], max_length=len(DocType))
    areas: list[Area] = Field(default=[], max_length=len(Area))
    field: str | None = Field(default=None, max_length=64)
    role: DateRole | None = None
    range: DateRange | None = None
    place: str | None = Field(default=None, max_length=MAX_PROMPT)
    words: str = Field(default="", max_length=MAX_PROMPT)
    unread: list[Annotated[str, StringConstraints(max_length=MAX_PROMPT)]] = Field(
        default=[], max_length=20
    )
    newest: bool = False

    def to_query(self) -> Query:
        return Query(**self.model_dump())


QueryOut = Query


class PartChange(Strict):
    slot: str = Field(max_length=16)
    value: JsonValue = None

    @field_validator("value")
    @classmethod
    def _bounded(cls, value: JsonValue) -> JsonValue:
        items = value if isinstance(value, list) else [value]
        if len(items) > 20 or any(isinstance(i, str) and len(i) > MAX_PROMPT for i in items):
            raise ValueError("a part value is short")
        return value


SearchIn.model_rebuild()


class ChoiceOut(BaseModel):
    value: JsonValue
    label: str


class PartOut(BaseModel):
    slot: str
    text: str
    value: JsonValue
    options: list[ChoiceOut]


class SentenceOut(BaseModel):
    parts: list[PartOut]
    text: str


class AnswerOut(BaseModel):
    text: str
    field: str
    value: JsonValue
    document_id: str
    page: int
    lines: list[LineRefOut]
    masked: bool
    note: str | None = None  # which paper it is, when "the last" needs saying


class NoAnswerOut(BaseModel):
    reason: Literal[
        "no_documents",
        "unknown_person",
        "weak_match",
        "no_field",
        "not_on_page",
        "newest_unsure",
    ]
    closest: list[str]


class SearchOut(BaseModel):
    rows: list[RowOut]
    query: QueryOut | None = None
    sentence: SentenceOut | None = None
    answer: AnswerOut | None = None
    no_answer: NoAnswerOut | None = None
    reading: Literal["on", "off"]
    vectors: Literal["on", "off", "stale"]


class ListIn(Strict):
    query: QueryIn
    change: PartChange | None = None


class ListOut(BaseModel):
    rows: list[RowOut]
    sentence: SentenceOut
    query: QueryOut


class PersonOut(BaseModel):
    id: str
    name: str
    aliases: list[str]
    papers: int
    moving: int  # papers that still have to move after a change


class LineOut(BaseModel):
    idx: int
    text: str
    bbox: tuple[float, float, float, float]


class PageLinesOut(BaseModel):
    page: int
    lines: list[LineOut]


# -- reminders ---------------------------------------------------------------------------------


class ReminderOut(BaseModel):
    key: str
    rule: str
    document_id: str
    person_ids: list[str]
    title: str
    due: date
    fire: date
    part: str | None
    calendar_link: str | None
    custom: bool
    locked: str | None = None  # why this phone may not change it, in words, or None


class RemindMeOut(ReminderOut):
    """What Remind me answers: the reminder, its id for Undo, and whether this call made it. A
    second ask for the same document and date answers the first one with created false."""

    id: int
    created: bool


class ComingUpOut(BaseModel):
    reminders: list[ReminderOut]
    count_due_now: int
    handled_documents: list[str]  # papers whose reminder was marked done or snoozed ahead


class SnoozeIn(Strict):
    until: date


class RemindMeIn(Strict):
    document_id: Annotated[str, Field(min_length=1, max_length=64)]
    due: date


class LeadIn(Strict):
    """One lead time: a number of days before the due date, or of months."""

    days: Annotated[int, Field(ge=0, le=400)] | None = None
    months: Annotated[int, Field(ge=0, le=24)] | None = None

    @model_validator(mode="after")
    def _one(self) -> LeadIn:
        if (self.days is None) == (self.months is None):
            raise ValueError("a lead is days or months, not both and not neither")
        return self


class ReminderSettingsIn(Strict):
    leads: dict[
        Annotated[str, Field(max_length=40)],
        Annotated[list[LeadIn], Field(min_length=1, max_length=6)],
    ]
    horizon_days: Annotated[int, Field(ge=7, le=365)]


class ReminderSettingsOut(BaseModel):
    leads: dict[str, list[LeadIn]]
    horizon_days: int
    locked: str | None = None  # why this phone may not change them


# -- what we have ------------------------------------------------------------------------------


class KeyDetailOut(BaseModel):
    label: str
    value: str
    identifier: bool


class SummaryRowOut(BaseModel):
    document_id: str | None
    doc_type: str
    type_label: str
    area: str
    status: Literal["on file", "running out", "expired", "renewed", "missing"]
    key_details: list[KeyDetailOut]
    due: date | None
    paper: str
    login: str
    rel_path: str | None
    reason: str | None
    date_missing: bool


class SummaryGroupOut(BaseModel):
    area: str
    rows: list[SummaryRowOut]


class SummaryOut(BaseModel):
    person_id: str
    name: str
    attention: list[SummaryRowOut]
    groups: list[SummaryGroupOut]
    window_days: int
    generated: date
    pdf_path: str
    pdf_exists: bool
    locked: str | None = None  # why this phone may not change the list of papers to have


class ChecklistIO(Strict):
    checklist: dict[
        Annotated[str, Field(max_length=64)], Annotated[list[str], Field(max_length=60)]
    ]


class ChecklistOut(BaseModel):
    checklist: dict[str, list[str]]


class SummarySettingsIO(Strict):
    window_days: Annotated[int, Field(ge=7, le=365)]


# -- papers ------------------------------------------------------------------------------------


class PaperOut(BaseModel):
    client_id: UUID
    item_id: int
    state: PaperState
    title: str
    document_id: str | None = None
    where: str | None = None
    reason: str | None = None


# -- checking a doctor's visit (ADR 0045) ----------------------------------------------------------


class ClipOut(BaseModel):
    number: int  # of the sentence
    start: float
    end: float
    words: str
    heard: bool  # False: not sure anyone said this
    # False: a line of a medicine row that says nothing about the medicine itself, to be folded
    # away. A row can have no main line, and then all are shown.
    main: bool


class VisitChoiceOut(BaseModel):
    choice: ChoiceId
    name: str | None  # of "paper" and "heard": what the answer puts in the note
    dose: str | None


class VisitAnswerOut(BaseModel):
    choice: ChoiceId
    text: str | None
    dose: str | None
    # made up for this one answer; null when it followed by itself. On a next visit it also covers
    # the other one that is kept. The page sends it back as it is
    mark: str | None


class SaidMedicineOut(BaseModel):
    name: str
    doses: list[str]
    timing: str | None
    duration: str | None
    change: Change


class PlaceOut(BaseModel):
    """One printed row on a page of the prescription, as `bbox` of the page lines counts it."""

    page: int  # from 1
    top: float
    bottom: float
    left: float
    right: float


class PrintedMedicineOut(BaseModel):
    name: str | None
    dose: str | None
    timing: str | None
    duration: str | None
    place: PlaceOut | None  # None: open the prescription


class VisitBeforeOut(BaseModel):
    choice: ChoiceId
    text: str | None
    dose: str | None  # the answer's own, or the one strength the answer was about
    name: str | None  # of the medicine the answer was about
    mark: str | None


class VisitLineOut(BaseModel):
    key: str
    part: Part
    words: str | None
    # the medicine of a line that is there only to keep an answer about it: "Telma 40 mg / 80 mg"
    about: str | None
    day: date | None  # the next visit the words give
    state: State | None  # of a medicine row, and why it is asked
    why: list[Why]
    # with "other_name": the names of the other side it may be known by, each with its strength as
    # printed or as said. It is never said that they are one medicine.
    other_names: list[str]
    # of a row that was only heard: the one name of the person's own papers and visits that a
    # second listen wrote there. A question only; accepted, it is answered as typed
    offer: str | None
    heard: SaidMedicineOut | None
    paper: PrintedMedicineOut | None
    clips: list[ClipOut]
    choices: list[VisitChoiceOut]
    needs: bool
    beside: str | None
    answer: VisitAnswerOut | None
    before: VisitBeforeOut | None  # answered when the row showed something else; never applied


class VisitPaperOut(BaseModel):
    """A prescription of the person, in use or one that could be meant."""

    id: str
    description: str
    day: date
    day_printed: bool  # False: the day it arrived


class GapOut(BaseModel):
    kind: Literal["nobody", "nothing_written"]
    start: float
    end: float


class OpenVisitOut(BaseModel):
    """A visit that nobody has confirmed, for the lists that say it waits."""

    id: str  # the recording's document id
    person: str
    person_name: str
    day: date
    state: VisitState
    trouble: str | None
    locked: str | None  # why this phone may not change it


class VisitSettledOut(BaseModel):
    """A line of a confirmed visit, as it stood when it was confirmed."""

    part: Part
    choice: ChoiceId
    name: str | None
    dose: str | None
    about: str | None  # as on the line
    words: str | None
    day: date | None
    timing: str | None
    duration: str | None
    heard: SaidMedicineOut | None  # both records whole, as they were shown
    paper: PrintedMedicineOut | None  # without a place
    why: list[Why]  # why the row was asked: "another_day", "not_all_read", "no_name" and so on
    by_person: bool
    order: int | None  # a later answer has a higher one; null when no person gave it
    clips: list[ClipOut]


class VisitOut(BaseModel):
    id: str  # the recording's document id
    person: str
    person_name: str
    day: date
    day_known: bool
    state: VisitState
    trouble: str | None
    noisy: bool
    seen: str  # sent back to confirm exactly this
    locked: str | None  # why this phone may not change it
    prescription: VisitPaperOut | None
    no_prescription: bool  # a person said that none of them is this visit's
    others: list[VisitPaperOut]
    lines: list[VisitLineOut]  # none once confirmed
    settled: list[VisitSettledOut]  # only once confirmed
    left: int  # lines that still need an answer
    # the rows answered as being another one, where a row they may be one with says so too, or none
    # of those is a medicine: the visit cannot be confirmed like that, because the note may not
    # have the medicine. Of two such rows both are named
    nowhere: list[str]
    failed: list[str]  # parts the model gave no usable answer for
    gaps: list[GapOut]
    lines_said: int  # that were written down, and how many of them were heard well
    lines_heard: int
    mostly_unheard: bool  # too few of them, so medicines may be missing
    mostly_unheard_words: str | None  # what to say then, on the page and in the note
    confirmed_by: str | None
    confirmed_at: datetime | None


class HeardAgainOut(VisitOut):
    cleared_answers: int


class LineAnswerIn(Strict):
    choice: Annotated[str, Field(max_length=20)] | None  # null takes the answer back
    text: Annotated[str, Field(max_length=80)] | None = None
    dose: Annotated[str, Field(max_length=40)] | None = None
    # the mark of the answer the page showed on this line, or of the one before on an open line,
    # null for neither: another one that came meanwhile is not written over. Left out, it is.
    shown: Annotated[str, Field(max_length=40)] | None = None
    # for the last question only: the numbers of the clips that the page showed under it
    at: Annotated[list[Annotated[int, Field(ge=0)]], Field(max_length=5000)] | None = None

    @field_validator("text", "dose", mode="before")
    @classmethod
    def _plain(cls, value: object) -> object:
        return _plain_text(value)


class VisitAddIn(Strict):
    """A medicine that is on no line."""

    choice: Literal["typed", "stopped"]
    text: Annotated[str, Field(min_length=1, max_length=80)]
    dose: Annotated[str, Field(max_length=40)] | None = None
    # made up by the form when it opens: sent again with the same one, it adds nothing, and is
    # refused when the line it added says something else
    once: Annotated[str, Field(max_length=40, pattern=r"^[A-Za-z0-9-]+$")] | None = None

    @field_validator("text", "dose", mode="before")
    @classmethod
    def _plain(cls, value: object) -> object:
        return _plain_text(value)


class VisitPrescriptionIn(Strict):
    doc_id: Annotated[str, Field(max_length=80)] | None  # null: Arca chooses by the day
    none_of_these: bool = False  # no prescription is this visit's

    @model_validator(mode="after")
    def _one_or_none(self) -> VisitPrescriptionIn:
        if self.none_of_these and self.doc_id is not None:
            raise ValueError("none of these names no prescription")
        return self


class VisitDayIn(Strict):
    day: date


class VisitConfirmIn(Strict):
    seen: Annotated[str, Field(max_length=80)]
