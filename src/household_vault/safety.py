"""Guards that keep tools off the real vault and off cloud-synced folders."""

import contextlib
import os
import pwd
from collections.abc import Sequence
from pathlib import Path

# macOS exposes the data volume under this prefix as well (an APFS firmlink), and resolve() does
# not rewrite it, so "/System/Volumes/Data/Users/me" and "/Users/me" are the same folder.
_FIRMLINK = "/System/Volumes/Data"
_FIRMLINK_FOLDED = _FIRMLINK.casefold()

# /.vol/<volume id>/<file id> reaches any file by id, around every prefix test below.
_VOL_PREFIX = "/.vol/"

BLOCKED_CLOUD_STORAGE = (
    "Library/CloudStorage",
    "Library/Application Support/Google/DriveFS",
)
_BLOCKED_UNDER_HOME = (
    *BLOCKED_CLOUD_STORAGE,
    "Library/Application Support/household-vault",
)


class UnsafePathError(ValueError):
    """The path points at real documents or at a cloud-synced folder."""


def _pwd_home() -> Path | None:
    """The home folder the password database lists for this user (ignores $HOME)."""
    with contextlib.suppress(KeyError):
        return Path(pwd.getpwuid(os.getuid()).pw_dir)
    return None


def _homes() -> list[Path]:
    homes = [Path(os.path.expanduser("~"))]
    pwd_home = _pwd_home()
    if pwd_home is not None:
        homes.append(pwd_home)
    seen: list[Path] = []
    for home in homes:
        if home not in seen:
            seen.append(home)
    return seen


def _blocked_roots(blocked_under_home: Sequence[str] = _BLOCKED_UNDER_HOME) -> list[Path]:
    roots = [home / rel for home in _homes() for rel in blocked_under_home]
    real_root = os.environ.get("VAULT_REAL_ROOT")
    if real_root:
        roots.append(Path(real_root).expanduser())
    return [root.resolve() for root in roots]


def _fold(path: Path) -> Path:
    # Case-fold first: the Mac's default APFS ignores case, so "library/cloudstorage" is the same
    # folder, and so is "/system/volumes/data". Strip the firmlink prefix after folding.
    text = str(path).casefold()
    if text == _FIRMLINK_FOLDED or text.startswith(_FIRMLINK_FOLDED + "/"):
        text = text[len(_FIRMLINK_FOLDED) :] or "/"
    return Path(text)


def _same_file(a: Path, b: Path) -> bool:
    try:
        return os.path.samefile(a, b)
    except OSError:
        return False


def check_safe_path(path: Path, *, blocked_under_home: Sequence[str] = _BLOCKED_UNDER_HOME) -> Path:
    """Resolve `path` and refuse `/.vol/`, `VAULT_REAL_ROOT`, and `blocked_under_home`."""
    # resolve() first so "..", symlinks and relative paths cannot sneak past the prefix check
    resolved = path.expanduser().resolve()
    folded_text = str(resolved).casefold()
    if folded_text == _VOL_PREFIX.rstrip("/") or folded_text.startswith(_VOL_PREFIX):
        raise UnsafePathError(f"refusing to touch {resolved}: /.vol/ paths bypass the path guard")
    blocked = _blocked_roots(blocked_under_home)
    folded = _fold(resolved)
    for root in blocked:
        if folded.is_relative_to(_fold(root)):
            raise UnsafePathError(f"refusing to touch {resolved}: it is under {root}")
    # Filesystem identity catches spellings the string test cannot (firmlinks, bind-like aliases):
    # the target or any existing ancestor that is the same folder as a blocked root is refused.
    existing = [root for root in blocked if root.exists()]
    if existing:
        for candidate in (resolved, *resolved.parents):
            if not candidate.exists():
                continue
            for root in existing:
                if _same_file(candidate, root):
                    raise UnsafePathError(f"refusing to touch {resolved}: it is under {root}")
    return resolved


def assert_safe_path(path: Path) -> Path:
    return check_safe_path(path)


def is_within(path: Path, root: Path) -> bool:
    """True when `path` is `root` or lies under it, whatever the spelling.

    The test folds case and the data-volume firmlink prefix, and also asks the filesystem
    whether `path` or an existing ancestor of it is the same folder as `root`.
    """
    resolved = path.expanduser().resolve()
    resolved_root = root.expanduser().resolve()
    if _fold(resolved).is_relative_to(_fold(resolved_root)):
        return True
    if not resolved_root.exists():
        return False
    return any(
        candidate.exists() and _same_file(candidate, resolved_root)
        for candidate in (resolved, *resolved.parents)
    )
