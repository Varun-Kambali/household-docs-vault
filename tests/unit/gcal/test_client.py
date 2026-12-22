"""Sending the list to the script: where it may go, and what counts as sent."""

import json
import logging
from datetime import date

import httpx
import pytest

from household_vault.gcal.client import GcalClient, SendResult, new_http
from household_vault.gcal.config import GcalConfig
from household_vault.gcal.events import GcalEvent

URL = "https://script.google.com/macros/s/AKfycbTESTTESTTESTTESTTEST_-0123/exec"
SECRET = "ab" * 32
ECHO = "https://script.googleusercontent.com/macros/echo?user_content_key=KEYKEYKEY&lib=x"
EVENTS = [GcalEvent("arca" + "0" * 32, date(2027, 3, 7), "Renew passport", "Due: 14 Mar 2027")]
OK = {"ok": True, "added": 1, "changed": 0, "removed": 2, "kept": 0}


class Script:
    """Google's side: the POST answers with a redirect, and the reply is behind it."""

    def __init__(self, reply: object = OK, location: str = ECHO, status: int = 200) -> None:
        self.reply, self.location, self.status = reply, location, status
        self.seen: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.seen.append(request)
        if request.method == "POST":
            return httpx.Response(302, headers={"location": self.location})
        if isinstance(self.reply, str):
            return httpx.Response(self.status, html=self.reply)
        return httpx.Response(self.status, json=self.reply)


def send(handler: object, events: list[GcalEvent] | None = None) -> SendResult:
    def http() -> httpx.Client:
        return httpx.Client(transport=httpx.MockTransport(handler))  # type: ignore[arg-type]

    return GcalClient(GcalConfig(URL, SECRET), http).send(EVENTS if events is None else events)


def test_the_list_goes_to_the_script_and_the_reply_is_read_after_one_redirect():
    script = Script()
    assert send(script) == SendResult("ok", added=1, changed=0, removed=2, kept=0)
    post, get = script.seen
    assert (post.method, str(post.url)) == ("POST", URL)
    assert json.loads(post.content) == {
        "v": 1,
        "secret": SECRET,
        "events": [
            {
                "id": "arca" + "0" * 32,
                "day": "2027-03-07",
                "title": "Renew passport",
                "details": "Due: 14 Mar 2027",
            }
        ],
    }
    assert (get.method, str(get.url), get.content) == ("GET", ECHO, b"")
    assert SECRET not in str(get.headers)


@pytest.mark.parametrize(
    ("error", "outcome"),
    [
        ("not set up", "not_set_up"),
        ("calendar missing", "not_set_up"),
        ("wrong secret", "refused"),
        ("bad request", "refused"),
        ("busy", "failed"),
        ("google error", "failed"),
        ("something new", "failed"),
    ],
)
def test_each_refusal_has_an_outcome(error, outcome):
    result = send(Script({"ok": False, "error": error}))
    assert result.outcome == outcome
    assert result.problem == ("unknown" if error == "something new" else error)


@pytest.mark.parametrize(
    "location",
    [
        "https://accounts.google.com/ServiceLogin?continue=x",
        "http://script.googleusercontent.com/macros/echo",
        "https://script.googleusercontent.com.example.com/macros/echo",
        "https://user@script.googleusercontent.com/macros/echo",
        "https://script.googleusercontent.com:8443/macros/echo",
        "/macros/echo",
        "",
        "https://[bad",
        "https://script.googleusercontent.com/\x01",
    ],
)
def test_no_other_address_is_followed(location):
    script = Script(location=location)
    result = send(script)
    assert result.outcome == ("refused" if "accounts.google" in location else "failed")
    assert result.problem == ("sign in" if "accounts.google" in location else "unknown")
    assert len(script.seen) == 1


def test_a_second_redirect_is_a_failure():
    seen: list[str] = []

    def twice(request: httpx.Request) -> httpx.Response:
        seen.append(request.method)
        return httpx.Response(302, headers={"location": ECHO})

    assert send(twice).outcome == "failed"
    assert seen == ["POST", "GET"]


@pytest.mark.parametrize(
    "reply",
    [
        "<html>Sign in - Google Accounts</html>",
        [],
        {},
        {"ok": True},
        {**OK, "added": "1"},
        {**OK, "added": True},
        {**OK, "added": 0},
        {**OK, "ok": "true"},
        {**OK, "removed": -1},
    ],
    ids=str,
)
def test_a_page_or_a_reply_that_does_not_add_up_is_a_failure(reply):
    assert send(Script(reply)) == SendResult("failed", problem="unknown")


def test_an_error_page_answered_at_once_is_a_failure():
    assert send(lambda _r: httpx.Response(200, html="<html>")).outcome == "failed"
    assert send(lambda _r: httpx.Response(500)).outcome == "failed"
    assert send(Script(OK, status=500)).outcome == "failed"


def test_no_network_is_a_failure_that_says_so():
    def down(_request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("no route to script.google.com")

    assert send(down) == SendResult("failed", problem="no connection")


def test_a_reply_that_cannot_be_decoded_is_a_failure():
    def garbled(request: httpx.Request) -> httpx.Response:
        if request.method == "POST":
            return httpx.Response(302, headers={"location": ECHO})
        return httpx.Response(200, headers={"content-encoding": "gzip"}, content=b"not gzip")

    assert send(garbled) == SendResult("failed", problem="unknown")


def test_an_empty_list_can_be_sent():
    script = Script({"ok": True, "added": 0, "changed": 0, "removed": 3, "kept": 0})
    assert send(script, []) == SendResult("ok", removed=3)
    assert json.loads(script.seen[0].content)["events"] == []


def test_nothing_private_reaches_the_log(caplog):
    caplog.set_level(logging.DEBUG)
    send(Script())
    send(Script({"ok": False, "error": SECRET}))
    send(Script("<html>Renew passport</html>"))
    send(Script(location="https://accounts.google.com/x"))
    assert caplog.records, "the outcome itself is logged"
    for private in (SECRET, URL, "AKfycb", ECHO, "KEYKEYKEY", "Renew passport", "14 Mar"):
        assert private not in caplog.text


def test_other_addresses_are_still_logged(caplog):
    caplog.set_level(logging.INFO)
    with httpx.Client(transport=httpx.MockTransport(lambda _r: httpx.Response(200))) as http:
        http.get("http://127.0.0.1:11434/api/tags")
    assert "127.0.0.1:11434" in caplog.text


def test_the_macs_own_client_ignores_proxies_and_follows_nothing(monkeypatch):
    monkeypatch.setenv("HTTPS_PROXY", "http://127.0.0.1:1")
    http = new_http()
    assert http.trust_env is False and http.follow_redirects is False
    assert http.timeout.read is not None and http.timeout.read >= 300
