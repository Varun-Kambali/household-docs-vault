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
