"""One-shot card secret reveal: open `Secrets.kdbx` with the typed password, read one entry, and
let go of the store. Never reads or sets `SecretsGate`."""

from __future__ import annotations

from dataclasses import dataclass

from household_vault.secrets.store import SecretsStore
from household_vault.vaultroot import VaultRoot

WRONG_MASTER_PASSWORD = "That is not the master password."


@dataclass(frozen=True)
class CardSecret:
    number: str
    expiry: str
    cvv: str | None

    def __repr__(self) -> str:
        return "CardSecret()"


def read_card_secret(vault: VaultRoot, secret_ref: str, master_password: str) -> CardSecret:
    """Open `Secrets.kdbx` for this one read and return the card's number, expiry and CVV."""
    store = SecretsStore.open(vault, master_password)
    try:
        fields = store.entry_fields(secret_ref)
        number = fields.get("number") or ""
        if not number:
            raise KeyError(secret_ref)
        expiry = fields.get("expiry") or ""
        cvv = fields.get("cvv") or None
        return CardSecret(number=number, expiry=expiry, cvv=cvv)
    finally:
        del store
