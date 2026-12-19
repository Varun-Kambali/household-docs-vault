"""Unit tests for VAPID keys, subscription validation, PushSender, and schedule."""

import base64
import logging
import os
import stat
from datetime import UTC, datetime, timedelta

import pytest
import requests

from household_vault.access.links import CalendarLinks
from household_vault.access.sessions import SessionStore
from household_vault.doctypes import DocType
from household_vault.push import digest, keys
from household_vault.push.send import (
    INVALID_SUBSCRIPTION,
    PushSender,
    due,
    list_subscriptions,
    save_subscription,
    tick,
    validate_subscription,
)
from tests.conftest import item_id, row

ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel) Chrome/130 Mobile Safari/537.36"


def _b64u(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _valid_keys() -> dict[str, str]:
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    pk = ec.generate_private_key(ec.SECP256R1())
    pub = pk.public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
    )
    return {"p256dh": _b64u(pub), "auth": _b64u(b"0123456789abcdef")}


class FakeResponse:
    def __init__(self, status_code: int) -> None:
        self.status_code = status_code
        self.text = ""
        self.headers: dict[str, str] = {}


class FakeSession:
    def __init__(self, outcome: int | Exception = 201) -> None:
        self.outcome = outcome
        self.calls: list[dict[str, object]] = []

    def post(self, url: str, **kwargs: object) -> FakeResponse:
        self.calls.append({"url": url, **kwargs})
        if isinstance(self.outcome, Exception):
            raise self.outcome
        return FakeResponse(self.outcome)


def _insert_session(store, clock, device_id: str = "dev-1") -> None:
    now = clock().astimezone(UTC).isoformat()
    exp = (clock() + timedelta(days=30)).astimezone(UTC).isoformat()
    store.conn.execute(
        "insert into devices (id, name, platform, created_at, last_used_at)"
        " values (?, 'Phone', 'iphone', ?, ?)",
        (device_id, now, now),
    )
    store.conn.execute(
        "insert into sessions (id_hash, device_id, login, created_at, expires_at)"
        " values (?, ?, 'a@x', ?, ?)",
        (f"hash-{device_id}", device_id, now, exp),
    )


def test_vapid_key_file_is_private_and_reused(tmp_path):
    pem = tmp_path / "nested" / "vapid.pem"
    pub1 = keys.public_key_b64(pem)
    mode = stat.S_IMODE(pem.stat().st_mode)
    assert mode == 0o600
    content = pem.read_text(encoding="utf-8")
    assert "BEGIN PRIVATE KEY" in content  # PKCS8 PEM
    assert "=" not in pub1
    raw = base64.urlsafe_b64decode(pub1 + "=" * (-len(pub1) % 4))
    assert len(raw) == 65 and raw[0] == 0x04

    pub2 = keys.public_key_b64(pem)
    assert pub2 == pub1
    assert pem.read_text(encoding="utf-8") == content


def test_validate_subscription_allows_only_known_hosts_and_valid_keys():
    good = _valid_keys()
    for endpoint in (
        "https://web.push.apple.com/Q/abc",
        "https://api.sandbox.push.apple.com/3/device/abc",
        "https://fcm.googleapis.com/fcm/send/abc",
        "https://updates.push.services.mozilla.com/wpush/v2/abc",
        "https://wns2-bn3p.notify.windows.com/w/?token=abc",
    ):
        ep, cleaned = validate_subscription(endpoint, good["p256dh"], good["auth"])
        assert ep == endpoint
        assert cleaned == good

    bad_endpoints = [
        "http://fcm.googleapis.com/fcm/send/abc",
        "https://fcm.googleapis.com:8443/fcm/send/abc",
        "https://fcm.googleapis.com:/fcm/send/abc",
        "https://sub.fcm.googleapis.com/fcm/send/abc",
        "https://evilpush.apple.com/Q/abc",
        "https://push.apple.com/Q/abc",
        "https://notify.windows.com/w/?token=abc",
        "https://evil.example/push",
        "https://fcm.googleapis.com/" + "a" * 2048,
        "https://user:pass@fcm.googleapis.com/abc",
        "not a url",
    ]
    for bad in bad_endpoints:
        with pytest.raises(ValueError, match=INVALID_SUBSCRIPTION):
            validate_subscription(bad, good["p256dh"], good["auth"])

    # Bad p256dh (wrong prefix, wrong length, bad base64, off-curve) and bad auth (wrong length)
    bad_p256dh_prefix = _b64u(b"\x02" + b"a" * 64)
    bad_p256dh_len = _b64u(b"\x04" + b"a" * 30)
    bad_p256dh_off_curve = _b64u(b"\x04" + b"\x01" * 64)
    bad_auth_len = _b64u(b"short")
    for p256dh, auth in (
        (bad_p256dh_prefix, good["auth"]),
        (bad_p256dh_len, good["auth"]),
        (bad_p256dh_off_curve, good["auth"]),
        ("not+valid/b64!", good["auth"]),
        (good["p256dh"], bad_auth_len),
        (good["p256dh"], "not+valid!"),
    ):
        with pytest.raises(ValueError, match=INVALID_SUBSCRIPTION):
            validate_subscription("https://fcm.googleapis.com/fcm/send/abc", p256dh, auth)


def test_no_send_reaches_the_network_in_tests(store, tmp_path, clock, monkeypatch):
    def fail_real(*args, **kwargs):
        raise AssertionError("real requests.post was called")

    monkeypatch.setattr(requests, "post", fail_real)
    monkeypatch.setattr(requests.Session, "post", fail_real)

    _insert_session(store, clock, "dev-1")
    k = _valid_keys()
    ep = "https://fcm.googleapis.com/fcm/send/secret-token"
    save_subscription(store, "dev-1", ep, k, clock())
    (sub,) = list_subscriptions(store)

    fake = FakeSession(201)
    sender = PushSender(
        store, tmp_path / "vapid.pem", "mailto:push@arca.invalid", clock=clock, session=fake
    )
    payload = digest.build_payload(2, "mac.tail.ts.net")
    assert payload is not None
    assert sender.send(sub, payload) == "sent"
    assert len(fake.calls) == 1
    call = fake.calls[0]
    assert call["url"] == "https://fcm.googleapis.com/fcm/send/secret-token"
    assert call["timeout"] == 10
    headers = {str(k).lower(): v for k, v in call["headers"].items()}  # type: ignore[union-attr]
    assert headers["urgency"] == "normal"
    assert headers["topic"] == "arca-digest"
    assert headers["ttl"] == "43200"
    assert headers["content-encoding"] == "aes128gcm"
    assert str(headers["authorization"]).startswith("vapid t=")
    # Ciphertext was encrypted, not plaintext JSON
    assert b"Arca" not in call["data"]  # type: ignore[operator]


def test_gone_subscription_is_deleted(store, tmp_path, clock):
    for status in (404, 410):
        dev_id = f"dev-{status}"
        _insert_session(store, clock, dev_id)
        k = _valid_keys()
        save_subscription(store, dev_id, f"https://web.push.apple.com/Q/{status}", k, clock())
        sub = next(s for s in list_subscriptions(store) if s.device_id == dev_id)
        sender = PushSender(
            store,
            tmp_path / "vapid.pem",
            "mailto:push@arca.invalid",
            clock=clock,
            session=FakeSession(status),
        )
        assert sender.send(sub, b'{"web_push":8030}') == "gone"
        assert all(s.device_id != dev_id for s in list_subscriptions(store))


def test_send_outcomes_and_vapid_header_caching(store, tmp_path, clock, caplog):
    caplog.set_level(logging.DEBUG)
    _insert_session(store, clock, "dev-1")
    k = _valid_keys()
    secret_ep = "https://web.push.apple.com/Q/super-secret-capability-url"
    save_subscription(store, "dev-1", secret_ep, k, clock())
    (sub,) = list_subscriptions(store)

    # 200, 201, 202 are sent; headers reused within 1 hour, re-signed after 1 hour.
    fake = FakeSession(200)
    sender = PushSender(
        store, tmp_path / "vapid.pem", "mailto:push@arca.invalid", clock=clock, session=fake
    )
    assert sender.send(sub, b"hello") == "sent"
    auth1 = fake.calls[0]["headers"]["Authorization"]  # type: ignore[index]

    clock.advance(3599)
    fake.outcome = 202
    assert sender.send(sub, b"hello") == "sent"
    auth2 = fake.calls[1]["headers"]["Authorization"]  # type: ignore[index]
    assert auth2 == auth1

    clock.advance(2)  # now > 3600s since first sign
    assert sender.send(sub, b"hello") == "sent"
    auth3 = fake.calls[2]["headers"]["Authorization"]  # type: ignore[index]
    assert auth3 != auth1

    # 500 and RequestException are failed and keep subscription.
    fake.outcome = 500
    assert sender.send(sub, b"hello") == "failed"
    assert len(list_subscriptions(store)) == 1

    fake.outcome = requests.exceptions.Timeout(f"timed out reaching {secret_ep}")
    assert sender.send(sub, b"hello") == "failed"
    assert len(list_subscriptions(store)) == 1

    blob = "\n".join(r.getMessage() for r in caplog.records)
    assert secret_ep not in blob
    assert "web.push.apple.com" not in blob
    assert k["p256dh"] not in blob
    assert k["auth"] not in blob
    assert "500" in blob


def test_signing_a_device_out_ends_its_links_and_push(store, clock):
    sessions = SessionStore(store, clock)
    links = CalendarLinks(store, clock)
    _, s1 = sessions.create("a@x", ANDROID)
    _, s2 = sessions.create("b@x", ANDROID)
    _, lnk1 = links.make(s1.device_id, "a@x", "feed", "Phone 1")
    _, lnk2 = links.make(s2.device_id, "b@x", "feed", "Phone 2")
    k = _valid_keys()
    save_subscription(store, s1.device_id, "https://fcm.googleapis.com/fcm/send/1", k, clock())
    save_subscription(store, s2.device_id, "https://fcm.googleapis.com/fcm/send/2", k, clock())

    sessions.end_device(s1.device_id)
    assert [s.device_id for s in list_subscriptions(store)] == [s2.device_id]
    assert links.of_device(s1.device_id) == []
    assert len(links.of_device(s2.device_id)) == 1

    sessions.end_all()
    assert list_subscriptions(store) == []
    assert links.of_device(s2.device_id) == []
    assert lnk1.token_hash and lnk2.token_hash


def test_tick_sends_once_a_day_catches_up_after_0830_and_skips_zero(store, tmp_path, clock):
    _insert_session(store, clock, "dev-1")
    save_subscription(
        store, "dev-1", "https://fcm.googleapis.com/fcm/send/tok", _valid_keys(), clock()
    )
    fake = FakeSession(201)
    sender = PushSender(
        store, tmp_path / "vapid.pem", "mailto:push@arca.invalid", clock=clock, session=fake
    )

    # Day 1: nothing due at 08:29 (not due yet), then 08:30 with 0 items -> marks day, sends nothing
    day1_early = datetime(2026, 12, 18, 8, 29).astimezone()
    assert not due(store, day1_early, 8, 30)
    assert not tick(store, sender, day1_early, ts_host="mac.tail.ts.net")

    day1_due = datetime(2026, 12, 18, 8, 30).astimezone()
    assert due(store, day1_due, 8, 30)
    assert tick(store, sender, day1_due, ts_host="mac.tail.ts.net")
    assert fake.calls == []
    assert store.setting("push_last") == "2026-12-18"
    assert not due(store, datetime(2026, 12, 18, 12, 0).astimezone(), 8, 30)

    # Day 2: add a due document, Mac wakes at 11:00 -> catches up and sends once
    day2_wake = datetime(2026, 12, 19, 11, 0).astimezone()
    iid = item_id(store)
    store.add_document(
        row(
            "d1",
            item_id=iid,
            doc_type=DocType.health_policy,
            fields={"end_date": "2026-12-22"},
        ),
        [("p1", "owner")],
        [],
    )
    assert tick(store, sender, day2_wake, ts_host="mac.tail.ts.net")
    assert len(fake.calls) == 1
    later = datetime(2026, 12, 19, 14, 0).astimezone()
    assert not tick(store, sender, later, ts_host="mac.tail.ts.net")
    assert len(fake.calls) == 1


def test_send_catches_unexpected_exceptions_and_returns_failed(store, tmp_path, clock, caplog):
    caplog.set_level(logging.WARNING)
    _insert_session(store, clock, "dev-1")
    secret_ep = "https://web.push.apple.com/Q/never-log-this-endpoint"
    bad_keys = {"p256dh": _b64u(b"\x04" + b"\x01" * 64), "auth": _b64u(b"0123456789abcdef")}
    save_subscription(store, "dev-1", secret_ep, bad_keys, clock())
    (sub_bad,) = list_subscriptions(store)

    # ValueError from encryption (off-curve p256dh) returns "failed" and logs only type name.
    sender = PushSender(
        store,
        tmp_path / "vapid.pem",
        "mailto:push@arca.invalid",
        clock=clock,
        session=FakeSession(201),
    )
    assert sender.send(sub_bad, b"hello") == "failed"

    # RuntimeError from transport returns "failed" and logs only type name.
    _insert_session(store, clock, "dev-2")
    save_subscription(store, "dev-2", secret_ep + "-2", _valid_keys(), clock())
    sub_good = next(s for s in list_subscriptions(store) if s.device_id == "dev-2")
    err_sender = PushSender(
        store,
        tmp_path / "vapid.pem",
        "mailto:push@arca.invalid",
        clock=clock,
        session=FakeSession(RuntimeError(f"boom {secret_ep}")),
    )
    assert err_sender.send(sub_good, b"hello") == "failed"
    blob = "\n".join(r.getMessage() for r in caplog.records)
    assert "ValueError" in blob
    assert "RuntimeError" in blob
    assert secret_ep not in blob


def test_tick_never_resends_same_day_even_when_send_crashes(store, tmp_path, clock):
    _insert_session(store, clock, "dev-1")
    _insert_session(store, clock, "dev-2")
    save_subscription(
        store, "dev-1", "https://fcm.googleapis.com/fcm/send/1", _valid_keys(), clock()
    )
    save_subscription(
        store, "dev-2", "https://fcm.googleapis.com/fcm/send/2", _valid_keys(), clock()
    )
    iid = item_id(store)
    store.add_document(
        row(
            "d1",
            item_id=iid,
            doc_type=DocType.health_policy,
            fields={"end_date": "2026-12-22"},
        ),
        [("p1", "owner")],
        [],
    )

    sent_to: list[str] = []

    class CrashingSender(PushSender):
        def send(self, sub, data):  # type: ignore[override]
            if len(sent_to) == 1:
                raise ValueError("bad point on second subscription")
            sent_to.append(sub.device_id)
            return "sent"

    sender = CrashingSender(
        store,
        tmp_path / "vapid.pem",
        "mailto:push@arca.invalid",
        clock=clock,
        session=FakeSession(),
    )
    now = datetime(2026, 12, 19, 9, 0).astimezone()
    assert tick(store, sender, now, ts_host="mac.tail.ts.net") is True
    assert sent_to == ["dev-1"]
    assert store.setting("push_last") == "2026-12-19"

    # Second tick same day sends nothing.
    later_same_day = datetime(2026, 12, 19, 9, 5).astimezone()
    assert tick(store, sender, later_same_day, ts_host="mac.tail.ts.net") is False
    assert sent_to == ["dev-1"]


def test_tick_stores_push_last_before_first_send(store, tmp_path, clock):
    _insert_session(store, clock, "dev-1")
    save_subscription(
        store, "dev-1", "https://fcm.googleapis.com/fcm/send/1", _valid_keys(), clock()
    )
    iid = item_id(store)
    store.add_document(
        row(
            "d1",
            item_id=iid,
            doc_type=DocType.health_policy,
            fields={"end_date": "2026-12-22"},
        ),
        [("p1", "owner")],
        [],
    )
    seen_last: list[str | None] = []

    class OrderCheckingSender(PushSender):
        def send(self, sub, data):  # type: ignore[override]
            seen_last.append(store.setting("push_last"))
            return "sent"

    sender = OrderCheckingSender(
        store,
        tmp_path / "vapid.pem",
        "mailto:push@arca.invalid",
        clock=clock,
        session=FakeSession(),
    )
    now = datetime(2026, 12, 19, 9, 0).astimezone()
    assert tick(store, sender, now, ts_host="mac.tail.ts.net") is True
    assert seen_last == ["2026-12-19"]


def test_expired_sessions_get_no_digest_and_gone_deletes_only_that_endpoint(store, tmp_path, clock):
    _insert_session(store, clock, "dev-live")
    _insert_session(store, clock, "dev-exp")
    store.conn.execute(
        "update sessions set expires_at = ? where device_id = 'dev-exp'",
        ((clock() - timedelta(seconds=1)).astimezone(UTC).isoformat(),),
    )
    k = _valid_keys()
    ep_live = "https://fcm.googleapis.com/fcm/send/live"
    ep_exp = "https://fcm.googleapis.com/fcm/send/expired"
    save_subscription(store, "dev-live", ep_live, k, clock())
    # Insert expired subscription directly (since save_subscription requires a live session)
    store.conn.execute(
        "insert into push_subscriptions (device_id, endpoint, keys, created_at)"
        " values ('dev-exp', ?, ?, ?)",
        (ep_exp, '{"p256dh":"x","auth":"y"}', clock().astimezone(UTC).isoformat()),
    )
    iid = item_id(store)
    store.add_document(
        row(
            "d1",
            item_id=iid,
            doc_type=DocType.health_policy,
            fields={"end_date": "2026-12-22"},
        ),
        [("p1", "owner")],
        [],
    )
    fake = FakeSession(201)
    sender = PushSender(
        store, tmp_path / "vapid.pem", "mailto:push@arca.invalid", clock=clock, session=fake
    )
    assert tick(store, sender, datetime(2026, 12, 19, 9, 0).astimezone(), ts_host="mac.tail.ts.net")
    assert [c["url"] for c in fake.calls] == [ep_live]

    # Gone 410 deletes only matching (device_id, endpoint), leaving a newer endpoint intact.
    ep_new = "https://fcm.googleapis.com/fcm/send/newer"
    old_sub = next(s for s in list_subscriptions(store) if s.device_id == "dev-live")
    save_subscription(store, "dev-live", ep_new, k, clock())
    gone_sender = PushSender(
        store,
        tmp_path / "vapid.pem",
        "mailto:push@arca.invalid",
        clock=clock,
        session=FakeSession(410),
    )
    assert gone_sender.send(old_sub, b"hi") == "gone"
    assert [s.endpoint for s in list_subscriptions(store, live_only=True, now=clock())] == [ep_new]
    assert {s.endpoint for s in list_subscriptions(store)} == {ep_new, ep_exp}


def test_one_endpoint_one_row_in_save_subscription(store, clock):
    _insert_session(store, clock, "dev-1")
    _insert_session(store, clock, "dev-2")
    k = _valid_keys()
    shared_ep = "https://fcm.googleapis.com/fcm/send/shared"
    save_subscription(store, "dev-1", shared_ep, k, clock())
    save_subscription(store, "dev-2", shared_ep, k, clock())
    subs = list_subscriptions(store)
    assert [(s.device_id, s.endpoint) for s in subs] == [("dev-2", shared_ep)]


def test_vapid_key_tightens_loose_permissions_and_refuses_corrupt(tmp_path, caplog):
    caplog.set_level(logging.WARNING)
    pem = tmp_path / "vapid.pem"
    pub1 = keys.public_key_b64(pem)
    os.chmod(pem, 0o644)
    pub2 = keys.public_key_b64(pem)
    assert pub2 == pub1
    assert stat.S_IMODE(pem.stat().st_mode) == 0o600
    assert any("Tightened the push key's permissions." in r.getMessage() for r in caplog.records)

    # Corrupt key is not auto-recreated.
    corrupt = tmp_path / "corrupt.pem"
    corrupt.write_text("not a pem key", encoding="utf-8")
    from py_vapid import VapidException

    with pytest.raises(VapidException):
        keys.load_vapid(corrupt)
    assert corrupt.read_text(encoding="utf-8") == "not a pem key"


def test_validate_subscription_lowercases_host_and_session_refuses_redirects(
    store, tmp_path, clock
):
    k = _valid_keys()
    ep, _ = validate_subscription(
        "HTTPS://FCM.GOOGLEAPIS.COM/fcm/send/MixedCasePath", k["p256dh"], k["auth"]
    )
    assert ep == "https://fcm.googleapis.com/fcm/send/MixedCasePath"

    _insert_session(store, clock, "dev-1")
    save_subscription(store, "dev-1", ep, k, clock())
    (sub,) = list_subscriptions(store)

    # Production session settings: max_redirects=0 and trust_env=False; 307 fails and keeps sub.
    sender = PushSender(store, tmp_path / "vapid.pem", "mailto:push@arca.invalid", clock=clock)
    assert sender._session.max_redirects == 0
    assert sender._session.trust_env is False

    from requests.adapters import BaseAdapter

    class RedirectAdapter(BaseAdapter):
        def send(self, request, **kwargs):
            resp = requests.Response()
            resp.status_code = 307
            resp.headers["Location"] = "https://evil.example/steal"
            resp.url = request.url or ""
            resp.request = request
            return resp

        def close(self) -> None:
            pass

    sender._session.mount("https://", RedirectAdapter())
    assert sender.send(sub, b"hello") == "failed"
    assert len(list_subscriptions(store)) == 1


def test_tick_skips_and_leaves_push_last_unset_when_ts_host_unknown(store, tmp_path, clock, caplog):
    caplog.set_level(logging.INFO)
    _insert_session(store, clock, "dev-1")
    save_subscription(
        store, "dev-1", "https://fcm.googleapis.com/fcm/send/1", _valid_keys(), clock()
    )
    iid = item_id(store)
    store.add_document(
        row(
            "d1",
            item_id=iid,
            doc_type=DocType.health_policy,
            fields={"end_date": "2026-12-22"},
        ),
        [("p1", "owner")],
        [],
    )
    fake = FakeSession(201)
    sender = PushSender(
        store, tmp_path / "vapid.pem", "mailto:push@arca.invalid", clock=clock, session=fake
    )
    now = datetime(2026, 12, 19, 9, 0).astimezone()
    assert tick(store, sender, now, ts_host=None) is False
    assert fake.calls == []
    assert store.setting("push_last") is None
    assert any(
        "Push skipped: the tailnet name is not known." in r.getMessage() for r in caplog.records
    )

    assert tick(store, sender, now, ts_host="mac.tail.ts.net") is True
    assert len(fake.calls) == 1
    assert store.setting("push_last") == "2026-12-19"
