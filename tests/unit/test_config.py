import re
from pathlib import Path

import pytest

from household_vault import config
from household_vault.config import ConfigError, load_settings, source_root
from household_vault.safety import UnsafePathError
from household_vault.vaultroot import VaultRoot


def test_dev_root_must_pass_the_safety_guard(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("VAULT_REAL_ROOT", str(tmp_path / "real"))
    with pytest.raises(UnsafePathError):
        load_settings(env={"VAULT_ROOT": str(tmp_path / "real" / "Family Vault")})


def test_relative_root_resolves_against_the_checkout_not_the_cwd(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.chdir("/")
    src = source_root()
    assert src is not None
    assert load_settings(env={}).vault_root == src / "var" / "synthetic-vault"


def test_app_mode_takes_the_root_from_its_config_file_only(
    tmp_path: Path, fake_homes: Path
) -> None:
    (tmp_path / "config.toml").write_text('vault_root = "/Volumes/x/Family Vault"\n')
    s = load_settings(app=True, env={"VAULT_ROOT": "/tmp/other"}, config_dir=tmp_path)
    assert (s.mode, s.vault_root, s.db_path, s.reader) == (
        "app",
        Path("/Volumes/x/Family Vault"),
        tmp_path / "vault.db",
        "mac",
    )
    cloud = fake_homes / "Library/CloudStorage/GoogleDrive-x/My Drive/Family Vault"
    with pytest.raises(UnsafePathError):
        VaultRoot(cloud, mode="dev")
    assert VaultRoot(cloud, mode="app").root == cloud.resolve()


def test_models_and_the_server_stay_on_this_mac() -> None:
    for env in ({"OLLAMA_URL": "http://192.168.1.5:11434"}, {"VAULT_HOST": "0.0.0.0"}):
        with pytest.raises(ConfigError):
            load_settings(env=env)
    host = load_settings(env={"VAULT_HOST": "0.0.0.0", "VAULT_READER": "stand-in"}).host
    assert host == "0.0.0.0"


def test_app_mode_needs_an_absolute_root_in_its_config(tmp_path: Path) -> None:
    with pytest.raises(ConfigError):
        load_settings(app=True, env={}, config_dir=tmp_path)
    (tmp_path / "config.toml").write_text('vault_root = "relative/place"\n')
    with pytest.raises(ConfigError):
        load_settings(app=True, env={}, config_dir=tmp_path)


def test_bad_values_become_config_errors() -> None:
    with pytest.raises(ConfigError):
        load_settings(env={"VAULT_READER": "cloud"})
    with pytest.raises(ConfigError):
        load_settings(env={"VAULT_PORT": "high"})


@pytest.mark.parametrize(
    "url",
    [
        "file://localhost/x",
        "http://evil.com\\@127.0.0.1:11434",
        "http://u:p@127.0.0.1:11434",
        "ftp://127.0.0.1:11434",
        "http://127.0.0.1:99999999",
    ],
)
def test_ollama_url_must_be_plain_http_to_this_mac(url: str) -> None:
    with pytest.raises(ConfigError):
        load_settings(env={"OLLAMA_URL": url})
    assert load_settings(env={"OLLAMA_URL": "https://localhost:11434"}).ollama_url


def test_dev_reads_dotenv_and_the_environment_wins(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    checkout = tmp_path / "checkout"
    checkout.mkdir()
    (checkout / ".env").write_text("VAULT_PORT=9000\nVAULT_VISION_MODEL=from-dotenv\n")
    monkeypatch.setattr(config, "source_root", lambda: checkout)
    for name in ("VAULT_ROOT", "VAULT_DB", "VAULT_HOUSEHOLD", "VAULT_LOG_DIR", "VAULT_RECORDINGS"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("VAULT_VISION_MODEL", "from-environment")
    s = load_settings()
    assert (s.port, s.vision_model) == (9000, "from-environment")
    assert s.vault_root == checkout.resolve() / "var" / "synthetic-vault"
    app_dir = tmp_path / "app"
    app_dir.mkdir()
    (app_dir / "config.toml").write_text('vault_root = "/Volumes/x/Family Vault"\n')
    app = load_settings(app=True, config_dir=app_dir)
    assert app.port == 8710


def test_without_a_checkout_a_relative_path_is_refused_by_name(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(config, "source_root", lambda: None)
    with pytest.raises(ConfigError, match="VAULT_DB"):
        load_settings(env={"VAULT_ROOT": str(tmp_path / "v")})


def test_recordings_dir_resolves_against_the_checkout() -> None:
    src = source_root()
    assert src is not None
    s = load_settings(env={"VAULT_RECORDINGS": "./var/rec"})
    assert s.recordings_dir == src / "var" / "rec"


def test_the_search_models_default_and_come_from_the_environment() -> None:
    s = load_settings(env={})
    assert (s.embed_model, s.query_model) == ("qwen3-embedding:0.6b", "qwen3:4b")
    s = load_settings(env={"VAULT_EMBED_MODEL": "e", "VAULT_QUERY_MODEL": "q"})
    assert (s.embed_model, s.query_model) == ("e", "q")


def test_the_drive_path_prefix_has_a_default_and_an_override() -> None:
    assert load_settings(env={}).drive_prefix == "My Drive/Family Vault"
    assert load_settings(env={"VAULT_DRIVE_PREFIX": "My Drive/Vault"}).drive_prefix == (
        "My Drive/Vault"
    )


def test_the_image_names_a_place_for_every_file_the_app_keeps(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Outside a checkout a relative default stops the app at once, so the image has to set each.
    dockerfile = (Path(__file__).parents[2] / "Dockerfile").read_text()
    env = dict(re.findall(r"(VAULT_\w+)=(\S+)", dockerfile))
    monkeypatch.setattr(config, "source_root", lambda: None)
    settings = load_settings(env=env)
    for path in (settings.db_path, settings.push_key_path, settings.gcal_path):
        assert path.is_absolute()


def test_the_listener_python_is_the_checkouts_own_and_a_link_is_not_followed(
    tmp_path: Path,
) -> None:
    src = source_root()
    assert src is not None
    default = src / "listener" / ".venv" / "bin" / "python"
    assert load_settings(env={}).listener_python == default
    # A virtual environment's python is a link; the program it points to has none of the packages.
    link = tmp_path / "python"
    link.symlink_to("/usr/bin/true")
    assert load_settings(env={"VAULT_LISTENER_PYTHON": str(link)}).listener_python == link


def test_app_mode_takes_the_listener_python_from_its_config_file_only(tmp_path: Path) -> None:
    config_file = tmp_path / "config.toml"
    config_file.write_text('vault_root = "/Volumes/x/Family Vault"\n')
    env = {"VAULT_LISTENER_PYTHON": "/tmp/other/python"}
    src = source_root()
    assert src is not None
    assert load_settings(app=True, env=env, config_dir=tmp_path).listener_python == (
        src / "listener" / ".venv" / "bin" / "python"
    )
    with config_file.open("a") as out:
        out.write('listener_python = "/opt/listener/bin/python"\n')
    app = load_settings(app=True, env=env, config_dir=tmp_path)
    assert app.listener_python == Path("/opt/listener/bin/python")
    config_file.write_text(
        'vault_root = "/Volumes/x/Family Vault"\nlistener_python = "bin/python"\n'
    )
    with pytest.raises(ConfigError, match="listener_python"):
        load_settings(app=True, env=env, config_dir=tmp_path)


def test_app_mode_takes_the_draft_model_from_its_config_file(tmp_path: Path) -> None:
    text = 'vault_root = "/Volumes/x/Family Vault"\ndraft_model = "some:4b"\n'
    (tmp_path / "config.toml").write_text(text)
    assert load_settings(app=True, env={}, config_dir=tmp_path).draft_model == "some:4b"
