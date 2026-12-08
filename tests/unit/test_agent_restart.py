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
