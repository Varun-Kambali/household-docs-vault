"""A file sent part by part. A recording can be 200 MB and a phone's player asks for pieces of it
(iPhone's does not play without them), so a file is streamed and never loaded whole."""

from __future__ import annotations

import re
from collections.abc import Iterator
from typing import BinaryIO

from fastapi.responses import Response, StreamingResponse

_CHUNK = 256 * 1024
_ONE_RANGE = re.compile(r"bytes=(\d{0,18})-(\d{0,18})")
_HEADERS = {
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Disposition": "inline",
    "Content-Security-Policy": "sandbox; default-src 'none'",
}


def _asked(header: str | None, size: int) -> tuple[int, int] | None:
    """The first and last byte asked for, or None to send the whole file: no range, several of
    them, or one that cannot be read, which HTTP says to ignore. A last byte before the first is
    a range outside the file."""
    found = _ONE_RANGE.fullmatch(header or "")
    if found is None or not any(found.groups()):
        return None
    first, last = found.groups()
    if not first:  # the last so many bytes
        wanted = int(last)
        return (max(size - wanted, 0), size - 1) if wanted else (size, size - 1)
    start = int(first)
    if last and int(last) < start:
        return None
    return start, min(int(last), size - 1) if last else size - 1


def _read(file: BinaryIO, start: int, length: int) -> Iterator[bytes]:
    with file:
        file.seek(start)
        while length > 0:
            chunk = file.read(min(_CHUNK, length))
            if not chunk:
                return
            length -= len(chunk)
            yield chunk


def file_response(file: BinaryIO, media_type: str, range_header: str | None) -> Response:
    """The open file, or the part of it the request asks for. It is closed once it is sent."""
    size = file.seek(0, 2)
    asked = _asked(range_header, size)
    headers = dict(_HEADERS)
    status = 200
    start, end = 0, size - 1
    if asked is not None:
        start, end = asked
        if start >= size or end < start:
            file.close()
            headers["Content-Range"] = f"bytes */{size}"
            return Response(status_code=416, headers=headers)
        status = 206
        headers["Content-Range"] = f"bytes {start}-{end}/{size}"
    length = end - start + 1
    headers["Content-Length"] = str(length)
    return StreamingResponse(
        _read(file, start, length), status_code=status, media_type=media_type, headers=headers
    )
