"""Which files are recordings: by their bytes, never by their name."""

from __future__ import annotations

import io
import struct
from datetime import date, datetime

import pytest

from household_vault.intake.sniff import FileKind, recording_extension, sniff
from tests.sound import box, mp4, track


@pytest.mark.parametrize("brand", [b"M4A ", b"M4B ", b"mp42", b"isom", b"3gp4", b"3gp5", b"qt  "])
def test_sound_in_a_phone_wrapper_is_recognised(brand: bytes) -> None:
    for moov_first in (False, True):
        data = mp4(brand, moov_first=moov_first)
        assert sniff(data) is FileKind.audio
        assert sniff(io.BytesIO(data)) is FileKind.audio


@pytest.mark.parametrize("brand", [b"M4A ", b"M4B ", b"mp42", b"isom", b"3gp4", b"qt  "])
def test_a_video_is_still_refused(brand: bytes) -> None:
    assert sniff(mp4(brand, tracks=(b"vide", b"soun"))) is None
    assert sniff(mp4(brand, tracks=(b"vide",))) is None
    assert sniff(mp4(brand, tracks=())) is None


@pytest.mark.parametrize(
    "head",
    [b"\xff\xf1\x50\x80", b"\xff\xf9\x50\x80", b"caff\x00\x01\x00\x00", b"#!AMR\n"],
)
def test_other_sound_files_are_recognised(head: bytes) -> None:
    assert sniff(head + bytes(64)) is FileKind.audio


def test_webm_is_not_taken() -> None:
    assert sniff(b"\x1a\x45\xdf\xa3" + bytes(64)) is None


@pytest.mark.parametrize("brand", [b"M4A ", b"M4B ", b"mp42"])
def test_a_recording_cut_short_is_not_a_recording(brand: bytes) -> None:
    whole = mp4(brand, sound=bytes(200_000))
    assert sniff(whole[:120_000]) is None


_FTYP = box(b"ftyp", b"mp42" + bytes(4))
_MOOV = box(b"moov", track(b"soun"))


@pytest.mark.parametrize(
    "data",
    [
        _FTYP,  # no index at all
        _FTYP + struct.pack(">I4s", 0, b"free"),  # a box to the end, with no index before it
        _FTYP + struct.pack(">I4s", 4, b"free") + _MOOV,  # smaller than its own header
        _FTYP + struct.pack(">I4s", 1, b"mdat") + bytes(3),  # a long size that is cut off
        _FTYP + struct.pack(">I4sQ", 1, b"free", 0) + _MOOV,
        _FTYP + _MOOV[:-5],  # the index is cut short
        _FTYP + _MOOV + struct.pack(">I4s", 5000, b"mdat") + bytes(20),  # the sound is cut short
        _FTYP + box(b"moov", struct.pack(">I4s", 500, b"trak")),  # a track past its parent
        _FTYP + box(b"moov", struct.pack(">I4s", 3, b"trak")),
        _FTYP + box(b"moov", box(b"trak", box(b"mdia", box(b"hdlr", b"\x00")))),
    ],
)
def test_a_broken_or_cut_off_file_is_not_a_recording(data: bytes) -> None:
    assert sniff(data) is None


def test_something_a_phone_adds_after_the_last_box_does_not_matter() -> None:
    assert sniff(mp4() + b"SEFH\x00\x00\x00\x01 a maker's note") is FileKind.audio


class _Huge(io.RawIOBase):
    """Five gigabytes of sound that are not there: only the boxes around them can be read."""

    def __init__(self) -> None:
        sound = 5 * 1024**3
        self.head = _FTYP + struct.pack(">I4sQ", 1, b"mdat", sound + 16)
        self.tail_at = len(self.head) + sound
        self.size = self.tail_at + len(_MOOV)
        self.at = 0
        self.read_bytes = 0

    def seek(self, offset: int, whence: int = 0) -> int:
        self.at = offset + (0 if whence == 0 else self.at if whence == 1 else self.size)
        return self.at

    def tell(self) -> int:
        return self.at

    def read(self, n: int = -1) -> bytes:
        if self.at < len(self.head):
            out = self.head[self.at : self.at + n]
        else:
            assert self.at >= self.tail_at, "the sound itself was read"
            out = _MOOV[self.at - self.tail_at : self.at - self.tail_at + n]
        self.at += len(out)
        self.read_bytes += len(out)
        return out


def test_the_index_after_gigabytes_of_sound_is_found_by_its_box_sizes() -> None:
    huge = _Huge()
    assert sniff(huge) is FileKind.audio
    assert huge.read_bytes < 1000


def test_two_hours_written_in_one_second_pieces_is_taken() -> None:
    pieces = (box(b"moof", bytes(8)) + box(b"mdat", bytes(8))) * 7200
    assert sniff(_FTYP + _MOOV + pieces) is FileKind.audio


def test_a_file_of_endless_tiny_boxes_ends() -> None:
    assert sniff(_FTYP + box(b"free") * 100_000 + _MOOV) is None


@pytest.mark.parametrize(
    ("name", "data", "extension"),
    [
        ("Voice 001.m4a", mp4(), "m4a"),
        ("VISIT.3GP", mp4(b"3gp4"), "3gp"),
        ("visit", mp4(b"3gp4"), "3gp"),
        ("visit", mp4(b"qt  "), "mov"),
        ("visit.pdf", mp4(), "m4a"),  # the name is not believed
        ("", b"RIFF\x00\x00\x00\x00WAVEfmt ", "wav"),
        ("", b"ID3\x04", "mp3"),
        ("", b"\xff\xfb\x90\x00", "mp3"),
        ("", b"\xff\xf1\x50\x80", "aac"),
        ("", b"fLaC\x00", "flac"),
        ("", b"OggS\x00", "ogg"),
        ("note.opus", b"OggS\x00", "opus"),
        ("", b"caff\x00\x01", "caf"),
        ("", b"#!AMR\n", "amr"),
        ("visit.mp3", b"not a sound", None),
        # the name's own ending is kept only when it fits what the bytes are
        ("visit.mp3", mp4(), "m4a"),
        ("visit.m4a", b"ID3\x04", "mp3"),
        ("visit.m4a", b"RIFF\x00\x00\x00\x00WAVEfmt ", "wav"),
        ("visit.wav", mp4(b"3gp4"), "3gp"),
        ("visit.m4a", mp4(b"qt  "), "mov"),
        ("visit.mp4", mp4(), "mp4"),
        ("visit.3gpp", mp4(b"3gp4"), "3gpp"),
        ("visit.oga", b"OggS\x00", "oga"),
    ],
)
def test_the_extension_of_a_filed_recording(name: str, data: bytes, extension: str | None) -> None:
    assert recording_extension(name, data) == extension


def test_a_recorded_time_is_read_from_the_file() -> None:
    from household_vault.intake.mp4 import recorded_at

    when = datetime(2026, 11, 18, 14, 0).astimezone()
    for version in (0, 1):
        data = mp4(created=when, version=version)
        assert recorded_at(io.BytesIO(data)) == when
    assert recorded_at(io.BytesIO(mp4(created=None))) is None
    assert recorded_at(io.BytesIO(b"ID3\x04" + bytes(64))) is None


def test_the_recorded_day_counts_only_when_a_recorder_could_have_written_it() -> None:
    from household_vault.intake.mp4 import recorded_day

    today = date(2026, 11, 20)
    when = datetime(2026, 11, 18, 14, 0).astimezone()
    assert recorded_day(io.BytesIO(mp4(created=when)), today) == when.date()
    for wrong in (None, datetime(1999, 12, 31, 12), datetime(2027, 1, 1)):
        made = None if wrong is None else wrong.astimezone()
        assert recorded_day(io.BytesIO(mp4(created=made)), today) is None
