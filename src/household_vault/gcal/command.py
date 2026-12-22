"""`vault calendar`: connect the Mac to the owner's script, send now, look, or disconnect."""

import getpass
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime

from household_vault.access import tailnet
from household_vault.config import Settings
from household_vault.db import Store, connect, migrate
from household_vault.gcal import sync
from household_vault.gcal.client import PROBLEMS, GcalClient, SendResult
from household_vault.gcal.config import GcalConfig, load, remove, save, valid_secret, valid_url

NOT_CONNECTED = "Google Calendar is not connected."


class CommandError(Exception):
    """What went wrong and what to do about it, in words for the owner."""


def run(action: str, settings: Settings) -> str:
    """Do the action and return the line to print."""
    with _open(settings) as store:
        if action == "connect":
            return _connect(settings, store)
        if action == "send":
            return _send(settings, store)
        if action == "disconnect":
            return _disconnect(settings, store)
        return _status(settings, store)


@contextmanager
def _open(settings: Settings) -> Iterator[Store]:
    # Connecting would make an empty database, and its empty list would clear the calendar.
    if not settings.db_path.exists():
        raise CommandError("There is no Arca database on this Mac yet. Start the app once first.")
    conn = connect(settings.db_path, settings.vault_root)
    try:
        migrate(conn)
        yield Store(conn, _now)
    finally:
        conn.close()


def _now() -> datetime:
    return datetime.now().astimezone()


def _connect(settings: Settings, store: Store) -> str:
    url = input("The script's web app address: ").strip()
    if not valid_url(url):
        raise CommandError(
            "That is not a deployed script's address. It starts with"
            " https://script.google.com/macros/s/ and ends with /exec. Nothing was changed."
        )
    secret = getpass.getpass("The secret from newSecret (it stays hidden): ").strip()
    if not valid_secret(secret):
        raise CommandError(
            "That is not a secret made by newSecret: it has 64 letters and digits."
            " Nothing was changed."
        )
    config, before = GcalConfig(url, secret), load(settings.gcal_path)
    sync.forget(store)
    result = _send_now(settings, store, config)
    if result.outcome != "ok":
        sync.forget(store)  # an earlier connection, if there is one, sends afresh
        left = (
            " Some reminders may already be in the Arca calendar; connecting again puts that right."
            if result.outcome == "failed" and result.problem != "reading"
            else ""
        )
        raise CommandError(f"{_sentence(result.problem)} Nothing was connected.{left}")
    save(settings.gcal_path, config)
    other = (
        " If the script before this one was in another Google account, its Arca calendar still"
        " has its reminders: delete it there."
        if before is not None and before.url != url
        else ""
    )
    return f"Connected. {_counts(result)}{other}"


def _send(settings: Settings, store: Store) -> str:
    config = load(settings.gcal_path)
    if config is None:
        raise CommandError(f"{NOT_CONNECTED} Run: vault calendar connect --app")
    result = _send_now(settings, store, config)
    if result.outcome != "ok":
        raise CommandError(_sentence(result.problem))
    return _counts(result)


def _status(settings: Settings, store: Store) -> str:
    found = sync.status(store, load(settings.gcal_path))
    if found.state == "off":
        return NOT_CONNECTED
    when = f"{found.last_ok.astimezone():%d %b %Y, %H:%M}" if found.last_ok else None
    if found.state == "failed":
        since = f" since {when}" if when else ""
        return f"Google Calendar could not be updated{since}. {_sentence(found.problem)}"
    if when is None:
        return "Google Calendar: connected, nothing sent yet."
    return f"Google Calendar: up to date, {when}."


def _disconnect(settings: Settings, store: Store) -> str:
    config = load(settings.gcal_path)
    # The file goes first, so the running app cannot fill the calendar again after it is emptied.
    if not remove(settings.gcal_path):
        return NOT_CONNECTED
    emptied = config is not None and GcalClient(config).send([]).outcome == "ok"
    sync.forget(store)
    if emptied:
        return "Disconnected. The Arca calendar is empty now."
    return (
        "Disconnected, but the reminders already in the calendar are still there."
        " To stop them, delete the Arca calendar in Google Calendar."
    )


def _send_now(settings: Settings, store: Store, config: GcalConfig) -> SendResult:
    host = tailnet.configured_host(settings)
    return sync.send_now(store, store.household(), GcalClient(config), _now(), link_host=host)


def _sentence(problem: str | None) -> str:
    return PROBLEMS.get(problem or "unknown", PROBLEMS["unknown"])


def _counts(result: SendResult) -> str:
    return (
        f"Reminders in Google Calendar: {result.added} added, {result.changed} changed,"
        f" {result.removed} removed, {result.kept} kept."
    )
