"""Decide what a file is from its bytes. The name is never trusted."""

import io
from enum import StrEnum
from pathlib import PurePosixPath
from typing import BinaryIO

from household_vault.intake.mp4 import sound_only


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
_M4A_BRANDS = frozenset({b"M4A ", b"M4B "})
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
# The endings a recording may be filed with. WebM is not among them: the Mac cannot open it.
RECORDING_EXTENSIONS = frozenset(
    {
        *("m4a", "m4b", "mp4", "3gp", "3gpp", "mov", "mp3", "aac"),
        *("wav", "flac", "ogg", "oga", "opus", "caf", "amr"),
    }
)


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
        if brand in _M4A_BRANDS:  # the brand itself says that it is sound
            return FileKind.audio
        return FileKind.audio if sound_only(file) else None
    if head.startswith(b"RIFF") and head[8:12] == b"WAVE":
        return FileKind.audio
    if head.startswith(tuple(_STARTS)):
        return FileKind.audio
    return None


def recording_extension(name: str, source: bytes | BinaryIO) -> str | None:
    """The ending a recording is filed with: the one it came with when that is an ending of
    sound, else the one its bytes call for. None when the bytes are not sound at all."""
    file = io.BytesIO(source) if isinstance(source, bytes) else source
    if sniff(file) is not FileKind.audio:
        return None
    suffix = PurePosixPath(name).suffix.lower().lstrip(".")
    if suffix in RECORDING_EXTENSIONS:
        return suffix
    file.seek(0)
    head = file.read(12)
    if head[4:8] == b"ftyp":
        brand = head[8:12]
        if brand.startswith(b"3g"):
            return "3gp"
        return "mov" if brand == b"qt  " else "m4a"
    if head.startswith(b"RIFF"):
        return "wav"
    return next(ext for start, ext in _STARTS.items() if head.startswith(start))
