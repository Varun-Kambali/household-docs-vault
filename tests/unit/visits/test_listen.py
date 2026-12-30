"""The listener's own logic: which seconds are heard, and what is made of what the model writes.

The model is a function passed in, so none of this needs a Mac, mlx or the weights.
"""

import math
import os
import runpy
import signal
import subprocess
import sys
import time
import tracemalloc
import types
from itertools import pairwise
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from listener import listen, stretches

RATE = stretches.RATE


def _sound(*parts: tuple[float, float], seed: int = 1) -> np.ndarray:
    """(seconds, loudness) parts of hiss. A loudness of 0.2 stands for somebody speaking."""
    rng = np.random.default_rng(seed)
    made = [rng.normal(size=int(s * RATE)) * loud for s, loud in parts]
    return np.concatenate(made).astype("float32")


def _loud_part(piece: np.ndarray) -> list[tuple[float, float, str]]:
    """A stand-in model: one line from the first loud moment of the piece to the last."""
    at = np.flatnonzero(np.abs(piece) > 0.1)
    return [(at[0] / RATE, at[-1] / RATE, "words")] if len(at) else []


def _covered(pieces: list[tuple[float, float]]) -> float:
    return sum(b - a for a, b in pieces)


def test_a_long_pause_gives_no_words_and_the_times_after_it_are_right() -> None:
    sound = _sound((5, 0.01), (4, 0.2), (45, 0.01), (4, 0.2), (3, 0.01))
    pieces, noisy = stretches.stretches(sound)
    assert not noisy
    assert _covered(pieces) < 10
    lines, noisy, _ = listen.hear_lines(sound, _loud_part)
    assert not noisy
    assert len(lines) == 2
    assert abs(lines[0]["start"] - 5) < 0.5
    assert abs(lines[1]["start"] - 54) < 0.5


def test_noise_as_loud_as_the_voices_leaves_nothing_out() -> None:
    speech = _sound((5, 0.0), (20, 0.2), (30, 0.0), (20, 0.2), (5, 0.0))
    sound = speech + _sound((80, 0.2), seed=2)
    pieces, noisy = stretches.stretches(sound)
    assert noisy
    assert pieces[0][0] == 0 and pieces[-1][1] == pytest.approx(80)
    assert all(later[0] == earlier[1] for earlier, later in pairwise(pieces))
    assert max(b - a for a, b in pieces) <= 15
    assert listen.hear_lines(sound, _loud_part)[1] is True


@pytest.mark.parametrize(
    "parts",
    [
        ((5, 0.01), (40, 0.2), (5, 0.01)),
        ((0.1, 0.01), (14.8, 0.2), (5, 0.01)),
        ((3, 0.01), (14.7, 0.2), (0.6, 0.01), (6, 0.2), (3, 0.01)),
    ],
)
def test_no_stretch_is_longer_than_15_seconds_and_no_speech_is_lost(parts: tuple) -> None:
    sound = _sound(*((seconds, 0.01) for seconds, _ in parts))
    at = 0.0
    for seconds, loud in parts:
        if loud > 0.1:  # something that varies as talk does: a steady sound is the room's own
            words = _talk(seconds, loud)
            sound[round(at * RATE) : round(at * RATE) + len(words)] = words
        at += seconds
    pieces, noisy = stretches.stretches(sound)
    assert not noisy
    assert max(b - a for a, b in pieces) <= 15 + 1e-9
    assert all(later[0] >= earlier[1] for earlier, later in pairwise(pieces))
    at = 0.0
    for seconds, loud in parts:
        if loud > 0.1:
            for moment in np.arange(at + 0.01, at + seconds, 0.05):
                assert any(a <= moment <= b for a, b in pieces), moment
        at += seconds


def test_a_stretch_that_must_be_cut_is_cut_at_a_quiet_moment() -> None:
    sound = _sound((2, 0.01), (12, 0.2), (0.2, 0.01), (12, 0.2), (2, 0.01))
    pieces, _ = stretches.stretches(sound)
    assert pieces[0][1] == pytest.approx(14.1, abs=0.15)
    assert pieces[1][0] == pieces[0][1]


def test_silence_and_a_sound_too_short_to_judge_give_no_stretches() -> None:
    assert stretches.stretches(np.zeros(30 * RATE, dtype="float32")) == ([], False)
    assert stretches.stretches(np.zeros(10, dtype="float32")) == ([], False)


def test_between_hears_those_seconds_and_times_them_from_the_start() -> None:
    sound = _sound((5, 0.01), (4, 0.2), (45, 0.01), (4, 0.2), (3, 0.01))
    heard: list[float] = []

    def write(piece: np.ndarray) -> list[tuple[float, float, str]]:
        heard.append(len(piece) / RATE)
        return [(1.0, 99.0, " words ")]

    lines, _, _ = listen.hear_lines(sound, write, between=[(52.0, 58.0)])
    assert heard == [6.0]
    # A time past the end of what was heard is the model's own mistake and is cut back.
    assert lines == [{"start": 53.0, "end": 58.0, "text": "words"}]
    assert listen.hear_lines(sound, write, between=[(70.0, 80.0)])[0] == []


def test_several_stretches_are_heard_in_one_go_and_timed_from_the_start() -> None:
    sound = _sound((5, 0.01), (4, 0.2), (45, 0.01), (4, 0.2), (3, 0.01))
    heard: list[float] = []

    def write(piece: np.ndarray) -> list[tuple[float, float, str]]:
        heard.append(len(piece) / RATE)
        return [(0.0, 1.0, "words")]

    lines, _, unheard = listen.hear_lines(sound, write, between=[(4.0, 10.0), (52.0, 90.0)])
    assert heard == [6.0, 9.0]  # the second one ends with the recording
    assert [line["start"] for line in lines] == [4.0, 52.0]
    assert unheard == []


def test_each_stretch_of_a_silent_recording_is_left_out() -> None:
    sound = np.zeros(30 * RATE, dtype="float32")
    out = listen.hear_lines(sound, lambda piece: [], between=[(1.0, 4.0), (10.0, 12.0)])
    assert out == ([], False, [(1.0, 4.0), (10.0, 12.0)])


def test_empty_lines_are_dropped() -> None:
    sound = _sound((2, 0.01), (4, 0.2), (2, 0.01))
    assert listen.hear_lines(sound, lambda piece: [(0.0, 1.0, "  ")])[0] == []


def _fake_model(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, Any]]:
    calls: list[tuple[str, Any]] = []

    def transcribe(piece: Any, **options: Any) -> dict[str, Any]:
        calls.append(("transcribe", options))
        return {"segments": [{"start": 0.0, "end": 1.0, "text": " hello", "avg_logprob": -0.2}]}

    random = types.SimpleNamespace(seed=lambda n: calls.append(("seed", n)))
    core = types.SimpleNamespace(random=random)
    monkeypatch.setitem(sys.modules, "mlx", types.SimpleNamespace(core=core))
    monkeypatch.setitem(sys.modules, "mlx.core", core)
    monkeypatch.setitem(sys.modules, "mlx_whisper", types.SimpleNamespace(transcribe=transcribe))
    monkeypatch.setattr(listen, "model_path", lambda: "/models/whisper")
    return calls


def test_the_model_hears_each_stretch_on_its_own_with_a_fixed_seed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls = _fake_model(monkeypatch)
    write = listen.whisper([])
    assert write(np.zeros(RATE, dtype="float32")) == [(0.0, 1.0, " hello", -0.2, 0.0)]
    write(np.zeros(RATE, dtype="float32"))
    assert [name for name, _ in calls] == ["seed", "transcribe", "seed", "transcribe"]
    assert calls[0] == calls[2] == ("seed", listen.SEED)
    assert calls[1][1] == {
        "path_or_hf_repo": "/models/whisper",
        "language": "en",
        "condition_on_previous_text": False,
        "word_timestamps": True,
        "initial_prompt": None,
    }


def test_names_are_given_to_the_model_only_when_the_caller_passes_them(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls = _fake_model(monkeypatch)
    listen.whisper(["Telma", "Dolo"])(np.zeros(RATE, dtype="float32"))
    assert calls[-1][1]["initial_prompt"] == "A visit to the doctor. Medicines: Telma, Dolo."


def _wav(path: Path, sound: np.ndarray) -> Path:
    import wave

    with wave.open(str(path), "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(RATE)
        out.writeframes((np.clip(sound, -1, 1) * 32767).astype("<i2").tobytes())
    return path


def test_the_request_is_answered_from_the_wav_file(tmp_path: Path) -> None:
    path = _wav(tmp_path / "sound.wav", _sound((2, 0.01), (4, 0.2), (2, 0.01)))
    given: list[list[str]] = []

    def load(names: list[str]) -> Any:
        given.append(names)
        return _loud_part

    out = listen.answer({"sound": str(path), "names": [], "between": None}, load)
    assert given == [[]]
    assert out["noisy"] is False
    assert [line["text"] for line in out["lines"]] == ["words"]
    assert abs(out["lines"][0]["start"] - 2) < 0.3


@pytest.mark.parametrize("missing", ["mlx_whisper", "model"])
def test_a_missing_package_or_model_is_answered_as_not_set_up(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, missing: str
) -> None:
    _fake_model(monkeypatch)
    if missing == "mlx_whisper":
        monkeypatch.setitem(sys.modules, "mlx_whisper", None)
    else:
        monkeypatch.setattr(listen, "model_path", lambda: None)
    path = _wav(tmp_path / "sound.wav", _sound((1, 0.1)))
    request = {"sound": str(path), "names": [], "between": None}
    assert listen.answer(request, listen.whisper) == {"error": "not_set_up"}


def test_the_program_keeps_what_a_library_prints_out_of_its_answer(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    import io

    def answer(request: dict[str, Any]) -> dict[str, Any]:
        print("chatter from a library")
        return {"lines": [], "noisy": False}

    monkeypatch.setattr(listen, "answer", answer)
    monkeypatch.setattr(sys, "stdin", io.StringIO('{"sound": "x"}'))
    listen.main([])
    assert capsys.readouterr().out == '{"lines": [], "noisy": false}'


# The program with a model that never ends, started the way the app starts it.
_STUCK = """
import sys, time
sys.path.insert(0, sys.argv[1])
import listen
listen.answer = lambda request: time.sleep(60)
listen.main([])
"""


def _listener_folder() -> str:
    return str(Path(listen.__file__).parent)


def test_a_listener_ends_itself_at_the_limit_it_was_given() -> None:
    began = time.monotonic()
    done = subprocess.run(
        [sys.executable, "-c", _STUCK, _listener_folder()],
        input=b'{"limit": 1}',
        capture_output=True,
        timeout=30,
        check=False,
    )
    assert done.returncode == -signal.SIGALRM
    assert time.monotonic() - began < 20


def test_a_listener_whose_app_is_killed_ends_long_before_its_limit(tmp_path: Path) -> None:
    pid_file = tmp_path / "pid"
    app = f"""
import os, subprocess, sys, time
child = subprocess.Popen(
    [sys.executable, "-c", {_STUCK!r}, {_listener_folder()!r}], stdin=subprocess.PIPE
)
child.stdin.write(b'{{"limit": 600, "app": %d}}' % os.getpid())
child.stdin.close()
open({str(pid_file)!r}, "w").write(str(child.pid))
time.sleep(3)
"""
    subprocess.run([sys.executable, "-c", app], timeout=30, check=True)  # it goes, listener or not
    pid = int(pid_file.read_text())
    deadline = time.monotonic() + 10
    while True:
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return
        if time.monotonic() > deadline:
            os.kill(pid, signal.SIGKILL)
            pytest.fail("the listener outlived the app")
        time.sleep(0.1)


def test_a_listener_whose_app_went_while_it_started_ends_at_once() -> None:
    gone = subprocess.Popen([sys.executable, "-c", ""])
    gone.wait()  # the app in the request is not this program's parent
    began = time.monotonic()
    done = subprocess.run(
        [sys.executable, "-c", _STUCK, _listener_folder()],
        input=f'{{"limit": 600, "app": {gone.pid}}}'.encode(),
        capture_output=True,
        timeout=30,
        check=False,
    )
    assert done.returncode == 1
    assert time.monotonic() - began < 20


def _talk(seconds: float, rms: float, seed: int = 3) -> np.ndarray:
    """Something like speech: a new loudness every fifth of a second, `rms` over the whole."""
    rng = np.random.default_rng(seed)
    levels = np.repeat(rng.lognormal(sigma=0.8, size=round(seconds * 5)), RATE // 5)
    sound = rng.normal(size=len(levels)) * levels
    return (sound * rms / np.sqrt((sound**2).mean())).astype("float32")


def _never(piece: np.ndarray) -> list[tuple[float, float, str]]:
    raise AssertionError("the model was given noise")


@pytest.mark.parametrize("seconds", [5, 600])
def test_a_room_with_nothing_but_noise_is_never_given_to_the_model(seconds: int) -> None:
    sound = _sound((seconds, 0.02))
    assert stretches.stretches(sound) == ([], True)
    assert listen.hear_lines(sound, _never) == ([], True, [(0.0, float(seconds))])
    assert listen.hear_lines(sound, _never, between=[(1.0, 4.0)]) == ([], True, [(1.0, 4.0)])


def test_speech_5_db_under_the_noise_is_still_heard() -> None:
    sound = _sound((60, 0.1))
    sound[20 * RATE : 40 * RATE] += _talk(20, 0.1 * 10 ** (-5 / 20))
    pieces, noisy = stretches.stretches(sound)
    assert noisy and _covered(pieces) == pytest.approx(60)


def test_a_few_words_in_a_long_recording_are_not_taken_for_noise() -> None:
    # Ten seconds in twenty minutes is under 1%, which a percentile of the moments does not see.
    sound = _sound((1200, 0.02))
    sound[600 * RATE : 610 * RATE] += _talk(10, 0.06)
    pieces, _ = stretches.stretches(sound)
    assert _is_covered(pieces, 600, 610)


@pytest.mark.parametrize("level", [0.0, 1 / 32768])
def test_true_silence_gives_nothing_and_is_not_called_loud(level: float) -> None:
    rng = np.random.default_rng(1)
    sound = (rng.integers(-1, 2, size=30 * RATE) * level).astype("float32")
    with np.errstate(all="raise"):
        assert stretches.stretches(sound) == ([], False)
        assert listen.hear_lines(sound, _never, between=[(1.0, 4.0)]) == ([], False, [(1.0, 4.0)])


def _is_covered(pieces: list[tuple[float, float]], start: float, end: float) -> bool:
    return all(any(a <= t <= b for a, b in pieces) for t in np.arange(start, end, 0.05))


def test_a_quiet_speaker_close_to_the_noise_is_kept() -> None:
    sound = _sound((5, 0.02), (8, 0.2), (1, 0.02), (8, 0.02), (1, 0.02), (8, 0.2), (5, 0.02))
    sound[14 * RATE : 22 * RATE] += _sound((8, 0.02), seed=5)  # as loud as the noise itself
    pieces, noisy = stretches.stretches(sound)
    assert not noisy
    assert _is_covered(pieces, 14, 22)


def test_only_a_silence_of_ten_seconds_or_more_is_left_out() -> None:
    # Somebody too quiet to measure may be answering in a short gap.
    kept, _ = stretches.stretches(_sound((4, 0.01), (6, 0.2), (9, 0.01), (6, 0.2), (4, 0.01)))
    assert _is_covered(kept, 4, 25)
    cut, _ = stretches.stretches(_sound((4, 0.01), (6, 0.2), (12, 0.01), (6, 0.2), (4, 0.01)))
    assert not _is_covered(cut, 12, 20)


def _room(seconds: float, colour: float, rms: float = 0.02, seed: int = 9) -> np.ndarray:
    """Steady noise whose power falls as 1/frequency**colour: white 0, pink 1, brown 2."""
    count = round(seconds * RATE)
    spectrum = np.fft.rfft(np.random.default_rng(seed).normal(size=count))
    spectrum[1:] *= np.fft.rfftfreq(count, 1 / RATE)[1:] ** (-colour / 2)
    spectrum[0] = 0
    sound = np.fft.irfft(spectrum, count)
    return (sound * rms / np.sqrt((sound**2).mean())).astype("float32")


def _hum(seconds: float, rms: float = 0.02) -> np.ndarray:
    """Mains hum, a little off 50 Hz as the mains is, with its harmonics."""
    time = np.arange(round(seconds * RATE)) / RATE
    sound = sum(np.sin(2 * np.pi * 49.93 * k * time + k) / k for k in range(1, 40))
    return (sound * rms / np.sqrt((sound**2).mean())).astype("float32")


def _tapped(sound: np.ndarray, ms: int, times: int) -> np.ndarray:
    out = sound.copy()
    length = RATE * ms // 1000
    rng = np.random.default_rng(3)
    for n in range(times):
        at = int((n + 0.5) / times * len(out))
        out[at : at + length] += (rng.normal(size=length) * 0.3).astype("float32")
    return out


ROOMS = {
    "white": lambda s: _room(s, 0),
    "pink": lambda s: _room(s, 1),
    "brown": lambda s: _room(s, 2),
    "fan": lambda s: _room(s, 5 / 3),
    "hum": _hum,
}


@pytest.mark.parametrize(("ms", "times"), [(0, 0), (20, 1), (50, 1), (50, 5)])
@pytest.mark.parametrize("room", list(ROOMS))
def test_an_empty_room_of_any_pitch_with_taps_never_reaches_the_model(
    room: str, ms: int, times: int
) -> None:
    sound = ROOMS[room](60)
    if times:
        sound = _tapped(sound, ms, times)
    assert listen.hear_lines(sound, _never) == ([], True, [(0.0, len(sound) / RATE)])


@pytest.mark.parametrize("seed", [9, 102])
def test_a_tap_beside_a_peak_of_the_noise_itself_is_still_a_tap(seed: int) -> None:
    sound = _tapped(_room(60, 2, seed=seed), 20, 1)
    assert listen.hear_lines(sound, _never) == ([], True, [(0.0, len(sound) / RATE)])


def _share(pieces: list[tuple[float, float]], truth: list[tuple[float, float]]) -> float:
    """How much of the speech is inside the stretches."""
    moments = [t for a, b in truth for t in np.arange(a, b, 0.05)]
    return float(np.mean([any(a <= t <= b for a, b in pieces) for t in moments]))


@pytest.mark.parametrize("fall", [8, 12, 22])
@pytest.mark.parametrize("share", [0.05, 0.1, 0.3, 0.5])
@pytest.mark.parametrize("direction", ["falls", "rises"])
def test_speech_is_kept_when_the_noise_changes_part_way(
    direction: str, share: float, fall: int
) -> None:
    total, loud, quiet = 240, 0.02, 0.02 * 10 ** (-fall / 20)
    changed = round(total * share)
    first, second = (loud, quiet) if direction == "falls" else (quiet, loud)
    lengths = (total - changed, changed)
    parts, truth, at = [], [], 0
    for number, (seconds, noise) in enumerate(zip(lengths, (first, second), strict=True)):
        part = _room(seconds, 0, noise, seed=number)
        talk = seconds - 2  # talk all through, 10 dB above the part's own noise
        start = 1
        part[start * RATE : (start + talk) * RATE] += _talk(talk, noise * 10**0.5, seed=number)
        parts.append(part)
        truth.append((at + start, at + start + talk))
        at += seconds
    pieces, noisy = stretches.stretches(np.concatenate(parts))
    if noisy and _covered(pieces) == pytest.approx(total):
        return
    for said in truth:
        assert _share(pieces, [said]) >= 0.98, said


@pytest.mark.parametrize("gap", [20, 45, 75, 120, 300])
def test_a_long_silence_is_left_out_whatever_its_length(gap: int) -> None:
    sound = _room(gap + 24, 0, 0.01)
    truth = [(4, 12), (12 + gap, 20 + gap)]
    for number, (a, b) in enumerate(truth):
        sound[a * RATE : b * RATE] += _talk(b - a, 0.2, seed=number)
    pieces, noisy = stretches.stretches(sound)
    assert not noisy
    assert _share(pieces, truth) >= 0.98
    assert _covered(pieces) < 16 + 2


def test_a_recorder_left_running_is_not_heard_to_the_end() -> None:
    sound = _room(60 + 1800, 0, 0.01)
    sound[: 60 * RATE] += _talk(60, 0.2)
    pieces, noisy = stretches.stretches(sound)
    assert not noisy
    assert pieces[-1][1] < 62
    assert _share(pieces, [(0.5, 59.5)]) >= 0.98


@pytest.mark.parametrize("seconds", [2, 4, 8])
def test_a_recording_shorter_than_a_pause_is_heard_whole(seconds: int) -> None:
    sound = _room(seconds, 0, 0.01)
    sound[seconds * RATE // 2 :] += _talk(seconds / 2, 0.2)
    pieces, _ = stretches.stretches(sound)
    assert _covered(pieces) == pytest.approx(seconds)


def test_a_line_timed_past_the_end_of_what_was_heard_is_marked() -> None:
    sound = _sound((5, 0.01), (4, 0.2), (45, 0.01))

    def write(piece: np.ndarray) -> list[tuple[float, float, str]]:
        length = len(piece) / RATE
        return [(0.5, 1.0, "said"), (length, length + 2, "made up")]

    lines, _, _ = listen.hear_lines(sound, write)
    assert [line.get("past", False) for line in lines] == [False, True]


def _quiet_room(seconds: float, rms: float = 0.002, seed: int = 5) -> np.ndarray:
    return _room(seconds, 0, rms, seed=seed)


def _put(sound: np.ndarray, at: float, words: np.ndarray) -> None:
    first = round(at * RATE)
    sound[first : first + len(words)] += words


@pytest.mark.parametrize("length", [0.12, 0.16, 0.24, 0.4])
def test_a_short_answer_before_a_long_silence_is_not_taken_for_a_bang(length: float) -> None:
    sound = _quiet_room(40)
    _put(sound, 2, _talk(4, 0.1))
    word = np.random.default_rng(8).normal(size=round(length * RATE))
    _put(sound, 7, (word * np.hanning(len(word)) * 0.15).astype("float32"))
    _put(sound, 25, _talk(8, 0.1, seed=2))
    pieces, noisy = stretches.stretches(sound)
    assert not noisy
    assert any(a <= 7 and 7 + length <= b for a, b in pieces), pieces


@pytest.mark.parametrize(("seconds", "over"), [(20, -5), (20, 10), (60, -5), (60, 10), (150, 10)])
def test_noise_that_comes_up_for_a_while_is_flagged_and_its_speech_heard(
    seconds: int, over: int
) -> None:
    sound = _quiet_room(360)
    for n in range(12):
        _put(sound, 2 + 30 * n, _talk(22, 0.1, seed=n))
    start = 360 - seconds - 40
    sound[start * RATE : (start + seconds) * RATE] += _room(seconds, 0, 0.1 * 10 ** (over / 20))
    pieces, noisy = stretches.stretches(sound)
    assert noisy
    said = [(2 + 30 * n + t, 2 + 30 * n + t + 0.05) for n in range(12) for t in range(22)]
    there = [(a, b) for a, b in said if start <= a < start + seconds]
    assert _share(pieces, there) >= 0.98


def test_a_minute_of_talk_and_then_next_to_digital_silence_leaves_the_silence_out() -> None:
    rng = np.random.default_rng(1)
    sound = (rng.normal(size=360 * RATE) * 0.2 / 32768).astype("float32")
    _put(sound, 0, _talk(60, 0.1) + _quiet_room(60))
    sound = (np.round(sound * 32768) / 32768).astype("float32")  # as a 16-bit file holds it
    pieces, noisy = stretches.stretches(sound)
    assert not noisy
    assert pieces[-1][1] < 62


def test_what_was_not_heard_is_listed_and_with_the_pieces_covers_the_recording() -> None:
    sound = _quiet_room(100)
    _put(sound, 20, _talk(8, 0.1))
    _put(sound, 60, _talk(8, 0.1, seed=2))
    pieces, _ = stretches.stretches(sound)
    _, _, left = listen.hear_lines(sound, lambda piece: [])
    assert len(left) == 3
    parts = sorted(pieces + left)
    assert parts[0][0] == 0 and parts[-1][1] == pytest.approx(100, abs=0.01)
    for (_, end), (start, _) in pairwise(parts):
        assert start == pytest.approx(end, abs=0.01)
    assert listen.hear_lines(sound, lambda piece: [], between=[(30.0, 50.0)])[2] == []


@pytest.mark.parametrize("edge", [0.4, 1.5])
def test_only_a_part_of_a_second_or_more_is_listed(edge: float) -> None:
    expected = [] if edge < 1 else [(0.0, edge)]
    assert stretches.left_out([(edge, 10.0)], 0.0, 10.0) == expected


def test_a_line_that_starts_at_the_end_to_two_decimals_is_marked() -> None:
    sound = _sound((5, 0.01), (4, 0.2), (45, 0.01))

    def write(piece: np.ndarray) -> list[tuple[float, float, str]]:
        length = len(piece) / RATE
        return [(length - 0.004, length + 2, "made up")]

    lines, _, _ = listen.hear_lines(sound, write)
    assert [line.get("past", False) for line in lines] == [True]


def test_choosing_the_pieces_of_a_long_recording_needs_little_memory() -> None:
    sound = np.tile(_sound((6, 0.2), (6, 0.005)), 50)  # ten minutes, 38 MB as it stands
    tracemalloc.start()
    stretches.stretches(sound)
    peak = tracemalloc.get_traced_memory()[1]
    tracemalloc.stop()
    assert peak < 80e6


def test_the_program_run_as_a_script_has_all_it_uses(monkeypatch: pytest.MonkeyPatch) -> None:
    # Run by its path, it imports its neighbour by another route than the tests above.
    folder = Path(listen.__file__).parent
    monkeypatch.syspath_prepend(str(folder))
    monkeypatch.delitem(sys.modules, "stretches", raising=False)
    program = runpy.run_path(str(folder / "listen.py"), run_name="not_main")
    assert program["hear_lines"](np.zeros(2 * RATE, "float32"), _never) == ([], False, [(0.0, 2.0)])


@pytest.mark.parametrize("every", [3, 6])
def test_taps_after_talk_do_not_carry_a_stretch_through_a_silence(every: int) -> None:
    sound = _quiet_room(110)
    _put(sound, 0, _talk(30, 0.1))
    _put(sound, 90, _talk(20, 0.1, seed=2))
    tap = (np.random.default_rng(3).normal(size=RATE // 50) * 0.2).astype("float32")
    for at in range(33, 87, every):
        _put(sound, at, tap)
    pieces, _ = stretches.stretches(sound)
    between = sum(max(0, min(b, 89) - max(a, 31)) for a, b in pieces)
    assert between <= 2 * 10, pieces


@pytest.mark.parametrize("closer", [12, 18])
@pytest.mark.parametrize("seconds", [12, 40])
def test_one_voice_much_closer_than_the_rest_does_not_make_a_quiet_room_loud(
    closer: int, seconds: int
) -> None:
    soft = 0.1 * 10 ** (-closer / 20)
    sound = _quiet_room(200, soft * 10 ** (-25 / 20))
    for n in range(6):
        _put(sound, 2 + 33 * n, _talk(30, soft, seed=n))
    words = _talk(seconds, 0.1, seed=9)
    sound[80 * RATE : (80 + seconds) * RATE] = words
    _, noisy = stretches.stretches(sound)
    assert not noisy


def test_a_line_the_model_was_unsure_of_is_marked_and_kept() -> None:
    sound = _sound((5, 0.01), (4, 0.2), (45, 0.01))

    def write(piece: np.ndarray) -> list[tuple[float, float, str, float, float]]:
        return [
            (0.5, 1.0, "said", listen.UNSURE + 0.01, listen.UNSURE_WORDS + 0.01),
            (1.0, 1.5, "made up", -2.0, -0.1),
            (1.5, 2.0, "guessed words", -0.1, -2.0),
        ]

    lines, _, _ = listen.hear_lines(sound, write)
    assert [(line["text"], line.get("unsure", False)) for line in lines] == [
        ("said", False),
        ("made up", True),
        ("guessed words", True),
    ]


@pytest.mark.parametrize(
    ("words", "expected"),
    [([0.5, 0.5], math.log(0.5)), ([1.0, 0.0], math.log(1e-4) / 2), ([], 0.0)],
)
def test_how_sure_of_its_words_is_the_mean_of_their_log_probabilities(
    words: list[float], expected: float
) -> None:
    segment = {"words": [{"probability": p} for p in words]}
    assert listen.word_score(segment) == pytest.approx(expected)


def test_a_part_where_voices_and_noise_are_both_louder_is_not_a_loud_room() -> None:
    soft, loud = 0.01, 0.1
    sound = _quiet_room(120, soft * 10 ** (-10 / 20))
    sound[90 * RATE :] = _quiet_room(30, loud * 10 ** (-10 / 20))
    for at in range(2, 80, 20):
        _put(sound, at, _talk(15, soft, seed=at))
    _put(sound, 90, _talk(30, loud, seed=5))
    _, noisy = stretches.stretches(sound)
    assert not noisy
