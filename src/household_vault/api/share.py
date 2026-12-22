"""A paper shared from another app, when it reaches the Mac instead of the phone's service worker.

Android sends a share as a form post, as a page load. The app's service worker answers it on the
phone (web/src/add/share.ts). Without one, just after the site's data was cleared for example, the
post comes here. Nothing is kept: whoever sent it has not been checked, and a paper is only taken
from the Add screen, after a tap on Send. The answer is a page, never an error as plain JSON.
"""

from __future__ import annotations

from starlette.types import ASGIApp, Receive, Scope, Send

SHARE_PATH = "/share"
AGAIN = "/add?share=again"  # Add has the words for it (web/src/add/share.ts)


class ShareFallback:
    """Outside every other check: Android names no origin, or another one, and a share may be
    larger than any paper. Both would otherwise be refused with an error page."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or (scope["method"], scope["path"]) != ("POST", SHARE_PATH):
            await self.app(scope, receive, send)
            return
        # Read to the end and thrown away as it comes: a browser that is cut off while it is still
        # sending shows a connection error instead of the answer.
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            if not message.get("more_body", False):
                break
        headers = [
            (b"location", AGAIN.encode()),
            (b"cache-control", b"no-store"),
            (b"content-length", b"0"),
        ]
        await send({"type": "http.response.start", "status": 303, "headers": headers})
        await send({"type": "http.response.body", "body": b""})
