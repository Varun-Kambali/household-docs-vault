"""`vault agent restart`: one `launchctl kickstart -k`, through the injected runner."""

import plistlib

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


@pytest.mark.parametrize(
    ("built", "newest_source", "warns"),
    [
        (None, 1000, True),  # no build at all
        (1000, 2000, True),  # a source file is newer than the build
        (3000, 2000, False),  # the build is newer than every source
        (2000, 2000, False),  # same second
        (1000, None, False),  # no source files found: nothing to compare
        (None, None, True),  # no build: warn even when no sources are found
    ],
)
def test_stale_build_warning(built, newest_source, warns):
    message = agent.stale_build_warning(built, newest_source)
    assert (message is not None) is warns
    if warns:
        assert "make web-build" in message


def _touch(path, when):
    import os

    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("x")
    os.utime(path, (when, when))


def test_build_time_is_the_index_mtime(tmp_path):
    assert agent.web_build_time(tmp_path) is None
    _touch(tmp_path / "web" / "dist" / "index.html", 5000)
    assert agent.web_build_time(tmp_path) == 5000


def test_source_time_is_the_newest_file_the_build_reads(tmp_path):
    web = tmp_path / "web"
    assert agent.web_source_time(tmp_path) is None
    _touch(web / "src" / "app" / "main.tsx", 100)
    _touch(web / "src" / "app" / "new.tsx", 400)
    _touch(web / "public" / "icon.svg", 300)
    _touch(web / "index.html", 200)
    assert agent.web_source_time(tmp_path) == 400
    for name, when in (("vite.config.ts", 500), ("package.json", 600), ("package-lock.json", 700)):
        _touch(web / name, when)
        assert agent.web_source_time(tmp_path) == when  # each one counts
    # a missing source path is skipped, never an error
    (web / "public" / "icon.svg").unlink()
    assert agent.web_source_time(tmp_path) == 700


def test_a_build_older_than_public_only_warns(tmp_path):
    web = tmp_path / "web"
    _touch(web / "src" / "a.ts", 100)
    _touch(web / "dist" / "index.html", 500)
    _touch(web / "public" / "favicon.svg", 900)
    message = agent.stale_build_warning(
        agent.web_build_time(tmp_path), agent.web_source_time(tmp_path)
    )
    assert message is not None


def test_node_modules_and_dist_do_not_count(tmp_path):
    web = tmp_path / "web"
    _touch(web / "src" / "a.ts", 100)
    _touch(web / "dist" / "index.html", 500)
    _touch(web / "dist" / "assets" / "app.js", 900)
    _touch(web / "node_modules" / "pkg" / "index.js", 900)
    assert agent.web_source_time(tmp_path) == 100
    assert (
        agent.stale_build_warning(agent.web_build_time(tmp_path), agent.web_source_time(tmp_path))
        is None
    )


def test_the_checkout_comes_from_the_plist(tmp_path):
    home, checkout = tmp_path / "home", tmp_path / "elsewhere"
    assert agent.running_checkout(home) == agent.default_checkout()  # no plist
    agent.plist_path(home).parent.mkdir(parents=True)
    agent.plist_path(home).write_bytes(plistlib.dumps({"Label": agent.LABEL}))
    assert agent.running_checkout(home) == agent.default_checkout()  # no such key
    agent.plist_path(home).write_bytes(plistlib.dumps({"WorkingDirectory": str(checkout)}))
    assert agent.running_checkout(home) == checkout
    unusable = {
        "not a plist": b"not a plist",
        "truncated xml": plistlib.dumps({"WorkingDirectory": str(checkout)})[:60],
        "an array at the top": plistlib.dumps(["a"], fmt=plistlib.FMT_BINARY),
        "a number": plistlib.dumps({"WorkingDirectory": 5}),
        "an empty string": plistlib.dumps({"WorkingDirectory": ""}),
    }
    for name, data in unusable.items():
        agent.plist_path(home).write_bytes(data)
        assert agent.running_checkout(home) == agent.default_checkout(), name


def _cli_with(monkeypatch, tmp_path, built, newest):
    run = Records()
    monkeypatch.setattr(agent, "run_command", run)
    monkeypatch.setattr(agent.Path, "home", lambda: tmp_path)
    seen = []
    monkeypatch.setattr(agent, "web_build_time", lambda checkout: seen.append(checkout) or built)
    monkeypatch.setattr(agent, "web_source_time", lambda checkout: newest)
    return run, seen


def test_the_cli_warns_about_a_stale_build_and_still_restarts(monkeypatch, tmp_path, capsys):
    run, seen = _cli_with(monkeypatch, tmp_path, 1000, 2000)
    cli.main(["agent", "restart"])
    out = capsys.readouterr().out
    assert run.calls[0][:3] == ["launchctl", "kickstart", "-k"]
    assert "Restarted" in out
    assert "make web-build" in out
    assert seen == [agent.default_checkout()]  # no plist in the temporary home


def test_the_cli_is_quiet_about_a_fresh_build(monkeypatch, tmp_path, capsys):
    _cli_with(monkeypatch, tmp_path, 3000, 2000)
    cli.main(["agent", "restart"])
    out = capsys.readouterr().out
    assert "Restarted" in out
    assert "make web-build" not in out
