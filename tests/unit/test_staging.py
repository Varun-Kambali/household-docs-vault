from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest

from household_vault import config
from household_vault.config import load_settings
from household_vault.intake.sniff import FileKind
from household_vault.intake.staging import Staging
from household_vault.safety import UnsafePathError


def test_put_stages_in_partial_until_commit_and_pages_keep_order(tmp_path: Path) -> None:
    staging = Staging(tmp_path / "staging")
    cid = uuid4()
    pages = [(FileKind.jpeg, f"page-{i}".encode()) for i in range(12)]

    name = staging.put(cid, pages)
    assert name == str(cid)
    assert (tmp_path / "staging" / f"{cid}.partial").is_dir()
    assert not (tmp_path / "staging" / name).exists()
    with pytest.raises(FileNotFoundError):
        staging.pages(name)

    assert staging.commit(name) == name
    assert not (tmp_path / "staging" / f"{cid}.partial").exists()
    assert (tmp_path / "staging" / name).is_dir()
    assert staging.pages(name) == pages


def test_remove_deletes_staging_folder_and_is_idempotent(tmp_path: Path) -> None:
    staging = Staging(tmp_path / "staging")
    cid = uuid4()
    name = staging.put(cid, [(FileKind.png, b"png-data")])
    staging.commit(name)
    assert (tmp_path / "staging" / name).is_dir()

    staging.remove(name)
    assert not (tmp_path / "staging" / name).exists()
    staging.remove(name)  # safe when already gone


def test_sweep_removes_partial_and_unkept_folders_and_returns_count(tmp_path: Path) -> None:
    staging = Staging(tmp_path / "staging")
    keep_id, drop_id, partial_id = uuid4(), uuid4(), uuid4()

    keep_name = staging.put(keep_id, [(FileKind.jpeg, b"keep")])
    staging.commit(keep_name)
    drop_name = staging.put(drop_id, [(FileKind.png, b"drop")])
    staging.commit(drop_name)
    partial_name = staging.put(partial_id, [(FileKind.jpeg, b"partial")])

    removed = staging.sweep({keep_name, f"{partial_name}.partial"})
    assert removed == 2
    assert (tmp_path / "staging" / keep_name).is_dir()
    assert not (tmp_path / "staging" / drop_name).exists()
    assert not (tmp_path / "staging" / f"{partial_name}.partial").exists()
    assert staging.pages(keep_name) == [(FileKind.jpeg, b"keep")]


def test_staging_root_cannot_be_inside_drive_the_vault_or_the_repo(
    tmp_path: Path, fake_homes: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    vault_root = tmp_path / "vault"
    vault_root.mkdir()
    with pytest.raises(UnsafePathError):
        Staging(vault_root / "staging", vault_root=vault_root)

    fake_repo = tmp_path / "repo"
    fake_repo.mkdir()
    monkeypatch.setattr(config, "source_root", lambda: fake_repo)
    with pytest.raises(UnsafePathError):
        Staging(fake_repo / "staging")
    with pytest.raises(UnsafePathError):
        Staging(fake_repo)
    # Dev mode's gitignored ./var/staging inside the repo remains usable.
    assert Staging(fake_repo / "var" / "staging").root == (fake_repo / "var" / "staging").resolve()

    cloud = fake_homes / "Library" / "CloudStorage" / "GoogleDrive-x" / "staging"
    with pytest.raises(UnsafePathError):
        Staging(cloud)


def test_staging_dir_setting_in_dev_and_app_mode(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    checkout = tmp_path / "checkout"
    checkout.mkdir()
    monkeypatch.setattr(config, "source_root", lambda: checkout)

    dev = load_settings(env={})
    assert dev.staging_dir == (checkout / "var" / "staging").resolve()

    custom = tmp_path / "custom-staging"
    override = load_settings(env={"VAULT_STAGING_DIR": str(custom)})
    assert override.staging_dir == custom.resolve()

    app_dir = tmp_path / "app-config"
    app_dir.mkdir()
    (app_dir / "config.toml").write_text('vault_root = "/Volumes/x/Family Vault"\n')
    app = load_settings(app=True, env={"VAULT_STAGING_DIR": "/tmp/ignored"}, config_dir=app_dir)
    assert app.staging_dir == app_dir / "staging"
    assert Staging.from_settings(dev).root == dev.staging_dir


def test_staging_edge_cases(tmp_path: Path) -> None:
    staging = Staging(tmp_path / "staging")
    assert staging.sweep(set()) == 0
    cid = uuid4()
    with pytest.raises(ValueError):
        staging.put(cid, [])
    with pytest.raises(ValueError):
        staging.put(cid, [(FileKind.audio, b"mp3")])
    with pytest.raises(FileNotFoundError):
        staging.commit(str(cid))

    name = staging.put(cid, [(FileKind.jpeg, b"v1")])
    # An aborted partial folder for the same id is replaced by a fresh put.
    name = staging.put(cid, [(FileKind.jpeg, b"v2")])
    staging.commit(name)
    assert staging.pages(name) == [(FileKind.jpeg, b"v2")]
    with pytest.raises(FileExistsError):
        staging.put(cid, [(FileKind.jpeg, b"v3")])


def test_sweep_ignores_disappearing_entry_and_continues_on_oserror(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    staging = Staging(tmp_path / "staging")
    vanished = staging.put(uuid4(), [(FileKind.jpeg, b"gone")])
    staging.commit(vanished)
    locked = staging.put(uuid4(), [(FileKind.jpeg, b"locked")])
    staging.commit(locked)
    other = staging.put(uuid4(), [(FileKind.jpeg, b"other")])
    staging.commit(other)

    import shutil

    real_rmtree = shutil.rmtree

    def flaky_rmtree(path: Path, *args: Any, **kwargs: Any) -> None:
        if path.name == vanished:
            raise FileNotFoundError(path)
        if path.name == locked:
            raise PermissionError("busy")
        real_rmtree(path, *args, **kwargs)

    monkeypatch.setattr(shutil, "rmtree", flaky_rmtree)
    removed = staging.sweep(set())
    assert removed == 1
    assert not (staging.root / other).exists()


def test_pages_skips_dotfiles(tmp_path: Path) -> None:
    staging = Staging(tmp_path / "staging")
    cid = uuid4()
    name = staging.put(cid, [(FileKind.jpeg, b"p1"), (FileKind.png, b"p2")])
    staging.commit(name)
    (staging.root / name / ".DS_Store").write_bytes(b"finder-junk")
    (staging.root / name / ".tmp").mkdir()
    assert staging.pages(name) == [(FileKind.jpeg, b"p1"), (FileKind.png, b"p2")]
