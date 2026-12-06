"""Tests for the phone-test probe page. The server runs on a free port per test."""

import http.client
import http.server
import importlib.util
import json
import threading
from collections.abc import Iterator
from pathlib import Path

import pytest

HERE = Path(__file__).parent
_spec = importlib.util.spec_from_file_location("m4b_probe_server", HERE / "server.py")
assert _spec and _spec.loader
server = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(server)

TS_HOST = "vault.test.ts.net"


@pytest.fixture
def running() -> Iterator[http.server.HTTPServer]:
    httpd = server.make_server("127.0.0.1", 0, TS_HOST, "forged@example.com")
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    yield httpd
    httpd.shutdown()
    httpd.server_close()


def _request(httpd, method, path, headers=None, body=None):
    conn = http.client.HTTPConnection("127.0.0.1", httpd.server_address[1], timeout=5)
    conn.request(method, path, body=body, headers=headers or {})
    resp = conn.getresponse()
    data = resp.read()
    conn.close()
    return resp.status, data.decode("utf-8", "replace")


def _multipart(files):
    boundary = "xBOUNDARYx"
    parts = []
    for name, ctype, content in files:
        parts.append(
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="files"; filename="{name}"\r\n'
            f"Content-Type: {ctype}\r\n\r\n{content}\r\n"
        )
    body = ("".join(parts) + f"--{boundary}--\r\n").encode()
    return {"Content-Type": f"multipart/form-data; boundary={boundary}"}, body


def test_manifest_offers_a_share_target():
    manifest = json.loads((HERE / "static" / "manifest.webmanifest").read_text())
    assert manifest["name"] == "Arca test"
    assert manifest["display"] == "standalone"
    assert manifest["start_url"] == "/"
    target = manifest["share_target"]
    assert target["action"] == "/share"
    assert target["method"] == "POST"
    assert target["enctype"] == "multipart/form-data"
    accepted = target["params"]["files"][0]["accept"]
    assert "application/pdf" in accepted
    assert "image/*" in accepted
    sizes = {icon["sizes"] for icon in manifest["icons"]}
    assert {"192x192", "512x512"} <= sizes


def test_share_answers_counts_and_keeps_nothing(running):
    before = sorted(p for p in HERE.rglob("*") if p.is_file())
    headers, body = _multipart(
        [("a.pdf", "application/pdf", "%PDF-one"), ("b.jpg", "image/jpeg", "jpegbytes")]
    )
    status, text = _request(running, "POST", "/share", headers, body)
    assert status == 200
    assert "Received 2 files" in text
    assert "application/pdf" in text
    assert sorted(p for p in HERE.rglob("*") if p.is_file()) == before


def test_share_with_one_file_uses_singular(running):
    headers, body = _multipart([("a.pdf", "application/pdf", "x")])
    _, text = _request(running, "POST", "/share", headers, body)
    assert "Received 1 file" in text
    assert "Received 1 files" not in text


def test_headers_report_presence_never_values(running):
    status, text = _request(
        running,
        "GET",
        "/headers",
        {"Tailscale-User-Login": "a@example.com", "Host": TS_HOST},
    )
    assert status == 200
    assert "identity header: present" in text
    assert "host: tailnet name" in text
    assert "a@example.com" not in text
    assert "forged value: no" in text


def test_headers_flag_the_forged_value_without_echoing_it(running):
    _, text = _request(
        running,
        "GET",
        "/headers",
        {"Tailscale-User-Login": "forged@example.com", "Host": "127.0.0.1"},
    )
    assert "forged value: yes" in text
    assert "host: other" in text
    assert "forged@example.com" not in text


def test_headers_say_absent_when_missing(running):
    _, text = _request(running, "GET", "/headers")
    assert "identity header: absent" in text


def test_static_files_are_served(running):
    status, text = _request(running, "GET", "/")
    assert status == 200
    assert "Arca test" in text
    status, _ = _request(running, "GET", "/sw.js")
    assert status == 200
    status, _ = _request(running, "GET", "/nope")
    assert status == 404


def test_server_listens_on_loopback_only(running):
    assert running.server_address[0] == "127.0.0.1"
