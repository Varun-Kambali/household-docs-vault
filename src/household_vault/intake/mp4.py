"""The boxes of an MP4, 3GP or MOV file, as far as Arca needs them: what its tracks hold and when
it was recorded. Only box headers are read, and the file is crossed by their sizes, because the
index (`moov`) can come after gigabytes of sound."""

from __future__ import annotations

import struct
from collections.abc import Iterator
from datetime import UTC, date, datetime, timedelta
from typing import BinaryIO

# A made file cannot keep Arca busy. Inside the index there are a few dozen boxes. At the top a
# recording written in pieces has two for each piece: 14,400 for two hours at one piece a second.
_MAX_TOP_BOXES = 50_000
_MAX_BOXES = 4096
# A day before this is a clock that was never set.
_EARLIEST = date(2000, 1, 1)
_EPOCH = datetime(1904, 1, 1, tzinfo=UTC)
_PICTURE = frozenset({b"vide", b"auxv", b"pict"})


class _Broken(Exception):
    """A box that is cut short or says something impossible."""


class _Walk:
    def __init__(self, file: BinaryIO) -> None:
        self.file = file
        self.size = file.seek(0, 2)
        self.top = 0
        self.boxes = 0

    def read(self, at: int, n: int) -> bytes:
        self.file.seek(at)
        return self.file.read(n)

    def children(self, start: int, end: int) -> Iterator[tuple[bytes, int, int]]:
        """(type, start of its content, end) of each box between start and end."""
        at = start
        while end - at >= 8:
            if start == 0:
                self.top += 1
            else:
                self.boxes += 1
            if self.top > _MAX_TOP_BOXES or self.boxes > _MAX_BOXES:
                raise _Broken
            size, kind = struct.unpack(">I4s", self.read(at, 8))
            head = 8
            if size == 1:  # a long size follows the type
                long = self.read(at + 8, 8)
                if len(long) < 8:
                    raise _Broken
                size, head = struct.unpack(">Q", long)[0], 16
            elif size == 0:  # to the end of what holds it
                size = end - at
            if size < head or at + size > end:
                # What a phone's maker adds after the last box reads as a box that does not fit.
                # The index or the sound not fitting is a file that was cut off.
                if start == 0 and kind not in (b"moov", b"mdat") and size > end - at:
                    return
                raise _Broken
            yield kind, at + head, at + size
            at += size

    def inside(self, start: int, end: int, kind: bytes) -> Iterator[tuple[int, int]]:
        return ((s, e) for found, s, e in self.children(start, end) if found == kind)

    def index(self) -> tuple[int, int] | None:
        found = None
        for kind, start, end in self.children(0, self.size):  # all of them: a cut one counts
            if kind == b"moov" and found is None:
                found = (start, end)
        return found


def _handlers(file: BinaryIO) -> set[bytes] | None:
    """What the file's tracks hold, or None for a file that is broken or cut short."""
    try:
        walk = _Walk(file)
        index = walk.index()
        if index is None:
            return None
        handlers: set[bytes] = set()
        for trak in walk.inside(*index, b"trak"):
            for media in walk.inside(*trak, b"mdia"):
                for start, end in walk.inside(*media, b"hdlr"):
                    # version and flags, then a field QuickTime uses, then what the track holds
                    if end - start < 12:
                        raise _Broken
                    handlers.add(walk.read(start + 8, 4))
    except (_Broken, struct.error):
        return None
    return handlers


def sound_only(file: BinaryIO) -> bool:
    """True when the file has a sound track and no picture track."""
    handlers = _handlers(file)
    return handlers is not None and b"soun" in handlers and not handlers & _PICTURE


def has_picture(file: BinaryIO) -> bool:
    """True when the file is whole and has a picture track: a video."""
    handlers = _handlers(file)
    return handlers is not None and bool(handlers & _PICTURE)


def recorded_at(file: BinaryIO) -> datetime | None:
    """When the file says it was recorded (`mvhd`), in this Mac's time, or None."""
    try:
        walk = _Walk(file)
        if walk.read(4, 4) != b"ftyp":
            return None
        index = walk.index()
        if index is None:
            return None
        for start, _ in walk.inside(*index, b"mvhd"):
            wide = walk.read(start, 1) == b"\x01"
            raw = walk.read(start + 4, 8 if wide else 4)
            seconds = int.from_bytes(raw, "big")
            return (_EPOCH + timedelta(seconds=seconds)).astimezone() if seconds else None
    except (_Broken, struct.error, OverflowError):
        return None
    return None


def recorded_day(file: BinaryIO, today: date) -> date | None:
    """The day of the recording as the file has it, or None when it has none that a recorder
    could have written. The file is never changed, so this can be asked again at any time."""
    recorded = recorded_at(file)
    if recorded is None or not _EARLIEST <= recorded.date() <= today:
        return None
    return recorded.date()
