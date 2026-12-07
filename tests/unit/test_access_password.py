import pytest
from argon2 import Type, extract_parameters

from household_vault.access import password
from household_vault.access.password import PARAMS, hash_password, verify_password
from tests.conftest import HOUSEHOLD_PASSWORD, WRONG_PASSWORD_GUESS


def test_hash_is_argon2id_with_at_least_the_owasp_floor():
    # The real parameters, never the fast ones the API tests swap in.
    assert PARAMS.type == Type.ID
    assert (PARAMS.memory_cost, PARAMS.time_cost, PARAMS.parallelism) >= (19456, 2, 1)
    assert PARAMS.memory_cost >= 19456 and PARAMS.time_cost >= 2 and PARAMS.parallelism >= 1
    stored = hash_password(HOUSEHOLD_PASSWORD)
    assert stored.startswith("$argon2id$")
    made = extract_parameters(stored)
    assert made.memory_cost == PARAMS.memory_cost
    assert made.time_cost == PARAMS.time_cost
    assert made.parallelism == PARAMS.parallelism


def test_verify_accepts_the_password_and_refuses_others(fast_hashing):
    stored = hash_password(HOUSEHOLD_PASSWORD)
    assert verify_password(stored, HOUSEHOLD_PASSWORD) is True
    assert verify_password(stored, WRONG_PASSWORD_GUESS) is False
    assert verify_password(stored, "") is False
    assert verify_password("not a hash", HOUSEHOLD_PASSWORD) is False
    assert hash_password("x") != hash_password("x")  # a new salt every time


def test_the_fixture_does_not_touch_the_real_parameters(fast_hashing):
    assert password.PARAMS.memory_cost >= 19456
    with pytest.raises(AssertionError):
        assert password._HASHER._parameters.memory_cost == password.PARAMS.memory_cost


def test_only_a_few_argon2_runs_happen_at_once(monkeypatch):
    """Each run holds 128 MiB, so the slots are few however many sign-ins arrive."""
    import threading
    import time

    running = 0
    peak = 0
    lock = threading.Lock()

    class Slow:
        def hash(self, pw):
            nonlocal running, peak
            with lock:
                running += 1
                peak = max(peak, running)
            time.sleep(0.05)
            with lock:
                running -= 1
            return "$argon2id$x"

        def verify(self, stored, pw):
            self.hash(pw)
            return True

    monkeypatch.setattr(password, "_HASHER", Slow())
    password._dummy_hash.cache_clear()
    threads = [
        threading.Thread(target=lambda i=i: (hash_password("x"), verify_password("h", "x")))
        for i in range(12)
    ]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    password._dummy_hash.cache_clear()
    assert 1 <= peak <= password.MAX_AT_ONCE
