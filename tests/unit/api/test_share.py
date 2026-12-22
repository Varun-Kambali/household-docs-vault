"""A paper shared from another app when no service worker is running: the post reaches the Mac,
which keeps nothing and opens Add with words saying to share it again."""

import pytest
from fastapi.testclient import TestClient

from household_vault.api.app import create_app
from household_vault.app_state import build_app_state
from household_vault.reading.engines import Engines
from tests.fakes import TruthModels, TruthPages

AGAIN = "/add?share=again"


@pytest.fixture
def client(settings, clock):
    state = build_app_state(settings, engines=Engines(TruthPages(), TruthModels()), clock=clock)
    yield TestClient(
        create_app(state, start_worker=False),
        base_url="http://localhost",
        follow_redirects=False,
    )
    state.gate.lock()
    state.store.conn.close()


def share(client, **kwargs):
    return client.post("/share", files={"papers": ("page.jpg", b"img", "image/jpeg")}, **kwargs)


def test_a_share_opens_add_and_keeps_nothing(client, settings):
    r = share(client)
    assert (r.status_code, r.headers["location"]) == (303, AGAIN)
    assert r.headers["cache-control"] == "no-store"
    assert client.get("/v1/papers/recent").json() == []


@pytest.mark.parametrize("origin", ["null", "https://another.example", "http://localhost"])
def test_android_may_name_no_origin_or_another_one(client, origin):
    # A page on another site gains nothing by it: the file is thrown away.
    assert share(client, headers={"Origin": origin}).headers["location"] == AGAIN


def test_a_phone_that_is_not_signed_in_gets_the_page_not_an_error(client):
    r = share(client, headers={"Tailscale-User-Login": "tester@example.com"})
    assert (r.status_code, r.headers["location"]) == (303, AGAIN)


def test_a_share_larger_than_any_paper_still_gets_the_page(client):
    huge = b"x" * (110 * 1024 * 1024)
    r = client.post("/share", content=huge, headers={"Content-Type": "multipart/form-data"})
    assert (r.status_code, r.headers["location"]) == (303, AGAIN)


def test_only_a_post_to_that_address_is_a_share(client):
    assert client.get("/share").status_code == 404  # no web build in this test
    assert client.post("/share/more").status_code in (404, 405)
    assert client.put("/share").status_code in (404, 405)
