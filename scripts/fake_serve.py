"""A stand-in for `tailscale serve` for the phone scenario tests. Dev only; src never imports it.

It listens with TLS on 127.0.0.1 (a throwaway self-signed certificate made at start with the
system openssl, in a temporary folder removed once it is loaded) and forwards every request to
the dev app, doing what the real serve does (measured in Task 63,
spikes/m4b_phone_test/RESULTS.md, and in the live check of 2026-12-08): the Host header stays
the tailnet name, every Tailscale-*, X-Forwarded-* and Forwarded header the client sent is
dropped, Tailscale-User-Login and Tailscale-User-Name are set, and X-Forwarded-For (the client
address), X-Forwarded-Host (the tailnet name) and X-Forwarded-Proto: https are added.
It adds nothing else.

    uv run python scripts/fake_serve.py --port 8443 --ts-host vault.test.ts.net \
        --login tester@example.com

Chromium reaches it with --host-resolver-rules="MAP vault.test.ts.net 127.0.0.1:8443" and
ignoreHTTPSErrors (web/playwright.config.ts).
"""

from __future__ import annotations

import argparse
import subprocess
import tempfile
from collections.abc import MutableMapping
from pathlib import Path
from typing import Any

import httpx
import uvicorn

Scope = MutableMapping[str, Any]

# Headers that belong to one connection, not to the message being forwarded.
_HOP_BY_HOP = frozenset(
    {
        "connection",
        "keep-alive",
        "proxy-connection",
        "te",
        "trailer",
        "transfer-encoding",
        "upgrade",
    }
)
DISPLAY_NAME = "Tester"


def make_app(upstream: httpx.AsyncClient, login: str) -> Any:
    """An ASGI app that forwards HTTP requests to `upstream` as the real serve would."""

    async def app(scope: Scope, receive: Any, send: Any) -> None:
        if scope["type"] == "lifespan":
            while True:
                message = await receive()
                if message["type"] == "lifespan.startup":
                    await send({"type": "lifespan.startup.complete"})
                else:
                    await send({"type": "lifespan.shutdown.complete"})
                    return
        if scope["type"] != "http":
            return

        body = b""
        more = True
        while more:
            message = await receive()
            body += message.get("body", b"")
            more = message.get("more_body", False)

        headers: list[tuple[str, str]] = [
            (name.decode("latin-1"), value.decode("latin-1"))
            for name, value in scope["headers"]
            if name.decode("latin-1").lower() not in _HOP_BY_HOP
            and not name.decode("latin-1").lower().startswith(("tailscale-", "x-forwarded-"))
            and name.decode("latin-1").lower() != "forwarded"
        ]
        client = scope.get("client")
        host = next((v for k, v in scope["headers"] if k.lower() == b"host"), b"").decode("latin-1")
        headers.append(("X-Forwarded-For", client[0] if client else "127.0.0.1"))
        headers.append(("X-Forwarded-Host", host))
        headers.append(("X-Forwarded-Proto", "https"))
        headers.append(("Tailscale-User-Login", login))
        headers.append(("Tailscale-User-Name", DISPLAY_NAME))

        target = scope["raw_path"].decode("latin-1") if scope.get("raw_path") else scope["path"]
        if scope.get("query_string"):
            target += "?" + scope["query_string"].decode("latin-1")
        request = upstream.build_request(scope["method"], target, headers=headers, content=body)
        response = await upstream.send(request, stream=True)
        try:
            await send(
                {
                    "type": "http.response.start",
                    "status": response.status_code,
                    "headers": [
                        (name.encode("latin-1"), value.encode("latin-1"))
                        for name, value in response.headers.multi_items()
                        if name.lower() not in _HOP_BY_HOP
                    ],
                }
            )
            async for chunk in response.aiter_raw():
                await send({"type": "http.response.body", "body": chunk, "more_body": True})
            await send({"type": "http.response.body", "body": b""})
        finally:
            await response.aclose()

    return app


def make_certificate(folder: Path, ts_host: str) -> tuple[Path, Path]:
    """A self-signed certificate for the tailnet name, valid for a day, in `folder`."""
    cert, key = folder / "cert.pem", folder / "key.pem"
    subprocess.run(
        [
            "openssl",
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-days",
            "1",
            "-keyout",
            str(key),
            "-out",
            str(cert),
            "-subj",
            f"/CN={ts_host}",
            "-addext",
            f"subjectAltName=DNS:{ts_host}",
        ],
        check=True,
        capture_output=True,
    )
    return cert, key


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--port", type=int, default=8443)
    parser.add_argument("--ts-host", default="vault.test.ts.net")
    parser.add_argument("--login", default="tester@example.com")
    parser.add_argument("--upstream", default="http://127.0.0.1:8720")
    args = parser.parse_args()

    client = httpx.AsyncClient(base_url=args.upstream, timeout=60, follow_redirects=False)
    # uvicorn reads the certificate files when it loads its config, so they can go straight away:
    # the folder is gone even when this process is killed.
    with tempfile.TemporaryDirectory(prefix="fake-serve-") as folder:
        cert, key = make_certificate(Path(folder), args.ts_host)
        config = uvicorn.Config(
            make_app(client, args.login),
            host="127.0.0.1",
            port=args.port,
            ssl_certfile=str(cert),
            ssl_keyfile=str(key),
            log_level="warning",
        )
        config.load()
    uvicorn.Server(config).run()


if __name__ == "__main__":
    main()
