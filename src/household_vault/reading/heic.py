"""HEIC photos from an iPhone become PNG through macOS's own `sips`.

When the app is built via `build_app_state`, `set_workdir(staging.root)` configures a process-wide
default so every HEIC conversion runs inside a dot-named temporary folder under the local staging
root instead of `$TMPDIR`; any leftover after a crash is removed by the staging sweep at startup.
"""

from __future__ import annotations

import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from household_vault.reading.ocr import EngineUnavailable
from household_vault.reading.render import DamagedFileError

SIPS = "/usr/bin/sips"
_DEFAULT_WORKDIR: Path | None = None


def set_workdir(workdir: Path | None) -> None:
    """Configure the process-wide default parent directory for temporary HEIC conversions."""
    global _DEFAULT_WORKDIR
    _DEFAULT_WORKDIR = workdir


def heic_to_png(data: bytes, workdir: Path | None = None) -> bytes:
    if sys.platform != "darwin":
        raise EngineUnavailable("HEIC photos can be read on macOS only")
    parent = workdir if workdir is not None else _DEFAULT_WORKDIR
    if parent is not None:
        parent.mkdir(parents=True, exist_ok=True)
    folder = Path(
        tempfile.mkdtemp(
            prefix=".heic-" if parent is not None else "vault-heic-",
            dir=parent,
        )
    )  # mode 0700, private to this user
    try:
        src, out = folder / "in.heic", folder / "out.png"
        src.write_bytes(data)
        subprocess.run(
            [SIPS, "-s", "format", "png", str(src), "--out", str(out)],
            check=False,
            capture_output=True,
            timeout=60,
        )
        if not out.exists():
            raise DamagedFileError("the photo could not be converted")
        return out.read_bytes()
    finally:
        shutil.rmtree(folder, ignore_errors=True)
