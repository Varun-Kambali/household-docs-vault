"""The app's side of the listener, with a small program standing in for it.

No test here needs afconvert, the model or the listener's environment, except the one marked for
a Mac, which checks the conversion itself.
"""

import json
import logging
import os
import shutil
import subprocess
import sys
import textwrap
import time
import traceback
import wave
from collections.abc import Callable, Sequence
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

from household_vault.config import Settings
from household_vault.visits import hear as hearing
from household_vault.visits.hear import Heard, HearingFailed, Sentence, hear, repeats

SECRET = "metformin for the sugar"


def _wav(path: Path, seconds: float, rate: int = 16_000, channels: int = 1) -> None:
    with wave.open(str(path), "wb") as out:
        out.setnchannels(channels)
        out.setsampwidth(2)
        out.setframerate(rate)
        out.writeframes(b"\x00\x00" * int(seconds * rate) * channels)


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(staging_dir=tmp_path / "staging", listener_python=Path(sys.executable))


@pytest.fixture
def sound(tmp_path: Path) -> Path:
    path = tmp_path / "visit.m4a"
    path.write_bytes(b"the original recording")
    return path


@pytest.fixture
def converted(monkeypatch: pytest.MonkeyPatch) -> list[Path]:
    """Stands in for afconvert: a ten-second WAV, and the list of places it was written to."""
    targets: list[Path] = []

    def convert(source: Path, target: Path) -> None:
        targets.append(target)
        _wav(target, 10)

    monkeypatch.setattr(hearing, "convert", convert)
    return targets


Program = Callable[[str], None]


@pytest.fixture
def program(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Program:
    def write(body: str) -> None:
        path = tmp_path / "stand_in.py"
        path.write_text("import json, os, subprocess, sys, time\n" + textwrap.dedent(body))
        monkeypatch.setattr(hearing, "program", lambda: path)

    return write


def _answers(program: Program, *lines: tuple[float, float, str], noisy: bool = False) -> None:
    answer = {"lines": [{"start": a, "end": b, "text": t} for a, b, t in lines], "noisy": noisy}
    answer["left_out"] = [[8.5, 10.0]]
    program(f"sys.stdin.read()\nprint(json.dumps({answer!r}))")


def test_sentences_are_numbered_in_time_order(
    program: Program, converted: list[Path], sound: Path, settings: Settings
) -> None:
    _answers(program, (6.0, 8.0, " and at night. "), (1.0, 3.0, "One in the morning."), noisy=True)
    assert hear(sound, settings=settings) == Heard(
        sentences=(
            Sentence(1, 1.0, 3.0, "One in the morning.", True),
            Sentence(2, 6.0, 8.0, "and at night.", True),
        ),
        noisy=True,
        left_out=((8.5, 10.0),),
        seconds=10.0,
    )


def test_the_names_are_not_on_the_command_line(
    program: Program, converted: list[Path], sound: Path, settings: Settings, tmp_path: Path
) -> None:
    seen = tmp_path / "seen.json"
    program(f"""
        request = json.load(sys.stdin)
        with open({str(seen)!r}, "w") as out:
            json.dump({{"argv": sys.argv, "env": dict(os.environ), "request": request}}, out)
        print(json.dumps({{"lines": [], "noisy": False, "left_out": []}}))
    """)
    hear(sound, ["Telma", "Dolo"], [(2.0, 4.0), (6.0, 7.0)], settings=settings)
    got = json.loads(seen.read_text())
    assert got["request"] == {
        "sound": str(converted[0]),
        "names": ["Telma", "Dolo"],
        "between": [[2.0, 4.0], [6.0, 7.0]],
        "limit": 152,  # the app's limit for the three seconds asked for, and half a minute more
        "app": os.getpid(),
    }
    assert "Telma" not in json.dumps([got["argv"], got["env"]])
    assert got["env"]["HF_HUB_OFFLINE"] == "1"


def test_the_sound_is_converted_in_a_temporary_folder_that_is_gone_afterwards(
    program: Program, converted: list[Path], sound: Path, settings: Settings
) -> None:
    _answers(program)
    hear(sound, settings=settings)
    folder = converted[0].parent
    assert folder.parent == settings.staging_dir
    assert folder.name.startswith(".hear-")
    assert not folder.exists()
    assert sound.read_bytes() == b"the original recording"
    program("sys.exit(1)")
    with pytest.raises(HearingFailed):
        hear(sound, settings=settings)
    assert list(settings.staging_dir.iterdir()) == []


def test_a_program_that_dies_is_a_failure_and_not_a_crash(
    program: Program, converted: list[Path], sound: Path, settings: Settings
) -> None:
    program("sys.exit(139)")
    with pytest.raises(HearingFailed) as failure:
        hear(sound, settings=settings)
    assert failure.value.why == "crashed"


@pytest.mark.parametrize(
    "answer",
    [
        "not json",
        "[]",
        '{"noisy": false}',
        '{"lines": [{"start": 1}], "noisy": false, "left_out": []}',
        '{"lines": [], "noisy": false}',
        '{"lines": [], "noisy": false, "left_out": [[1]]}',
        "",
    ],
)
def test_an_answer_that_makes_no_sense_is_a_failure(
    program: Program, converted: list[Path], sound: Path, settings: Settings, answer: str
) -> None:
    program(f"sys.stdin.read()\nsys.stdout.write({answer!r})")
    with pytest.raises(HearingFailed) as failure:
        hear(sound, settings=settings)
    assert failure.value.why == "crashed"
    assert failure.value.__context__ is None


def test_a_failure_says_nothing_of_what_was_said(
    program: Program,
    converted: list[Path],
    sound: Path,
    settings: Settings,
    caplog: pytest.LogCaptureFixture,
    capfd: pytest.CaptureFixture[str],
) -> None:
    program(f"sys.stdin.read()\nprint({SECRET!r})\nsys.exit({SECRET!r})")
    with caplog.at_level(logging.DEBUG), pytest.raises(HearingFailed) as failure:
        hear(sound, [SECRET], settings=settings)
    told = "".join(traceback.format_exception(failure.value)) + repr(failure.value) + caplog.text
    captured = capfd.readouterr()
    for text in (told, captured.out, captured.err):
        assert "metformin" not in text
    assert str(sound) not in told


def _gone(pid: int) -> bool:
    for _ in range(100):
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return True
        time.sleep(0.05)
    return False


def test_a_program_that_hangs_is_stopped(
    program: Program,
    converted: list[Path],
    sound: Path,
    settings: Settings,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    pids = tmp_path / "pids"
    program(f"""
        child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
        with open({str(pids)!r}, "w") as out:
            out.write(f"{{os.getpid()}} {{child.pid}}")
        time.sleep(60)
    """)
    monkeypatch.setattr(hearing, "time_limit", lambda seconds: 2.0)
    began = time.monotonic()
    with pytest.raises(HearingFailed) as failure:
        hear(sound, settings=settings)
    assert failure.value.why == "crashed"
    assert time.monotonic() - began < 20
    own, child = map(int, pids.read_text().split())
    assert _gone(own) and _gone(child)


def test_a_listener_that_is_no_longer_wanted_is_stopped_at_once(
    program: Program, converted: list[Path], sound: Path, settings: Settings, tmp_path: Path
) -> None:
    pids = tmp_path / "pids"
    program(f"""
        child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
        with open({str(pids)!r}, "w") as out:
            out.write(f"{{os.getpid()}} {{child.pid}}")
        time.sleep(60)
    """)
    began = time.monotonic()
    with pytest.raises(hearing.Stopped):
        hear(sound, settings=settings, stop=pids.exists)
    assert time.monotonic() - began < 10
    own, child = map(int, pids.read_text().split())
    assert _gone(own) and _gone(child)


def test_the_time_limit_grows_with_the_recording() -> None:
    assert (hearing.time_limit(0), hearing.time_limit(600)) == (120, 420)


@pytest.mark.parametrize("missing", ["python", "program", "answer"])
def test_a_mac_without_the_listener_says_so(
    program: Program,
    converted: list[Path],
    sound: Path,
    settings: Settings,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    missing: str,
) -> None:
    program('sys.stdin.read()\nprint(json.dumps({"error": "not_set_up"}))')
    if missing == "python":
        settings = settings.model_copy(update={"listener_python": tmp_path / "no" / "python"})
    if missing == "program":
        monkeypatch.setattr(hearing, "program", lambda: None)
    with pytest.raises(HearingFailed) as failure:
        hear(sound, settings=settings)
    assert failure.value.why == "not_set_up"


def test_a_recording_over_two_hours_is_refused_before_it_is_heard(
    program: Program,
    sound: Path,
    settings: Settings,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ran = tmp_path / "ran"
    program(f"open({str(ran)!r}, 'w').close()")
    monkeypatch.setattr(hearing, "convert", lambda s, t: _wav(t, 2 * 60 * 60 + 1, rate=100))
    with pytest.raises(HearingFailed) as failure:
        hear(sound, settings=settings)
    assert failure.value.why == "too_long"
    assert not ran.exists()


def test_a_line_from_past_the_end_of_its_piece_is_marked_as_not_heard(
    program: Program, converted: list[Path], sound: Path, settings: Settings
) -> None:
    lines = [
        {"start": 1.0, "end": 2.0, "text": "Said."},
        {"start": 4.0, "end": 4.0, "text": "Made up.", "past": True},
    ]
    answer = {"lines": lines, "noisy": False, "left_out": []}
    program(f"sys.stdin.read()\nprint(json.dumps({answer!r}))")
    assert [s.heard for s in hear(sound, settings=settings).sentences] == [True, False]


def test_a_phrase_said_over_and_over_is_marked_as_not_heard(
    program: Program, converted: list[Path], sound: Path, settings: Settings
) -> None:
    assert repeats("the bed " * 40)
    assert repeats("Take it after food. " * 3)
    assert repeats("So, let's go. So, let's go. So, let's go. So, let's go.")
    assert not repeats("one tablet in the morning, one tablet at night")
    assert not repeats("no, no, no, no")
    assert not repeats("very very very good")
    assert not repeats("")
    _answers(program, (1.0, 3.0, "the bed " * 40), (4.0, 5.0, "Come back on Monday."))
    assert [s.heard for s in hear(sound, settings=settings).sentences] == [False, True]


def test_a_phrase_repeated_one_line_at_a_time_is_marked_as_not_heard(
    program: Program, converted: list[Path], sound: Path, settings: Settings
) -> None:
    lines = [(float(n), n + 1.0, "So, let's go.") for n in range(4)]
    _answers(program, *lines, (5.0, 6.0, "Come back on Monday."), (7.0, 8.0, "Yes."))
    assert [s.heard for s in hear(sound, settings=settings).sentences] == [
        False,
        False,
        False,
        False,
        True,
        True,
    ]


NAMES: Sequence[str] = ["Telma", "Dolo", "Pan", "Glycomet", "Ecosprin", "Atorva", "Shelcal"]


@pytest.mark.parametrize(
    ("said", "names", "heard"),
    [
        ("Telma, Dolo, Pan, Glycomet, Ecosprin, Atorva.", NAMES, False),
        ("telma dolo and also pan then glycomet ecosprin atorva shelcal", NAMES, False),
        # Five of them, or six in another order, can be a real sentence.
        ("Telma, Dolo, Pan, Glycomet, Ecosprin.", NAMES, True),
        ("Atorva, Ecosprin, Glycomet, Pan, Dolo, Telma.", NAMES, True),
        # A name inside another word is not the name.
        ("Telmas Dolos Pans Glycomets Ecosprins Atorvas", NAMES, True),
        ("Telma, Dolo, Pan, Glycomet, Ecosprin, Atorva.", (), True),
    ],
)
def test_a_recited_list_is_marked_as_not_heard(
    program: Program,
    converted: list[Path],
    sound: Path,
    settings: Settings,
    said: str,
    names: Sequence[str],
    heard: bool,
) -> None:
    _answers(program, (1.0, 3.0, said))
    assert [s.heard for s in hear(sound, names, settings=settings).sentences] == [heard]


def test_a_converter_that_fails_cannot_open_the_file(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    sound: Path,
    settings: Settings,
    program: Program,
) -> None:
    program("pass")
    stand_in = tmp_path / "afconvert"
    stand_in.write_text(f"#!{sys.executable}\nraise SystemExit(1)\n")
    stand_in.chmod(0o755)
    monkeypatch.setattr(hearing, "AFCONVERT", str(stand_in))
    with pytest.raises(HearingFailed) as failure:
        hear(sound, settings=settings)
    assert failure.value.why == "cannot_open"
    monkeypatch.setattr(hearing, "AFCONVERT", str(tmp_path / "not-there"))
    with pytest.raises(HearingFailed) as failure:
        hear(sound, settings=settings)
    assert failure.value.why == "not_set_up"


def test_a_file_with_two_channels_is_averaged_into_one(tmp_path: Path) -> None:
    path = tmp_path / "two.wav"
    both = np.array([[0, 20_000], [-10_000, -10_000]] * 100_000, "<i2")
    with wave.open(str(path), "wb") as out:
        out.setnchannels(2)
        out.setsampwidth(2)
        out.setframerate(16_000)
        out.writeframes(both.tobytes())
    hearing.mix_to_mono(path)
    with wave.open(str(path), "rb") as made:
        assert (made.getnchannels(), made.getnframes()) == (1, len(both))
        assert np.frombuffer(made.readframes(2), "<i2").tolist() == [10_000, -10_000]
    assert list(tmp_path.iterdir()) == [path]


@pytest.mark.skipif(sys.platform != "darwin", reason="afconvert is part of macOS")
@pytest.mark.parametrize(("channels", "rate"), [(1, 16_000), (1, 44_100), (2, 44_100), (4, 48_000)])
def test_the_mac_converts_to_16_khz_and_keeps_every_channel(
    tmp_path: Path, channels: int, rate: int
) -> None:
    source, target = tmp_path / "source.wav", tmp_path / "out.wav"
    voice = (np.sin(np.arange(rate) / 10) * 20_000).astype("<i2")
    # With two channels only the second speaks: taking the first alone would lose it.
    sides = [np.zeros_like(voice)] * (channels - 1) + [voice]
    with wave.open(str(source), "wb") as out:
        out.setnchannels(channels)
        out.setsampwidth(2)
        out.setframerate(rate)
        out.writeframes(np.stack(sides, axis=1).tobytes())
    before = source.read_bytes()
    hearing.convert(source, target)
    hearing.mix_to_mono(target)
    with wave.open(str(target), "rb") as made:
        assert (made.getframerate(), made.getnchannels(), made.getsampwidth()) == (16_000, 1, 2)
        assert np.abs(np.frombuffer(made.readframes(16_000), "<i2")).max() > 5_000
    assert source.read_bytes() == before


def test_a_line_the_model_was_unsure_of_is_kept_and_marked_as_not_heard(
    program: Program, converted: list[Path], sound: Path, settings: Settings
) -> None:
    lines = [
        {"start": 1.0, "end": 2.0, "text": "Said."},
        {"start": 3.0, "end": 4.0, "text": "Perhaps.", "unsure": True},
    ]
    answer = {"lines": lines, "noisy": False, "left_out": []}
    program(f"sys.stdin.read()\nprint(json.dumps({answer!r}))")
    sentences = hear(sound, settings=settings).sentences
    assert [(s.text, s.heard) for s in sentences] == [("Said.", True), ("Perhaps.", False)]


@pytest.mark.parametrize(
    ("free", "takes_too_long", "why"),
    [(100_000_000, False, "not_made"), (10**11, True, "not_made"), (10**11, False, "cannot_open")],
)
def test_a_full_disk_or_a_slow_conversion_is_not_a_file_that_cannot_be_opened(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, free: int, takes_too_long: bool, why: str
) -> None:
    def afconvert(command, **kwargs):
        if takes_too_long:
            raise subprocess.TimeoutExpired(command, 300)
        return subprocess.CompletedProcess(command, 1)

    monkeypatch.setattr(subprocess, "run", afconvert)
    monkeypatch.setattr(shutil, "disk_usage", lambda path: SimpleNamespace(free=free))
    with pytest.raises(HearingFailed) as failure:
        hearing.convert(tmp_path / "a.m4a", tmp_path / "a.wav")
    assert failure.value.why == why
