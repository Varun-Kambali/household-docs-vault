from datetime import timedelta

from household_vault.access.sessions import SESSION_DAYS, SessionStore

ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel) Chrome/130 Mobile Safari/537.36"
IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/605"
MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605"


def make(store, clock):
    return SessionStore(store, clock)


def test_session_lifetime(store, clock):
    s = make(store, clock)
    assert SESSION_DAYS == 30
    raw, made = s.create("a@x", ANDROID)
    assert made.expires_at == clock() + timedelta(days=30)
    clock.advance(29 * 86400)
    assert s.find(raw, "a@x") is not None
    clock.advance(2 * 86400)
    assert s.find(raw, "a@x") is None


def test_no_idle_timeout(store, clock):
    s = make(store, clock)
    raw, _ = s.create("a@x", ANDROID)
    clock.advance(20 * 86400)  # twenty days unused
    assert s.find(raw, "a@x") is not None


def test_session_bound_to_login(store, clock):
    s = make(store, clock)
    raw, _ = s.create("a@x", ANDROID)
    assert s.find(raw, "a@x") is not None
    assert s.find(raw, "b@x") is None
    assert s.find(raw, None) is None
    assert s.find("not-an-id", "a@x") is None


def test_ids_are_stored_hashed_and_new_on_every_sign_in(store, clock):
    s = make(store, clock)
    raw1, _ = s.create("a@x", ANDROID)
    raw2, _ = s.create("a@x", ANDROID)
    assert raw1 != raw2
    rows = store.conn.execute("select * from sessions").fetchall()
    assert len(rows) == 2
    for row in rows:
        assert raw1 not in tuple(row) and raw2 not in tuple(row)
    dump = " ".join(
        str(tuple(r))
        for t in ("sessions", "devices")
        for r in store.conn.execute(f"select * from {t}")
    )
    assert raw1 not in dump and raw2 not in dump


def test_device_name_and_platform_come_from_the_user_agent(store, clock):
    s = make(store, clock)
    for agent, name, platform in (
        (ANDROID, "Android phone", "android"),
        (IPHONE, "iPhone", "iphone"),
        (MAC, "Mac browser", "mac"),
        ("curl/8", "Browser", "other"),
        ("", "Browser", "other"),
    ):
        _, made = s.create("a@x", agent)
        device = next(d for d in s.devices() if d.id == made.device_id)
        assert (device.name, device.platform) == (name, platform)


def test_end_ends_one_session_and_its_device(store, clock):
    s = make(store, clock)
    raw, _ = s.create("a@x", ANDROID)
    other, _ = s.create("a@x", IPHONE)
    s.end(raw)
    assert s.find(raw, "a@x") is None and s.find(other, "a@x") is not None
    assert len(s.devices()) == 1
    s.end("unknown")  # nothing to end, nothing raised


def test_end_device_ends_all_its_sessions(store, clock):
    s = make(store, clock)
    raw, made = s.create("a@x", ANDROID)
    keep, _ = s.create("a@x", IPHONE)
    # a second session on the same device
    when = clock().isoformat()
    store.conn.execute(
        "insert into sessions (id_hash, device_id, login, created_at, expires_at)"
        " values ('second', ?, 'a@x', ?, ?)",
        (made.device_id, when, (clock() + timedelta(days=1)).isoformat()),
    )
    s.end_device(made.device_id)
    assert s.find(raw, "a@x") is None
    assert s.find(keep, "a@x") is not None
    assert (
        store.conn.execute(
            "select count(*) from sessions where device_id = ?", (made.device_id,)
        ).fetchone()[0]
        == 0
    )
    assert made.device_id not in [d.id for d in s.devices()]


def test_end_all_signs_everyone_out(store, clock):
    s = make(store, clock)
    a, _ = s.create("a@x", ANDROID)
    b, _ = s.create("b@x", IPHONE)
    s.end_all()
    assert s.find(a, "a@x") is None and s.find(b, "b@x") is None
    assert s.devices() == []


def test_last_used_is_written_at_most_hourly(store, clock):
    s = make(store, clock)
    raw, _ = s.create("a@x", ANDROID)
    first = s.devices()[0].last_used_at
    clock.advance(600)
    s.find(raw, "a@x")
    assert s.devices()[0].last_used_at == first
    clock.advance(3600)
    s.find(raw, "a@x")
    assert s.devices()[0].last_used_at == clock()


def test_devices_list_only_live_sessions_and_never_the_login(store, clock):
    s = make(store, clock)
    _, made = s.create("a@x", ANDROID)
    assert [d.id for d in s.devices()] == [made.device_id]
    assert not hasattr(s.devices()[0], "login")
    clock.advance(31 * 86400)
    assert s.devices() == []


def test_rename(store, clock):
    import pytest

    s = make(store, clock)
    _, made = s.create("a@x", ANDROID)
    assert s.rename(made.device_id, "Asha's phone").name == "Asha's phone"
    assert s.devices()[0].name == "Asha's phone"
    with pytest.raises(KeyError):
        s.rename("nope", "x")


def test_purge_on_create_removes_expired_devices_push_subscription(store, clock):
    from household_vault.push.send import list_subscriptions, save_subscription
    from tests.unit.test_push_send import _valid_keys

    s = make(store, clock)
    _, expired = s.create("a@x", ANDROID)
    save_subscription(
        store, expired.device_id, "https://fcm.googleapis.com/fcm/send/exp", _valid_keys(), clock()
    )
    assert len(list_subscriptions(store)) == 1

    clock.advance(SESSION_DAYS * 86400 + 1)
    _, fresh = s.create("b@x", IPHONE)
    assert list_subscriptions(store) == []
    assert fresh.device_id != expired.device_id
