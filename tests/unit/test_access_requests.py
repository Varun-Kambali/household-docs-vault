from household_vault.access.requests import classify, tailnet_login

TS = "vault.x.ts.net"
LOGIN = {"Tailscale-User-Login": "a@x", "Tailscale-User-Name": "A"}


def test_loopback_without_tailscale_headers_is_the_mac():
    assert classify("127.0.0.1", {}, TS) == "mac"
    assert classify("localhost:8710", {}, TS) == "mac"
    assert classify("[::1]:8710", {}, TS) == "mac"
    assert classify("127.0.0.1", {}, None) == "mac"


def test_tailscale_headers_make_a_request_remote():
    assert classify("127.0.0.1", LOGIN, TS) == "tailnet"
    assert classify("127.0.0.1", {k.lower(): v for k, v in LOGIN.items()}, TS) == "tailnet"
    assert classify(TS, LOGIN, TS) == "tailnet"
    assert classify("VAULT.x.ts.net:443", LOGIN, TS) == "tailnet"


def test_any_tailscale_header_makes_a_loopback_request_not_the_mac():
    assert classify("127.0.0.1", {"Tailscale-User-Name": "A"}, TS) != "mac"
    assert classify("127.0.0.1", {"tailscale-app-capabilities": "{}"}, TS) != "mac"
    assert classify("127.0.0.1", {"Tailscale-User-Login": "  "}, TS) != "mac"
    assert classify("127.0.0.1", {"Tailscale-User-Login": ""}, TS) != "mac"
    assert classify("127.0.0.1", {"Tailscale-User-Name": "A"}, None) is None
    assert classify("127.0.0.1", {"X-Tailscale": "1", "Accept": "*/*"}, TS) == "mac"


def test_tailnet_host_without_identity_is_refused():
    assert classify(TS, {}, TS) is None
    assert classify(TS, {"Tailscale-User-Login": "  "}, TS) is None


def test_unknown_tailnet_host_refuses_tailnet_requests():
    assert classify("127.0.0.1", LOGIN, None) is None
    assert classify(TS, LOGIN, None) is None


def test_other_hosts_are_refused():
    assert classify("evil.example", {}, TS) is None
    assert classify("evil.example", LOGIN, TS) is None
    assert classify("", {}, TS) is None


def test_the_login_is_read_from_the_header():
    assert tailnet_login(LOGIN) == "a@x"
    assert tailnet_login({}) is None


def test_the_tailnet_name_comes_from_tailscale_status():
    import json

    from household_vault.access.tailnet import tailnet_host
    from household_vault.agent import Result

    seen = []

    def run(argv):
        seen.append(argv)
        return Result(0, json.dumps({"Self": {"DNSName": "Vault.test.ts.net."}}))

    assert tailnet_host(run) == "vault.test.ts.net"
    assert seen == [["tailscale", "status", "--json"]]
    assert tailnet_host(run, "/opt/ts") == "vault.test.ts.net"
    assert seen[-1][0] == "/opt/ts"


def test_an_unknown_tailnet_name_is_none():
    from household_vault.access.tailnet import tailnet_host
    from household_vault.agent import Result

    for result in (
        Result(1, ""),
        Result(0, "not json"),
        Result(0, "{}"),
        Result(0, '{"Self": {"DNSName": ""}}'),
        Result(0, '{"Self": {"DNSName": 5}}'),
    ):
        assert tailnet_host(lambda argv, r=result: r) is None

    def missing(argv):
        raise FileNotFoundError

    assert tailnet_host(missing) is None
