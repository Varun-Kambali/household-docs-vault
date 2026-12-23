"""Decide what a file is from its bytes. The name is never trusted."""

import io
from enum import StrEnum
from pathlib import PurePosixPath
from typing import BinaryIO

from household_vault.intake.mp4 import has_picture, sound_only


class FileKind(StrEnum):
    pdf = "pdf"
    jpeg = "jpeg"
    png = "png"
    heic = "heic"
    audio = "audio"


# A recording keeps its own kind of file, so it has no entry here (see `recording_extension`).
EXTENSION: dict[FileKind, str] = {
    FileKind.pdf: "pdf",
    FileKind.jpeg: "jpg",
    FileKind.png: "png",
    FileKind.heic: "heic",
}

_HEIC_BRANDS = frozenset({b"heic", b"heix", b"heim", b"heis", b"mif1", b"msf1"})
_MP3_FRAMES = (b"\xff\xfb", b"\xff\xf3", b"\xff\xf2")
_AAC_FRAMES = (b"\xff\xf1", b"\xff\xf9")
_STARTS: dict[bytes, str] = {
    b"ID3": "mp3",
    **dict.fromkeys(_MP3_FRAMES, "mp3"),
    **dict.fromkeys(_AAC_FRAMES, "aac"),
    b"fLaC": "flac",
    b"OggS": "ogg",
    b"caff": "caf",
    b"#!AMR": "amr",
}
# The endings that fit each kind of sound, the one to file with first. An ID3 tag can stand before
# AAC as well as MP3. WebM is not among them: the Mac cannot open it.
_FITS: dict[str, tuple[str, ...]] = {
    "m4a": ("m4a", "m4b", "mp4"),
    "3gp": ("3gp", "3gpp"),
    "mov": ("mov",),
    "mp3": ("mp3", "aac"),
    "aac": ("aac",),
    "wav": ("wav",),
    "flac": ("flac",),
    "ogg": ("ogg", "oga", "opus"),
    "caf": ("caf",),
    "amr": ("amr",),
}
RECORDING_EXTENSIONS = frozenset(ext for fits in _FITS.values() for ext in fits)
# The endings that say "a recording". A .mp4 or .mov file is as likely to be a video.
_SOUND_NAMES = RECORDING_EXTENSIONS - {"mp4", "mov"}


def sniff(source: bytes | BinaryIO) -> FileKind | None:
    """The kind of file source is, or None. Give the whole file, as its bytes or as an open file:
    an MP4, 3GP or MOV file is a recording only when its index, which can be at the very end,
    lists sound and no picture."""
    file = io.BytesIO(source) if isinstance(source, bytes) else source
    file.seek(0)
    head = file.read(64)
    if head.startswith(b"%PDF-"):
        return FileKind.pdf
    if head.startswith(b"\xff\xd8\xff"):
        return FileKind.jpeg
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return FileKind.png
    if head[4:8] == b"ftyp":
        brand = head[8:12]
        if brand in _HEIC_BRANDS:
            return FileKind.heic
        return FileKind.audio if sound_only(file) else None
    if head.startswith(b"RIFF") and head[8:12] == b"WAVE":
        return FileKind.audio
    if head.startswith(tuple(_STARTS)):
        return FileKind.audio
    return None


def _suffix(name: str) -> str:
    return PurePosixPath(name).suffix.lower().lstrip(".")


def names_a_recording(name: str) -> bool:
    return _suffix(name) in _SOUND_NAMES


def broken_recording(name: str, source: bytes | BinaryIO, content_type: str = "") -> bool:
    """True when the name or the type says a recording and the bytes hold none, and they are not
    a whole video either: most likely a recording that is damaged or was cut short."""
    said = content_type.startswith("audio/") and content_type != "audio/webm"
    if not said and not names_a_recording(name):
        return False
    file = io.BytesIO(source) if isinstance(source, bytes) else source
    return sniff(file) is None and not has_picture(file)


def recording_extension(name: str, source: bytes | BinaryIO) -> str | None:
    """The ending a recording is filed with: the one it came with when that fits what the bytes
    are, else the one they call for. None when the bytes are not sound at all."""
    file = io.BytesIO(source) if isinstance(source, bytes) else source
    if sniff(file) is not FileKind.audio:
        return None
    file.seek(0)
    head = file.read(12)
    if head[4:8] == b"ftyp":
        brand = head[8:12]
        family = "3gp" if brand.startswith(b"3g") else "mov" if brand == b"qt  " else "m4a"
    elif head.startswith(b"RIFF"):
        family = "wav"
    else:
        family = next(ext for start, ext in _STARTS.items() if head.startswith(start))
    suffix = _suffix(name)
    return suffix if suffix in _FITS[family] else _FITS[family][0]
