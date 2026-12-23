"""Comparing two runs of the word-list test on the same clips."""

from spikes.transcription.steer_table import compare


def row(i: int, *outcomes: str) -> dict:
    names = {f"name{n}": o for n, o in enumerate(outcomes)}
    return {"set": "clips", "id": str(i), "outcomes": names}


def test_exact_and_matchable_names_count_as_right_and_the_others_do_not() -> None:
    a = [row(1, "exact", "matchable"), row(2, "unsure"), row(3, "swapped"), row(4, "lost")]
    b = [row(1, "lost", "lost"), row(2, "lost"), row(3, "lost"), row(4, "lost")]
    assert compare(a, b)[0] == 2


def test_the_same_run_twice_has_no_gap() -> None:
    a = [row(i, "exact") for i in range(20)]
    assert compare(a, a) == (0, 0, 0)


def test_the_range_holds_the_gap() -> None:
    a = [row(i, "exact") for i in range(40)]
    b = [row(i, "exact" if i % 2 else "lost") for i in range(40)]
    gap, low, high = compare(a, b)
    assert low < gap == 20 < high
