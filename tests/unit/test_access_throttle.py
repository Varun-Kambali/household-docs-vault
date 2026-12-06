from household_vault.access.throttle import FailedSignIns


def test_three_free_tries_then_doubling_waits_capped_at_five_minutes(clock):
    t = FailedSignIns(clock)
    # wait() read right after each failure: three free tries, then 2 s, doubling to 300 s
    seen = []
    t = FailedSignIns(clock)
    for _ in range(12):
        t.failed("k")
        seen.append(t.wait("k"))
    assert seen == [0, 0, 2, 4, 8, 16, 32, 64, 128, 256, 300, 300]


def test_the_wait_runs_down_with_time(clock):
    t = FailedSignIns(clock)
    for _ in range(3):
        t.failed("k")
    assert t.wait("k") == 2
    clock.advance(1.5)
    assert 0 < t.wait("k") <= 0.5
    clock.advance(1)
    assert t.wait("k") == 0


def test_keys_are_independent_opaque_strings(clock):
    t = FailedSignIns(clock)
    for _ in range(3):
        t.failed("reveal:phone-1")
    assert t.wait("reveal:phone-1") > 0
    assert t.wait("reveal:phone-2") == 0
    assert t.wait("a@x") == 0


def test_success_clears_the_count(clock):
    t = FailedSignIns(clock)
    for _ in range(5):
        t.failed("k")
    assert t.wait("k") > 0
    t.succeeded("k")
    assert t.wait("k") == 0
    t.failed("k")
    assert t.wait("k") == 0


def test_reserve_counts_the_try_at_once_so_a_second_caller_waits(clock):
    t = FailedSignIns(clock)
    granted = [t.reserve("k") for _ in range(3)]
    assert granted == [0, 0, 0]
    assert t.reserve("k") == 2  # three tries are spent, even if none has finished
    assert t.reserve("k") == 2
    t.succeeded("k")
    assert t.reserve("k") == 0


def test_reserve_waits_double_and_cap_like_failed(clock):
    t = FailedSignIns(clock)
    for _ in range(3):
        t.reserve("k")
    seen = []
    for _ in range(10):
        clock.advance(400)
        seen.append(t.reserve("k"))  # 0: a try is granted after the wait has run out
    assert seen == [0] * 10
    assert t.wait("k") == 300


def test_a_huge_failure_count_still_waits_at_most_five_minutes(clock):
    t = FailedSignIns(clock)
    for _ in range(2000):
        t.failed("k")
    assert t.wait("k") == 300
    assert t.reserve("k") == 300


def test_reserve_is_atomic_across_threads(clock):
    from concurrent.futures import ThreadPoolExecutor

    t = FailedSignIns(clock)
    with ThreadPoolExecutor(max_workers=16) as pool:
        waits = list(pool.map(lambda _: t.reserve("k"), range(200)))
    assert waits.count(0) == 3
