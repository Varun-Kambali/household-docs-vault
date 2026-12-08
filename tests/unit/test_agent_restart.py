"""`vault agent restart`: one `launchctl kickstart -k`, through the injected runner."""

import pytest

from household_vault import agent, cli

pytestmark = pytest.mark.usefixtures("no_real_commands")

UID = 501
TARGET = f"gui/{UID}/local.household-docs-vault"


class Records:
    def __init__(self, code: int = 0, output: str = "") -> None:
        self.calls, self.result = [], agent.Result(code, output)

    def __call__(self, argv: list[str]) -> agent.Result:
        self.calls.append(argv)
        return self.result


def test_restart_kickstarts_the_agent():
    run = Records()
    agent.restart(run, UID)
    assert run.calls == [["launchctl", "kickstart", "-k", TARGET]]


def test_restart_says_so_when_the_agent_is_not_installed():
    run = Records(113, "Could not find service")
    with pytest.raises(agent.AgentError, match="vault agent install"):
        agent.restart(run, UID)


def test_the_cli_restarts_through_the_runner(monkeypatch, capsys):
    run = Records()
    monkeypatch.setattr(agent, "run_command", run)
    cli.main(["agent", "restart"])
    assert run.calls[0][:3] == ["launchctl", "kickstart", "-k"]
    assert "Restarted" in capsys.readouterr().out


HOUR = 3600


@pytest.mark.parametrize(
    ("built", "committed", "warns"),
    [
        (None, 1000, True),  # no build at all
        (1000, 2000, True),  # built before the latest change to web/
        (3000, 2000, False),  # built after it
        (2000, 2000, False),  # same second
        (1000, None, False),  # git unavailable, or not a checkout
        (None, None, False),
    ],
)
def test_stale_build_warning(built, committed, warns):
    message = agent.stale_build_warning(built, committed)
    assert (message is not None) is warns
    if warns:
        assert "make web-build" in message


def test_commit_time_reads_git_through_the_runner(tmp_path):
    run = Records(0, "1765000000\n")
    assert agent.web_commit_time(run, tmp_path) == 1765000000
    assert run.calls == [["git", "-C", str(tmp_path), "log", "-1", "--format=%ct", "--", "web"]]
    assert agent.web_commit_time(Records(128, "fatal: not a git repository"), tmp_path) is None
    assert agent.web_commit_time(Records(0, ""), tmp_path) is None

    def missing(argv):
        raise FileNotFoundError

    assert agent.web_commit_time(missing, tmp_path) is None


def test_build_time_is_the_index_mtime(tmp_path):
    assert agent.web_build_time(tmp_path) is None
    (tmp_path / "web" / "dist").mkdir(parents=True)
    index = tmp_path / "web" / "dist" / "index.html"
    index.write_text("x")
    import os

    os.utime(index, (5000, 5000))
    assert agent.web_build_time(tmp_path) == 5000


def test_the_cli_warns_about_a_stale_build_and_still_restarts(monkeypatch, capsys):
    run = Records()
    monkeypatch.setattr(agent, "run_command", run)
    monkeypatch.setattr(agent, "web_build_time", lambda checkout: 1000)
    monkeypatch.setattr(agent, "web_commit_time", lambda runner, checkout: 2000)
    cli.main(["agent", "restart"])
    out = capsys.readouterr().out
    assert run.calls[0][:3] == ["launchctl", "kickstart", "-k"]
    assert "Restarted" in out
    assert "make web-build" in out


def test_the_cli_is_quiet_about_a_fresh_build(monkeypatch, capsys):
    run = Records()
    monkeypatch.setattr(agent, "run_command", run)
    monkeypatch.setattr(agent, "web_build_time", lambda checkout: 3000)
    monkeypatch.setattr(agent, "web_commit_time", lambda runner, checkout: 2000)
    cli.main(["agent", "restart"])
    out = capsys.readouterr().out
    assert "Restarted" in out
    assert "make web-build" not in out
