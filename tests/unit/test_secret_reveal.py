import pytest

from household_vault.secrets.gate import SecretsGate
from household_vault.secrets.reveal import CardSecret, read_card_secret
from household_vault.secrets.store import SecretsLocked, SecretsStore
from tests.conftest import MASTER_PASSWORD, FakeClock

CARD = "4111111111111111"
CVV = "737"
EXPIRY = "09/29"


def test_reveal_reads_once_and_leaves_the_gate_closed(vault):
    store = SecretsStore.create(vault, MASTER_PASSWORD)
    uid = store.add_card("Deccan card ending 1111", CARD, EXPIRY, CVV, "Ravi Rao", [])
    gate = SecretsGate(vault, FakeClock())
    assert not gate.is_open()

    secret = read_card_secret(vault, uid, MASTER_PASSWORD)
    assert secret == CardSecret(number=CARD, expiry=EXPIRY, cvv=CVV)
    assert not gate.is_open()


def test_reveal_never_uses_the_filing_unlock_in_store_module(vault):
    store = SecretsStore.create(vault, MASTER_PASSWORD)
    uid = store.add_card("Deccan card ending 1111", CARD, EXPIRY, CVV, None, [])
    gate = SecretsGate(vault, FakeClock())
    gate.unlock(MASTER_PASSWORD)
    assert gate.is_open()

    with pytest.raises(SecretsLocked):
        read_card_secret(vault, uid, "wrong-master-password")
    assert gate.is_open()


def test_reveal_missing_entry_raises_key_error(vault):
    SecretsStore.create(vault, MASTER_PASSWORD)
    with pytest.raises(KeyError):
        read_card_secret(vault, "00000000-0000-0000-0000-000000000000", MASTER_PASSWORD)


def test_reveal_without_cvv_or_expiry(vault):
    store = SecretsStore.create(vault, MASTER_PASSWORD)
    uid = store.add_card("Deccan card ending 1111", CARD, None, None, None, [])
    secret = read_card_secret(vault, uid, MASTER_PASSWORD)
    assert secret == CardSecret(number=CARD, expiry="", cvv=None)


def test_card_secret_repr_hides_values():
    secret = CardSecret(number=CARD, expiry=EXPIRY, cvv=CVV)
    text = repr(secret)
    assert CARD not in text and EXPIRY not in text and CVV not in text
