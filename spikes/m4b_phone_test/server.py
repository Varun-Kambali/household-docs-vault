"""Throwaway probe page for the M4b phone test.

Serves a tiny installable page on loopback so `tailscale serve` can put it on the
tailnet. It answers three questions: does serve keep the tailnet host, does it add
(and overwrite) the Tailscale identity headers, and does the phone offer the page
as a share target. Nothing is stored: shared files are counted and dropped, and
/headers reports presence and yes/no only, never a header value.
"""

import argparse
import html
from email import policy
from email.parser import BytesParser
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

STATIC = Path(__file__).parent / "static"
TYPES = {
    ".html": "text/html; charset=utf-8",
    ".webmanifest": "application/manifest+json",
    ".js": "text/javascript",
    ".png": "image/png",
}
MAX_BODY = 50 * 1024 * 1024


def _page(title: str, lines: list[str]) -> bytes:
    items = "".join(f"<li>{html.escape(line)}</li>" for line in lines)
    return (
        f"<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'>"
        f"<title>{html.escape(title)}</title><h1>{html.escape(title)}</h1><ul>{items}</ul>"
    ).encode()


def make_server(host: str, port: int, ts_host: str, forged: str) -> HTTPServer:
    class Handler(BaseHTTPRequestHandler):
        def _send(self, status: int, body: bytes, ctype: str) -> None:
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self) -> None:
            path = self.path.split("?")[0]
            if path == "/headers":
                self._headers_report()
                return
            name = "index.html" if path == "/" else path.lstrip("/")
            target = (STATIC / name).resolve()
            if STATIC.resolve() not in target.parents or not target.is_file():
                self._send(404, b"not found", "text/plain")
                return
            ctype = TYPES.get(target.suffix, "application/octet-stream")
            self._send(200, target.read_bytes(), ctype)

        def _headers_report(self) -> None:
            seen_host = (self.headers.get("Host") or "").split(":")[0]
            login = self.headers.get("Tailscale-User-Login")
            has_name = bool(self.headers.get("Tailscale-User-Name"))
            lines = [
                f"host: {'tailnet name' if seen_host == ts_host else 'other'}",
                f"identity header: {'present' if login else 'absent'}",
                f"name header: {'present' if has_name else 'absent'}",
                f"forged value: {'yes' if forged and login == forged else 'no'}",
            ]
            self._send(200, _page("Headers", lines), "text/html; charset=utf-8")

        def do_POST(self) -> None:
            if self.path.split("?")[0] != "/share":
                self._send(404, b"not found", "text/plain")
                return
            length = min(int(self.headers.get("Content-Length") or 0), MAX_BODY)
            body = self.rfile.read(length)
            ctype = self.headers.get("Content-Type", "")
            message = BytesParser(policy=policy.HTTP).parsebytes(
                f"Content-Type: {ctype}\r\nMIME-Version: 1.0\r\n\r\n".encode() + body
            )
            files = [p for p in message.iter_parts() if p.get_filename() is not None]
            lines = [
                f"{p.get_content_type()}, {len(p.get_payload(decode=True) or b'')} bytes"
                for p in files
            ]
            noun = "file" if len(files) == 1 else "files"
            title = f"Received {len(files)} {noun}"
            self._send(200, _page(title, lines), "text/html; charset=utf-8")

        def log_message(self, format: str, *args: object) -> None:
            pass  # keep request lines (and any query strings) out of the terminal

    return HTTPServer((host, port), Handler)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8790)
    parser.add_argument("--ts-host", required=True, help="tailnet host name to compare Host with")
    parser.add_argument("--forged", default="", help="value to compare the login header with")
    args = parser.parse_args()
    httpd = make_server("127.0.0.1", args.port, args.ts_host, args.forged)
    print(f"listening on 127.0.0.1:{args.port}")
    httpd.serve_forever()


if __name__ == "__main__":
    main()
