"""Recordings made in code: the box structure of an MP4, 3GP or MOV file, with no real sound.
Nothing here needs a sound tool, so it runs on any machine."""

from __future__ import annotations

import struct
from collections.abc import Sequence
from datetime import UTC, datetime

_EPOCH = datetime(1904, 1, 1, tzinfo=UTC)


def box(kind: bytes, payload: bytes = b"") -> bytes:
    return struct.pack(">I4s", len(payload) + 8, kind) + payload


def track(handler: bytes) -> bytes:
    hdlr = box(b"hdlr", bytes(8) + handler + bytes(12) + b"\x00")
    return box(b"trak", box(b"tkhd", bytes(84)) + box(b"mdia", box(b"mdhd", bytes(24)) + hdlr))


def movie_header(created: datetime | None, version: int = 0) -> bytes:
    seconds = 0 if created is None else int((created - _EPOCH).total_seconds())
    wide = ">QQIQ" if version else ">IIII"
    times = struct.pack(wide, seconds, seconds, 1000, 5000)
    return box(b"mvhd", bytes([version, 0, 0, 0]) + times + bytes(80))


def mp4(
    brand: bytes = b"mp42",
    tracks: Sequence[bytes] = (b"soun",),
    created: datetime | None = None,
    *,
    version: int = 0,
    sound: bytes = b"made up sound " * 100,
    moov_first: bool = False,
) -> bytes:
    """A file as a phone's recorder writes it: by default the index comes after the sound."""
    head = box(b"ftyp", brand + bytes(4) + brand)
    moov = box(b"moov", movie_header(created, version) + b"".join(track(t) for t in tracks))
    mdat = box(b"mdat", sound)
    return head + (moov + mdat if moov_first else mdat + moov)
