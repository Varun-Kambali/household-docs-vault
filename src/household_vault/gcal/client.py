"""Sends the whole list of events to the script and reads its reply.

The list goes to one address on script.google.com. Apps Script answers every POST with a
redirect to script.googleusercontent.com, where the reply waits, so that one hop is followed by
hand and nothing else is.
"""

import logging
from collections.abc import Callable, Sequence
from dataclasses import asdict, dataclass
from typing import Any, Literal
from urllib.parse import urlsplit

import httpx

from household_vault.gcal.config import GcalConfig
from household_vault.gcal.events import GcalEvent

log = logging.getLogger(__name__)

_REPLY_HOST = "script.googleusercontent.com"
_SIGN_IN_HOST = "accounts.google.com"
_PRIVATE_HOSTS = ("script.google.com", _REPLY_HOST, _SIGN_IN_HOST)
# A first send writes every event one by one; Apps Script itself stops a run after six minutes.
_TIMEOUT = httpx.Timeout(360.0, connect=15.0)

Outcome = Literal["ok", "not_set_up", "refused", "failed"]
_OUTCOMES: dict[str, Outcome] = {
    "not set up": "not_set_up",
    "calendar missing": "not_set_up",
    "wrong secret": "refused",
    "bad request": "refused",
    "sign in": "refused",
    "busy": "failed",
    "google error": "failed",
    "no connection": "failed",
    "reading": "failed",  # the Mac's own: the list could not be built, so nothing was sent
}

# What each problem means for the owner. The command prints these; the app has its own words.
PROBLEMS: dict[str, str] = {
    "not set up": "The script has no calendar or no secret yet. Run setUp in it, then here:"
    " vault calendar send --app. If it has no secret, run newSecret and connect again.",
    "calendar missing": "The Arca calendar is gone from Google. Run setUp in the script again,"
    " then here: vault calendar send --app",
    "wrong secret": "The script did not accept the secret. Run newSecret and connect again.",
    "bad request": "The script did not accept the list. Paste in its newest code, deploy it as"
    " a new version, then here: vault calendar send --app",
    "sign in": 'Google asked for a sign-in. Deploy the script with access set to "Anyone".',
    "busy": "The script was busy. Try again in a few minutes.",
    "google error": "Google Calendar gave an error. Try again in a few minutes.",
    "no connection": "Google could not be reached. Check the internet connection.",
    "reading": "The reminders could not be read on this Mac, so nothing was sent. Google Calendar"
    " keeps what it had. The app's log names the error.",
    "unknown": "Google's answer was not the script's. Check the address, then try again.",
}


@dataclass(frozen=True)
class SendResult:
    outcome: Outcome
    problem: str | None = None  # one of the words above or "unknown", never the reply's own text
    added: int = 0
    changed: int = 0
    removed: int = 0
    kept: int = 0


def _hide_script_calls(record: logging.LogRecord) -> bool:
    """httpx logs each address it calls, and the script's address is private."""
    return not any(host in record.getMessage() for host in _PRIVATE_HOSTS)


logging.getLogger("httpx").addFilter(_hide_script_calls)


def new_http() -> httpx.Client:
    return httpx.Client(timeout=_TIMEOUT, trust_env=False, follow_redirects=False)


class GcalClient:
    def __init__(
        self, config: GcalConfig, make_http: Callable[[], httpx.Client] = new_http
    ) -> None:
        self._config = config
        self._make_http = make_http

    def send(self, events: Sequence[GcalEvent]) -> SendResult:
        """Make the calendar equal to `events`. "ok" only for a reply whose counts add up."""
        body = {
            "v": 1,
            "secret": self._config.secret,
            "events": [asdict(e) | {"day": e.day.isoformat()} for e in events],
        }
        try:
            with self._make_http() as http:
                result = self._exchange(http, body, len(events))
        except (httpx.NetworkError, httpx.TimeoutException):
            result = _problem("no connection")
        except (httpx.HTTPError, httpx.InvalidURL):  # a reply that cannot be read or followed
            result = _problem("unknown")
        if result.outcome == "ok":
            log.info(
                "Google Calendar updated: %d added, %d changed, %d removed, %d kept",
                result.added,
                result.changed,
                result.removed,
                result.kept,
            )
        else:
            log.warning("Google Calendar was not updated: %s", result.problem)
        return result

    def _exchange(self, http: httpx.Client, body: dict[str, Any], sent: int) -> SendResult:
        first = http.post(self._config.url, json=body, follow_redirects=False)
        if first.status_code not in (302, 303):
            return _problem("unknown")
        location = first.headers.get("location", "")
        host = _https_host(location)
        if host == _SIGN_IN_HOST:
            return _problem("sign in")
        if host != _REPLY_HOST:
            return _problem("unknown")
        reply = http.get(location, follow_redirects=False)
        if reply.status_code != 200:
            return _problem("unknown")
        try:
            return _read(reply.json(), sent)
        except ValueError:  # a page, not the script's answer
            return _problem("unknown")


def _https_host(address: str) -> str | None:
    """The host of a plain https address, or None when it has a user, a port or another scheme."""
    try:
        parts = urlsplit(address)
    except ValueError:
        return None
    return parts.netloc if parts.scheme == "https" else None


def _problem(word: str) -> SendResult:
    return SendResult(_OUTCOMES.get(word, "failed"), word if word in _OUTCOMES else "unknown")


def _read(data: object, sent: int) -> SendResult:
    if not isinstance(data, dict):
        return _problem("unknown")
    if data.get("ok") is not True:
        return _problem(str(data.get("error")))
    counts = [
        n
        for name in ("added", "changed", "removed", "kept")
        if type(n := data.get(name)) is int and n >= 0
    ]
    if len(counts) != 4:
        return _problem("unknown")
    added, changed, removed, kept = counts
    if added + changed + kept != sent:
        return _problem("unknown")
    return SendResult("ok", None, added, changed, removed, kept)
