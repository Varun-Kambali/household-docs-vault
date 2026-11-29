"""The launch agent: a plist written under a temporary HOME and a fake launchctl."""

import plistlib
import stat
from pathlib import Path

import pytest

from household_vault import agent, cli

UV = Path("/opt/homebrew/bin/uv")
UID = 501
TARGET = f"gui/{UID}/local.household-docs-vault"


pytestmark = pytest.mark.usefixtures("no_real_commands")


class FakeLaunchctl:
    def __init__(self, loaded: bool = False, fail: str | None = None, flaky: int = 0) -> None:
        self.loaded, self.fail, self.flaky, self.calls = loaded, fail, flaky, []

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
            if self.flaky > 0:
                self.flaky -= 1
                return agent.Result(5, "Bootstrap failed: 5: Input/output error")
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
    sleeps: list[float] = []
    with pytest.raises(agent.AgentError, match="Bootstrap failed"):
        agent.install(tmp_home, UV, checkout, fake, UID, sleep=sleeps.append)
    assert [c[1] for c in fake.calls].count("bootstrap") == 3  # three tries, then give up
    assert len(sleeps) == 2


def test_install_retries_bootstrap_after_the_io_error_that_follows_bootout(tmp_home, checkout):
    fake = FakeLaunchctl(loaded=True, flaky=2)
    sleeps: list[float] = []
    agent.install(tmp_home, UV, checkout, fake, UID, sleep=sleeps.append)
    assert fake.loaded
    assert [c[1] for c in fake.calls].count("bootstrap") == 3
    assert len(sleeps) == 2 and all(0 < s <= 2 for s in sleeps)


def test_install_does_not_retry_other_bootstrap_errors(tmp_home, checkout):
    class Other(FakeLaunchctl):
        def __call__(self, argv):
            if argv[1] == "bootstrap":
                self.calls.append(argv)
                return agent.Result(78, "bad plist")
            return super().__call__(argv)

    fake = Other()
    sleeps: list[float] = []
    with pytest.raises(agent.AgentError, match="bad plist"):
        agent.install(tmp_home, UV, checkout, fake, UID, sleep=sleeps.append)
    assert [c[1] for c in fake.calls].count("bootstrap") == 1 and sleeps == []


def test_install_sets_the_log_folder_private_and_the_plist_readable(tmp_home, checkout):
    agent.install(tmp_home, UV, checkout, FakeLaunchctl(), UID)
    logs = tmp_home / "Library" / "Logs" / "household-docs-vault"
    assert stat.S_IMODE(logs.stat().st_mode) == 0o700
    assert stat.S_IMODE(plist_path(tmp_home).stat().st_mode) == 0o644


def test_install_refuses_a_checkout_inside_a_worktree(tmp_home, tmp_path):
    work = tmp_path / "repo" / ".worktrees" / "feat-x"
    work.mkdir(parents=True)
    (work / "pyproject.toml").write_text("[project]\nname='x'\n")
    fake = FakeLaunchctl()
    with pytest.raises(agent.AgentError, match="main checkout"):
        agent.install(tmp_home, UV, work, fake, UID)
    assert fake.calls == [] and not plist_path(tmp_home).exists()


def test_the_cli_prints_the_checkout_it_will_run_from(tmp_home, monkeypatch, capsys, checkout):
    monkeypatch.setattr(agent, "run_command", FakeLaunchctl())
    monkeypatch.setattr(agent.shutil, "which", lambda name: str(UV))
    monkeypatch.setattr(agent, "default_checkout", lambda: checkout)
    cli.main(["agent", "install"])
    assert str(checkout) in capsys.readouterr().out


def test_a_checkout_with_a_space_and_an_ampersand_round_trips(tmp_home, tmp_path):
    odd = tmp_path / "My Docs & <Files>"
    odd.mkdir()
    (odd / "pyproject.toml").write_text("[project]\nname='x'\n")
    agent.install(tmp_home, UV, odd, FakeLaunchctl(), UID)
    raw = plist_path(tmp_home).read_bytes()
    assert b"&amp;" in raw and b"&lt;Files&gt;" in raw
    data = plistlib.loads(raw)
    assert data["WorkingDirectory"] == str(odd)
    assert data["ProgramArguments"][3] == str(odd)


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


def test_the_cli_goes_through_the_runner_and_the_temp_home(tmp_home, monkeypatch, capsys, checkout):
    fake = FakeLaunchctl()
    monkeypatch.setattr(agent, "default_checkout", lambda: checkout)
    monkeypatch.setattr(agent, "run_command", fake)
    monkeypatch.setattr(agent.shutil, "which", lambda name: str(UV))
    cli.main(["agent", "install"])
    assert plist_path(tmp_home).exists() and fake.loaded
    cli.main(["agent", "status"])
    assert "loaded" in capsys.readouterr().out
    cli.main(["agent", "uninstall"])
    assert not plist_path(tmp_home).exists()
