"""The listener's own logic: which seconds are heard, and what is made of what the model writes.

The model is a function passed in, so none of this needs a Mac, mlx or the weights.
"""

import sys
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
    lines, noisy = listen.hear_lines(sound, _loud_part)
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
    sound = _sound(*parts)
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

    lines, _ = listen.hear_lines(sound, write, between=(52.0, 58.0))
    assert heard == [6.0]
    # A time past the end of what was heard is the model's own mistake and is cut back.
    assert lines == [{"start": 53.0, "end": 58.0, "text": "words"}]
    assert listen.hear_lines(sound, write, between=(70.0, 80.0))[0] == []


def test_empty_lines_are_dropped() -> None:
    sound = _sound((2, 0.01), (4, 0.2), (2, 0.01))
    assert listen.hear_lines(sound, lambda piece: [(0.0, 1.0, "  ")])[0] == []


def _fake_model(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, Any]]:
    calls: list[tuple[str, Any]] = []

    def transcribe(piece: Any, **options: Any) -> dict[str, Any]:
        calls.append(("transcribe", options))
        return {"segments": [{"start": 0.0, "end": 1.0, "text": " hello"}]}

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
    assert write(np.zeros(RATE, dtype="float32")) == [(0.0, 1.0, " hello")]
    write(np.zeros(RATE, dtype="float32"))
    assert [name for name, _ in calls] == ["seed", "transcribe", "seed", "transcribe"]
    assert calls[0] == calls[2] == ("seed", listen.SEED)
    assert calls[1][1] == {
        "path_or_hf_repo": "/models/whisper",
        "language": "en",
        "condition_on_previous_text": False,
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
    assert listen.hear_lines(sound, _never) == ([], True)
    assert listen.hear_lines(sound, _never, between=(1.0, 4.0)) == ([], True)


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
        assert listen.hear_lines(sound, _never, between=(1.0, 4.0)) == ([], False)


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


def test_a_cut_piece_with_nothing_in_it_is_not_heard() -> None:
    sound = _sound((1, 0.01), (10, 0.2), (9.9, 0.01), (10, 0.2), (1, 0.01))
    pieces, _ = stretches.stretches(sound)
    for a, b in pieces:
        assert np.abs(sound[round(a * RATE) : round(b * RATE)]).max() > 0.2
