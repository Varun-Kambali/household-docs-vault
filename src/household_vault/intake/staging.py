"""Local staging folder for papers uploaded from the app.

Uploaded pages are written to `<root>/<client_id>.partial/` first, then renamed to
`<root>/<client_id>/` via `commit(name)` only after the caller's database transaction
(`items` and `uploads` rows) succeeds. That guarantees:
- a crash or rollback before commit leaves only a `.partial` folder that `sweep` removes;
- an orphan folder committed on disk without an `uploads` row is removed by `sweep(keep)`;
- card photos reach only this local Mac staging folder (never Drive or a log) until handled.
"""

from __future__ import annotations

import logging
import os
import shutil
from collections.abc import Sequence
from pathlib import Path
from typing import TYPE_CHECKING, Literal
from uuid import UUID

from household_vault import config
from household_vault.intake.sniff import (
    EXTENSION,
    RECORDING_EXTENSIONS,
    FileKind,
    recording_extension,
)
from household_vault.safety import (
    BLOCKED_CLOUD_STORAGE,
    UnsafePathError,
    assert_safe_path,
    check_safe_path,
    is_within,
)
from household_vault.vaultroot import check_component

if TYPE_CHECKING:
    from household_vault.config import Settings

log = logging.getLogger(__name__)
_PARTIAL_SUFFIX = ".partial"
_KIND_BY_EXT: dict[str, FileKind] = {
    **{ext: kind for kind, ext in EXTENSION.items()},
    **dict.fromkeys(RECORDING_EXTENSIONS, FileKind.audio),
}


def _validate_root(root: Path, vault_root: Path | None, mode: Literal["dev", "app"]) -> Path:
    resolved = (
        assert_safe_path(root)
        if mode == "dev"
        else check_safe_path(root, blocked_under_home=BLOCKED_CLOUD_STORAGE)
    )

    if vault_root is not None and is_within(resolved, vault_root):
        raise UnsafePathError(f"refusing to stage inside the vault: {resolved}")

    repo = config.source_root()
    if (
        repo is not None
        and is_within(resolved, repo)
        and not (mode == "dev" and is_within(resolved, repo / "var"))
    ):
        raise UnsafePathError(f"refusing to stage inside the repo: {resolved}")

    return resolved


def _check_name(name: str, *, allow_partial: bool = False) -> str:
    check_component(name)
    if not allow_partial and name.endswith(_PARTIAL_SUFFIX):
        raise ValueError(f"not a committed staging name: {name!r}")
    return name


class Staging:
    """Manages local staged page folders under `root`."""

    def __init__(
        self,
        root: Path,
        *,
        vault_root: Path | None = None,
        mode: Literal["dev", "app"] = "dev",
    ) -> None:
        self.root: Path = _validate_root(root, vault_root, mode)
        self.mode = mode

    @classmethod
    def from_settings(cls, settings: Settings) -> Staging:
        """Build a Staging store from app `Settings`."""
        return cls(settings.staging_dir, vault_root=settings.vault_root, mode=settings.mode)

    def put(self, client_id: UUID, pages: Sequence[tuple[FileKind, bytes]]) -> str:
        """Write `pages` into `<root>/<client_id>.partial/` and return `str(client_id)`.

        The folder is not yet visible to `pages(name)`. Once the database row for this upload
        has committed, call `commit(name)` to rename `.partial/` into `<root>/<client_id>/`.
        """
        if not pages:
            raise ValueError("at least one page is required")
        endings: list[str] = []
        for kind, data in pages:
            ext = recording_extension("", data) if kind is FileKind.audio else EXTENSION.get(kind)
            if ext is None:
                raise ValueError(f"unsupported page kind for staging: {kind}")
            endings.append(ext)

        name = str(client_id)
        final = self.root / name
        if os.path.lexists(final):
            raise FileExistsError(f"staging folder already exists: {name}")

        self.root.mkdir(parents=True, exist_ok=True)
        partial = self.root / f"{name}{_PARTIAL_SUFFIX}"
        if partial.is_symlink():
            partial.unlink()
        elif partial.exists():
            shutil.rmtree(partial)
        partial.mkdir(mode=0o700)

        try:
            for index, ((_, data), ext) in enumerate(zip(pages, endings, strict=True)):
                page_path = partial / f"{index:04d}.{ext}"
                page_path.write_bytes(data)
        except BaseException:
            shutil.rmtree(partial, ignore_errors=True)
            raise
        return name

    def commit(self, name: str) -> str:
        """Promote `<root>/<name>.partial/` to `<root>/<name>/` after the DB row commits."""
        _check_name(name)
        partial = self.root / f"{name}{_PARTIAL_SUFFIX}"
        final = self.root / name
        if partial.is_symlink() or not partial.is_dir():
            raise FileNotFoundError(f"no partial staging folder for {name}")
        if os.path.lexists(final):
            raise FileExistsError(f"staging folder already exists: {name}")
        partial.rename(final)
        return name

    def pages(self, name: str) -> list[tuple[FileKind, bytes]]:
        """Return the staged pages of `name` in the order they were put."""
        return [(kind, path.read_bytes()) for kind, path in self.files(name)]

    def files(self, name: str) -> list[tuple[FileKind, Path]]:
        """The kind and path of each staged page of `name`, in order, with nothing read yet."""
        _check_name(name)
        folder = self.root / name
        if folder.is_symlink() or not folder.is_dir():
            raise FileNotFoundError(f"no staging folder: {name}")

        result: list[tuple[FileKind, Path]] = []
        for entry in sorted(folder.iterdir(), key=lambda p: p.name):
            if entry.name.startswith("."):
                continue
            if entry.is_symlink() or not entry.is_file():
                raise ValueError(f"unexpected entry in staging folder {name}: {entry.name}")
            ext = entry.suffix.lstrip(".").lower()
            kind = _KIND_BY_EXT.get(ext)
            if kind is None:
                raise ValueError(f"unknown staged page extension: {entry.name}")
            result.append((kind, entry))
        return result

    def remove(self, name: str) -> None:
        """Delete `<root>/<name>` if present; safe when already removed."""
        _check_name(name, allow_partial=True)
        target = self.root / name
        if target.is_symlink() or target.is_file():
            target.unlink()
        elif target.is_dir():
            shutil.rmtree(target)

    def sweep(self, keep: set[str]) -> int:
        """Remove all `.partial` entries and any folder not in `keep`; return count removed."""
        if not self.root.exists():
            return 0
        removed = 0
        for entry in list(self.root.iterdir()):
            if entry.name.endswith(_PARTIAL_SUFFIX) or entry.name not in keep:
                try:
                    if entry.is_symlink() or not entry.is_dir():
                        entry.unlink()
                    else:
                        shutil.rmtree(entry)
                    removed += 1
                except FileNotFoundError:
                    continue
                except OSError as exc:
                    log.warning("could not remove staging entry: %s", type(exc).__name__)
        return removed
