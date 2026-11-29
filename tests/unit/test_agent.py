"""The launch agent: a plist written under a temporary HOME and a fake launchctl."""

import plistlib
import subprocess
from pathlib import Path

import pytest

from household_vault import agent, cli

UV = Path("/opt/homebrew/bin/uv")
UID = 501
TARGET = f"gui/{UID}/local.household-docs-vault"


@pytest.fixture(autouse=True)
def no_real_commands(monkeypatch):
    """No test in this file may start a real process."""

    def refuse(*args, **kwargs):
        raise AssertionError("a test started a real process")

    monkeypatch.setattr(subprocess, "run", refuse)
    monkeypatch.setattr(subprocess, "Popen", refuse)


class FakeLaunchctl:
    def __init__(self, loaded: bool = False, fail: str | None = None) -> None:
        self.loaded, self.fail, self.calls = loaded, fail, []

    def __call__(self, argv: list[str]) -> agent.Result:
        self.calls.append(argv)
        verb = argv[1]
        if verb == "print":
            return agent.Result(0 if self.loaded else 113, "state = running" if self.loaded else "")
        if verb == "bootout":
            ok = self.loaded
            self.loaded = False
            return agent.Result(0 if ok else 3, "" if ok else "No such process")
        if verb == "bootstrap":
            if self.fail:
                return agent.Result(5, self.fail)
            self.loaded = True
            return agent.Result(0, "")
        raise AssertionError(argv)


@pytest.fixture
def tmp_home(fake_homes) -> Path:
    return fake_homes


@pytest.fixture
def fake_launchctl() -> FakeLaunchctl:
    return FakeLaunchctl()


@pytest.fixture
def checkout(tmp_path) -> Path:
    folder = tmp_path / "checkout"
    folder.mkdir()
    (folder / "pyproject.toml").write_text("[project]\nname='x'\n")
    return folder


def plist_path(home: Path) -> Path:
    return home / "Library" / "LaunchAgents" / "local.household-docs-vault.plist"


def test_plist_is_built_by_plistlib_with_absolute_paths(tmp_home, checkout):
    data = plistlib.loads(agent.plist(UV, checkout, tmp_home).encode())
    assert data["Label"] == "local.household-docs-vault"
    assert data["ProgramArguments"] == [
        str(UV), "run", "--directory", str(checkout), "vault", "run", "--app",
    ]  # fmt: skip
    assert data["RunAtLoad"] is True and data["KeepAlive"] is False
    logs = tmp_home / "Library" / "Logs" / "household-docs-vault"
    assert data["StandardOutPath"].startswith(str(logs))
    assert data["StandardErrorPath"].startswith(str(logs))


def test_agent_install_writes_the_plist_and_bootstraps_it(tmp_home, fake_launchctl, checkout):
    agent.install(tmp_home, UV, checkout, fake_launchctl, UID)
    path = plist_path(tmp_home)
    assert plistlib.loads(path.read_bytes())["Label"] == "local.household-docs-vault"
    assert (tmp_home / "Library" / "Logs" / "household-docs-vault").is_dir()
    assert fake_launchctl.calls[-1] == ["launchctl", "bootstrap", f"gui/{UID}", str(path)]
    assert fake_launchctl.loaded
    assert not [p for p in path.parent.iterdir() if p != path]  # no temp file left


def test_install_boots_out_a_loaded_agent_first(tmp_home, checkout):
    fake = FakeLaunchctl(loaded=True)
    agent.install(tmp_home, UV, checkout, fake, UID)
    verbs = [c[1] for c in fake.calls]
    assert verbs.index("bootout") < verbs.index("bootstrap")
    assert fake.calls[verbs.index("bootout")] == ["launchctl", "bootout", TARGET]


def test_install_reports_a_bootstrap_failure(tmp_home, checkout):
    fake = FakeLaunchctl(fail="Bootstrap failed: 5")
    with pytest.raises(agent.AgentError, match="Bootstrap failed"):
        agent.install(tmp_home, UV, checkout, fake, UID)


def test_install_refuses_without_uv_or_a_checkout(tmp_home, fake_launchctl, tmp_path):
    with pytest.raises(agent.AgentError, match="uv"):
        agent.install(tmp_home, None, tmp_path, fake_launchctl, UID)
    with pytest.raises(agent.AgentError, match="checkout"):
        agent.install(tmp_home, UV, tmp_path / "nowhere", fake_launchctl, UID)
    assert fake_launchctl.calls == [] and not plist_path(tmp_home).exists()


def test_uninstall_boots_out_and_removes_the_file(tmp_home, checkout):
    fake = FakeLaunchctl()
    agent.install(tmp_home, UV, checkout, fake, UID)
    agent.uninstall(tmp_home, fake, UID)
    assert not plist_path(tmp_home).exists() and not fake.loaded
    agent.uninstall(tmp_home, fake, UID)  # not loaded and no file: still fine


def test_status_says_loaded_or_not(tmp_home, checkout):
    fake = FakeLaunchctl()
    assert "not loaded" in agent.status(tmp_home, fake, UID)
    agent.install(tmp_home, UV, checkout, fake, UID)
    text = agent.status(tmp_home, fake, UID)
    assert "loaded" in text and "not loaded" not in text and str(plist_path(tmp_home)) in text
    assert fake.calls[-1] == ["launchctl", "print", TARGET]


def test_the_cli_goes_through_the_runner_and_the_temp_home(tmp_home, monkeypatch, capsys):
    fake = FakeLaunchctl()
    monkeypatch.setattr(agent, "run_command", fake)
    monkeypatch.setattr(agent.shutil, "which", lambda name: str(UV))
    cli.main(["agent", "install"])
    assert plist_path(tmp_home).exists() and fake.loaded
    cli.main(["agent", "status"])
    assert "loaded" in capsys.readouterr().out
    cli.main(["agent", "uninstall"])
    assert not plist_path(tmp_home).exists()
