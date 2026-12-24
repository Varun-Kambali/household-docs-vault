"""Check one file in the vault: what it is, and whether it can be read and is new."""

import hashlib
import io
from collections.abc import MutableMapping, Sequence
from dataclasses import dataclass
from typing import Literal

from PIL import Image

from household_vault.db import Store
from household_vault.intake.sniff import FileKind, broken_recording, sniff
from household_vault.reading.render import DamagedFileError, LockedPdfError, page_count
from household_vault.reasons import Reason
from household_vault.vaultroot import VaultRoot

Outcome = Literal["ok", "empty", "unsupported", "damaged", "locked", "duplicate"]


@dataclass(frozen=True)
class CheckResult:
    outcome: Outcome
    kind: FileKind | None
    sha256: str
    size: int
    pages: int | None
    duplicate_of: str | None


def staged_label(original_name: str) -> str:
    """Human-readable label for a staged paper in duplicate messages (never an internal id)."""
    return f"{original_name} (sent from the app)"


def _duplicate_of(
    store: Store,
    sha: str,
    rel: str,
    seen: MutableMapping[str, str],
    item_id: int | None,
    seen_ids: MutableMapping[str, int] | None = None,
) -> str | None:
    filed = store.filed_with_sha(sha)
    if filed:
        return filed[0].rel_path
    for other in store.items_with_sha(sha, ["filed"]):
        # A non-card upload of photos files a joined PDF with a new SHA-256, so its original
        # upload key lives on the filed item rather than on the document row.
        if other.id != item_id and other.origin == "upload" and other.document_id is not None:
            doc = store.document(other.document_id)
            if doc is not None and doc.secret_ref is None:
                return doc.rel_path
    for other in store.items_with_sha(sha, ["asked"]):
        # An asked duplicate is a waiting copy of some original, never the original itself.
        if other.id != item_id and Reason.duplicate not in other.reasons:
            return other.rel_path or staged_label(other.original_name)
    earlier = seen.get(sha)
    if earlier is not None:
        if seen_ids is not None and item_id is not None:
            if seen_ids.get(sha) != item_id:
                return earlier
        elif earlier != rel:
            return earlier
    return None


def _opens(kind: FileKind, data: bytes) -> tuple[Outcome, int | None]:
    if kind is FileKind.pdf:
        try:
            return "ok", page_count(data)
        except LockedPdfError:
            return "locked", None
        except DamagedFileError:
            return "damaged", None
    try:
        # verify() checks structure only; load() decodes every pixel, which catches a file cut
        # short by a half-finished sync. LOAD_TRUNCATED_IMAGES stays False.
        with Image.open(io.BytesIO(data)) as image:
            image.verify()
        with Image.open(io.BytesIO(data)) as image:
            image.load()
    except Exception:  # Pillow raises several types for a bad image
        return "damaged", None
    return "ok", None


def check_file(
    vault: VaultRoot,
    rel: str,
    store: Store,
    seen_in_pass: MutableMapping[str, str],
    *,
    item_id: int | None,
    skip_duplicate: bool = False,
) -> CheckResult:
    """Check rel. A file that vanishes raises VaultGone; the caller records it as gone."""

    def result(
        outcome: Outcome,
        kind: FileKind | None,
        sha: str,
        size: int,
        pages: int | None = None,
        dup: str | None = None,
    ) -> CheckResult:
        return CheckResult(outcome, kind, sha, size, pages, dup)

    with vault.open_file(rel) as file:
        size = file.seek(0, 2)
        kind = sniff(file) if size else None
    if size == 0:
        return result("empty", None, hashlib.sha256(b"").hexdigest(), 0)
    # A file that is opened is read once and hashed from those bytes, so the checked bytes
    # and the recorded hash cannot differ if the file changes underneath.
    data: bytes | None = None
    if kind in (FileKind.pdf, FileKind.jpeg, FileKind.png):
        data = vault.read_bytes(rel)
        size = len(data)
        sha = hashlib.sha256(data).hexdigest()
    else:
        sha, size = vault.hash_and_size(rel)
    if kind is None:
        with vault.open_file(rel) as file:
            broken = broken_recording(rel, file)
        return result("damaged" if broken else "unsupported", None, sha, size)
    if not skip_duplicate:
        dup = _duplicate_of(store, sha, rel, seen_in_pass, item_id)
        if dup is not None:
            return result("duplicate", kind, sha, size, dup=dup)
    pages: int | None = None
    if data is not None:
        outcome, pages = _opens(kind, data)
        if outcome != "ok":
            return result(outcome, kind, sha, size)
    seen_in_pass.setdefault(sha, rel)
    return result("ok", kind, sha, size, pages)


def check_staged(
    pages: Sequence[tuple[FileKind, bytes]],
    sha: str,
    original_name: str,
    store: Store,
    seen_in_pass: MutableMapping[str, str],
    *,
    item_id: int | None,
    skip_duplicate: bool = False,
    seen_ids: MutableMapping[str, int] | None = None,
) -> CheckResult:
    """Check staged pages in memory/local staging against duplicates and file readability."""
    total_size = sum(len(data) for _, data in pages)
    first_kind = pages[0][0]
    label = staged_label(original_name)
    if not skip_duplicate:
        dup = _duplicate_of(store, sha, label, seen_in_pass, item_id, seen_ids=seen_ids)
        if dup is not None:
            return CheckResult("duplicate", first_kind, sha, total_size, None, dup)
    if len(pages) == 1 and first_kind is FileKind.pdf:
        outcome, page_cnt = _opens(FileKind.pdf, pages[0][1])
        if outcome != "ok":
            return CheckResult(outcome, first_kind, sha, total_size, None, None)
        seen_in_pass.setdefault(sha, label)
        if seen_ids is not None and item_id is not None:
            seen_ids.setdefault(sha, item_id)
        return CheckResult("ok", first_kind, sha, total_size, page_cnt, None)
    for kind, data in pages:
        if kind in (FileKind.jpeg, FileKind.png):
            outcome, _ = _opens(kind, data)
            if outcome != "ok":
                return CheckResult(outcome, first_kind, sha, total_size, None, None)
    seen_in_pass.setdefault(sha, label)
    if seen_ids is not None and item_id is not None:
        seen_ids.setdefault(sha, item_id)
    return CheckResult("ok", first_kind, sha, total_size, None, None)
