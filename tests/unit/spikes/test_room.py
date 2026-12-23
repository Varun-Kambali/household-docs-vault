"""The stretches of speech the room test hands to a model."""

from itertools import pairwise

import numpy as np

from spikes.transcription.room import RATE, spoken


def _sound(*parts: tuple[float, float]) -> np.ndarray:
    """(seconds, loudness) parts, over a quiet hiss."""
    rng = np.random.default_rng(1)
    parts_made = [rng.normal(size=int(s * RATE)) * loud for s, loud in parts]
    return np.concatenate(parts_made).astype("float32")


def test_an_empty_room_has_no_speech() -> None:
    assert spoken(_sound((30, 0.02))) == []


def test_a_long_pause_is_left_out() -> None:
    pieces = spoken(_sound((5, 0.01), (8, 0.2), (45, 0.01), (6, 0.2), (5, 0.01)))
    assert len(pieces) == 2
    (a, b), (c, d) = pieces
    assert abs(a - 4.8) < 0.2 and abs(b - 13.2) < 0.2
    assert abs(c - 57.8) < 0.2 and abs(d - 64.2) < 0.2


def test_a_long_stretch_is_cut_and_nothing_is_lost() -> None:
    pieces = spoken(_sound((5, 0.01), (40, 0.2), (5, 0.01)))
    assert max(b - a for a, b in pieces) <= 15.5
    assert pieces[0][0] <= 5 and pieces[-1][1] >= 45
    assert all(later[0] <= earlier[1] for earlier, later in pairwise(pieces))
