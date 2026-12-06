import pytest
from argon2 import Type, extract_parameters

from household_vault.access import password
from household_vault.access.password import PARAMS, hash_password, verify_password


def test_hash_is_argon2id_with_at_least_the_owasp_floor():
    # The real parameters, never the fast ones the API tests swap in.
    assert PARAMS.type == Type.ID
    assert (PARAMS.memory_cost, PARAMS.time_cost, PARAMS.parallelism) >= (19456, 2, 1)
    assert PARAMS.memory_cost >= 19456 and PARAMS.time_cost >= 2 and PARAMS.parallelism >= 1
    stored = hash_password("a long household password")
    assert stored.startswith("$argon2id$")
    made = extract_parameters(stored)
    assert made.memory_cost == PARAMS.memory_cost
    assert made.time_cost == PARAMS.time_cost
    assert made.parallelism == PARAMS.parallelism


def test_verify_accepts_the_password_and_refuses_others(fast_hashing):
    stored = hash_password("a long household password")
    assert verify_password(stored, "a long household password") is True
    assert verify_password(stored, "another password") is False
    assert verify_password(stored, "") is False
    assert verify_password("not a hash", "a long household password") is False
    assert hash_password("x") != hash_password("x")  # a new salt every time


def test_the_fixture_does_not_touch_the_real_parameters(fast_hashing):
    assert password.PARAMS.memory_cost >= 19456
    with pytest.raises(AssertionError):
        assert password._HASHER._parameters.memory_cost == password.PARAMS.memory_cost
