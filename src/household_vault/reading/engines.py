"""The two engines the reader runs on: a page reader (text layer or OCR) and the models."""

from __future__ import annotations

import io
import json
from collections.abc import Callable
from contextlib import suppress
from dataclasses import dataclass
from typing import Any, Protocol

from PIL import Image, ImageOps, UnidentifiedImageError

from household_vault.config import ConfigError, Settings
from household_vault.doctypes import DocType
from household_vault.intake.sniff import FileKind, sniff
from household_vault.reading.cues import best_cue_match
from household_vault.reading.heic import heic_to_png
from household_vault.reading.lines import PageText
from household_vault.reading.ocr import AppleVisionOcr, OcrEngine
from household_vault.reading.ollama import UNLOAD_SECONDS, Ask, ModelUnavailable, OllamaClient
from household_vault.reading.prompt import (
    CLASSIFY_SYSTEM,
    PROMPT_V4,
    classify_prompt,
    classify_schema,
    schema_for_prompt,
    user_prompt,
)
from household_vault.reading.render import DamagedFileError, page_count, render_page, text_layer
from household_vault.reading.source import DocumentSource
from household_vault.schemas import SCHEMAS

MIN_TEXT_LAYER_CHARS = 20
DRAFT_SECONDS = 180.0


class PageReader(Protocol):
    def read_pages(
        self, source: DocumentSource, sha256: str, password: str | None
    ) -> list[PageText]: ...


class Models(Protocol):
    @property
    def name(self) -> str: ...

    def classify(self, ocr_text: str, sha256: str) -> str: ...

    def fill(self, doc_type: DocType, images: list[bytes], ocr_text: str, sha256: str) -> str: ...


@dataclass(frozen=True)
class Engines:
    pages: PageReader
    models: Models
    make_room: Callable[[], bool] = lambda: True  # unload the models the listener cannot share with
    ask: Ask | None = None  # one question to the model that drafts a visit


_ORIENTATION = 0x0112


def upright_bytes(data: bytes) -> bytes:
    """The photo as it is shown: bytes carrying a rotation tag come back as a high-quality JPEG
    with the rotation applied and no tag (a PNG of a 12 MP photo is several times larger).
    Every other file comes back unchanged, so a reading recorded for it stays valid. Bytes that
    are not an image come back as they are."""
    try:
        with Image.open(io.BytesIO(data)) as img:
            if img.getexif().get(_ORIENTATION, 1) in (0, 1):
                return data
            out = io.BytesIO()
            ImageOps.exif_transpose(img).convert("RGB").save(
                out, format="JPEG", quality=95, subsampling=0
            )
            return out.getvalue()
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError):
        return data


def open_image(data: bytes, kind: FileKind) -> Image.Image:
    """An upright RGB image from photo bytes (HEIC goes through sips first). The EXIF rotation
    tag is applied, so OCR, the vision model, the viewer and the card mask all see one frame."""
    if kind is FileKind.heic:
        data = heic_to_png(data)
    try:
        with Image.open(io.BytesIO(data)) as img:
            return ImageOps.exif_transpose(img).convert("RGB")
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError) as exc:
        raise DamagedFileError("the photo could not be read") from exc


class VisionPageReader:
    """A PDF page with a text layer is read from it; any other page is rendered and OCRed.
    With `ocr=None` a page without a text layer comes back with no lines."""

    def __init__(self, ocr: OcrEngine | None) -> None:
        self.ocr = ocr

    def _ocr(self, image: Image.Image, page: int) -> PageText:
        lines = self.ocr.read(image, page) if self.ocr else []
        return PageText(page=page, width=image.width, height=image.height, lines=lines)

    def read_pages(
        self, source: DocumentSource, sha256: str, password: str | None
    ) -> list[PageText]:
        if source.kind is FileKind.pdf:
            if source.data is None:
                raise ValueError("a PDF source needs its bytes")
            pages: list[PageText] = []
            for i in range(page_count(source.data, password)):
                width, height, lines = text_layer(source.data, i, password)
                if sum(len(ln.text) for ln in lines) >= MIN_TEXT_LAYER_CHARS:
                    pages.append(PageText(page=i, width=width, height=height, lines=lines))
                else:
                    image = render_page(source.data, i, dpi=200, password=password)
                    pages.append(self._ocr(image, i))
            return pages
        if source.kind is FileKind.audio:
            raise ValueError("audio is not a page")
        files = source.images if source.images is not None else [source.data or b""]
        return [
            self._ocr(open_image(f, sniff(f[:64]) or source.kind), i) for i, f in enumerate(files)
        ]


def prefill_for(model: str) -> bool:
    """The thinking builds of qwen3-vl ignore `think: false`; they get an empty think block
    to continue from. The instruct builds and text-only qwen3 do not need it."""
    return model.startswith("qwen3-vl") and "instruct" not in model


class OllamaModels:
    """With the vision tag pulled: the type from OCR text and the fields from page images, both
    by the vision model. Without it, both calls go to the fallback on OCR text."""

    def __init__(self, client: OllamaClient, vision_model: str, fallback_model: str) -> None:
        self.client = client
        self.vision_model = vision_model
        self.fallback_model = fallback_model
        self._vision: bool | None = None

    @property
    def name(self) -> str:
        if self._vision is False:
            return f"ollama:{self.fallback_model} (fallback, {self.vision_model} not pulled)"
        return f"ollama:{self.vision_model}"

    def _has_vision(self, timeout_s: float | None = None) -> bool:
        if self._vision is None:
            tags = self.client.tags(timeout_s)
            if self.vision_model in tags:
                self._vision = True
            elif self.fallback_model in tags:
                self._vision = False
            else:
                raise ModelUnavailable("neither the vision model nor the fallback is pulled")
        return self._vision

    @property
    def _model(self) -> str:
        return self.vision_model if self._has_vision() else self.fallback_model

    def unload(self) -> bool:
        """Give back the memory of the model that reads pages, if it is loaded. Best effort:
        nothing that goes wrong here may stop what waits for the memory. False where it is not known
        to have left."""
        with suppress(Exception):  # which model is the one asks Ollama too
            vision = self._has_vision(UNLOAD_SECONDS)
            return self.client.unload(self.vision_model if vision else self.fallback_model)
        return False

    def classify(self, ocr_text: str, sha256: str) -> str:
        model = self._model
        return self.client.chat_json(
            model, CLASSIFY_SYSTEM, classify_prompt(ocr_text), [], classify_schema(),
            prefill_for(model),
        )  # fmt: skip

    def fill(self, doc_type: DocType, images: list[bytes], ocr_text: str, sha256: str) -> str:
        model = self._model
        schema = schema_for_prompt(SCHEMAS[doc_type], as_printed=True)
        use_images = self._vision is True and bool(images)
        user = user_prompt(doc_type.value, json.dumps(schema), None if use_images else ocr_text)
        return self.client.chat_json(
            model, PROMPT_V4.system, user, images if use_images else [], schema,
            prefill_for(model),
        )  # fmt: skip


class StandInModels:
    """For CI and the Docker image: the type from the page's own title words, no fields."""

    name = "stand-in"

    def classify(self, ocr_text: str, sha256: str) -> str:
        best = best_cue_match(ocr_text)
        return json.dumps({"doc_type": (best or DocType.other).value})

    def fill(self, doc_type: DocType, images: list[bytes], ocr_text: str, sha256: str) -> str:
        return "{}"


def make_engines(settings: Settings) -> Engines:
    if settings.reader == "mac":
        client = OllamaClient(settings.ollama_url)
        # a question of a draft that has no answer by then is not waited for any longer
        drafter = OllamaClient(settings.ollama_url, timeout_s=DRAFT_SECONDS)
        models = OllamaModels(client, settings.vision_model, settings.fallback_model)

        def ask(system: str, user: str, schema: dict[str, Any]) -> dict[str, Any]:
            model = settings.draft_model
            # not recorded and not traced: what is asked about is what was said at a visit
            answer: dict[str, Any] = json.loads(
                drafter.chat_json(
                    model, system, user, [], schema, prefill_for(model), {"num_predict": 3000}
                )
            )
            return answer

        def make_room() -> bool:
            left = [models.unload(), client.unload(settings.draft_model)]  # both are asked
            return all(left)

        return Engines(VisionPageReader(AppleVisionOcr()), models, make_room, ask)
    if settings.reader == "stand-in":
        return Engines(VisionPageReader(None), StandInModels())
    if settings.reader == "recorded":
        if settings.mode != "dev" or settings.recordings_dir is None:
            raise ConfigError("the recorded reader needs development mode and VAULT_RECORDINGS")
        from household_vault.reading.recorded import recorded_engines

        return recorded_engines(settings.recordings_dir)
    raise ConfigError(f"unknown reader {settings.reader!r}")
