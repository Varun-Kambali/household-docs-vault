"""The `vault` command.

vault                          print the version
vault run [--app]              the API and the worker on the configured address
vault process                  run the worker once over what is in Inbox and print counts
vault emergency-sheet --out P  write the printable emergency sheet
vault index --rebuild          index every filed document again for search
vault password [--app]         set or replace the household password (signs every phone out)
vault calendar connect|send|status|disconnect --app  reminders in a Google calendar
vault agent install|uninstall|status|restart  the launch agent that runs the app at login
vault dev-vault --from DIR     fill the synthetic Inbox from a dataset (development only)
vault openapi                  print the API description (the web app's types come from it)
"""

from __future__ import annotations

import argparse
import getpass
import json
import re
import sys
from collections import Counter
from datetime import date, datetime
from pathlib import Path
from typing import get_args

from household_vault import __version__
from household_vault.config import ConfigError, Settings, load_settings
from household_vault.db import ItemState
from household_vault.emergency import sheet_html
from household_vault.instance import AlreadyRunning, acquire
from household_vault.people import Household
from household_vault.safety import UnsafePathError, assert_safe_path, is_within
from household_vault.vaultroot import INBOX, VaultRoot

_SAFE_NAME = re.compile(r"[\w.\- ]+")


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="vault", description="Private document vault.")
    sub = parser.add_subparsers(dest="command")

    run = sub.add_parser("run", help="serve the app and run the worker")
    run.add_argument("--app", action="store_true", help="use the real vault from the app config")

    sub.add_parser("process", help="run the worker once over what is in Inbox")

    sheet = sub.add_parser("emergency-sheet", help="write the printable emergency sheet")
    sheet.add_argument("--out", required=True, type=Path)
    sheet.add_argument("--app", action="store_true", help="use the real vault from the app config")

    index = sub.add_parser("index", help="manage the search index")
    index.add_argument("--rebuild", action="store_true", required=True, help="index it all again")
    index.add_argument("--app", action="store_true", help="use the real vault from the app config")

    pw = sub.add_parser("password", help="set or replace the household password")
    pw.add_argument("--app", action="store_true", help="use the real vault from the app config")

    agent = sub.add_parser("agent", help="the launch agent that runs the app at login")
    agent.add_argument("action", choices=["install", "uninstall", "status", "restart"])

    push_cmd = sub.add_parser("push", help="manage push notifications")
    push_sub = push_cmd.add_subparsers(dest="push_action", required=True)
    push_test = push_sub.add_parser("test", help="send the current digest now")
    push_test.add_argument(
        "--app", action="store_true", help="use the real vault from the app config"
    )

    cal = sub.add_parser("calendar", help="reminders in a separate Google calendar")
    cal.add_argument("action", choices=["connect", "send", "status", "disconnect"])
    # Required: the sample vault must never reach a real Google account.
    cal.add_argument(
        "--app", action="store_true", required=True, help="use the real vault from the app config"
    )

    sub.add_parser("openapi", help="print the API description as JSON")

    dev = sub.add_parser("dev-vault", help="fill the synthetic Inbox from a dataset")
    dev.add_argument("--from", dest="source", required=True, type=Path)
    dev.add_argument("--split", default="val", choices=["train", "val", "test"])
    dev.add_argument("--limit", type=int, default=12)
    dev.add_argument("--app", action="store_true", help=argparse.SUPPRESS)
    return parser


def _fail(message: str) -> SystemExit:
    print(f"error: {message}", file=sys.stderr)
    return SystemExit(2)


def _settings(app: bool = False) -> Settings:
    try:
        return load_settings(app=app)
    except (ConfigError, UnsafePathError) as exc:
        raise _fail(str(exc)) from None


def _single_instance(settings: Settings) -> None:
    """Exit at once when another app process holds this database (see `instance`)."""
    try:
        acquire(settings.db_path)
    except AlreadyRunning as exc:
        raise _fail(str(exc)) from None


def console() -> None:
    """The `vault` entry point: the arguments come from the shell."""
    main(sys.argv[1:])


def main(argv: list[str] | None = None) -> None:
    """Run a command. With no argv (None) it acts as if no command was given and prints the
    version, so calling `main()` never reads the arguments of the process that imports it."""
    args = _parser().parse_args(argv or [])
    if args.command is None:
        print(f"household-docs-vault {__version__}")
    elif args.command == "run":
        _run(args.app)
    elif args.command == "process":
        _process()
    elif args.command == "emergency-sheet":
        _emergency_sheet(args.out, args.app)
    elif args.command == "index":
        _index(args.app)
    elif args.command == "password":
        _password(args.app)
    elif args.command == "agent":
        _agent(args.action)
    elif args.command == "push":
        if args.push_action == "test":
            _push_test(args.app)
    elif args.command == "calendar":
        _calendar(args.action)
    elif args.command == "openapi":
        _openapi()
    elif args.command == "dev-vault":
        _dev_vault(args.source, args.split, args.limit, args.app)


def _run(app: bool) -> None:
    import uvicorn

    from household_vault.api.app import create_app
    from household_vault.api.web import default_dist
    from household_vault.app_state import build_app_state
    from household_vault.logging_setup import add_console

    settings = _settings(app)
    _single_instance(settings)
    state = build_app_state(settings)
    api = create_app(state, web_dist=default_dist())
    add_console()
    # The access log is off: it would carry the id of every document the owner opens.
    uvicorn.run(api, host=settings.host, port=settings.port, access_log=False, log_config=None)


def _process() -> None:
    from household_vault.app_state import build_app_state

    # Run by hand over files that are already there, so nothing waits for a file to settle.
    settings = _settings().model_copy(update={"settle_seconds": 0.0})
    _single_instance(settings)
    state = build_app_state(settings)
    try:
        state.worker.sweep_staging()
        state.worker.start_up()
        state.worker.drain()
        counts = Counter(i.state for i in state.store.items(_ALL_STATES))
    finally:
        state.store.conn.close()
    if not counts:
        print("Nothing in Inbox.")
    for name, n in sorted(counts.items()):
        print(f"{name}: {n}")


_ALL_STATES = get_args(ItemState)


def _index(app: bool) -> None:
    from household_vault.db import Store, connect, migrate
    from household_vault.reading.ollama import ModelError, ModelUnavailable
    from household_vault.search.index import KeywordIndex
    from household_vault.search.vectors import VectorIndex, embedder_for

    settings = _settings(app)
    _single_instance(settings)
    conn = connect(settings.db_path, settings.vault_root)
    try:
        migrate(conn)
        store = Store(conn)
        count = KeywordIndex(store).rebuild()
        print(f"Indexed {count} documents.")
        embedder = embedder_for(settings)
        if embedder is None:
            print("No embedding model in this mode, so no vectors were made.")
            return
        try:
            VectorIndex(store, embedder).rebuild()
        except (ModelUnavailable, ModelError) as exc:
            print(f"error: the vectors were not made: {exc}", file=sys.stderr)
            raise SystemExit(1) from None
        total = conn.execute("select count(*) from vectors").fetchone()[0]
        print(f"Embedded {count} documents into {total} vectors.")
    finally:
        conn.close()


def _password(app: bool) -> None:
    """Ask twice, keep only the Argon2 hash, and sign every phone out. It does not take the
    one-app lock: the app keeps running and reads the new hash and the ended sessions at once."""
    from household_vault.access.password import MIN_LENGTH, PASSWORD_KEY, hash_password
    from household_vault.access.sessions import SessionStore
    from household_vault.db import Store, connect, migrate

    settings = _settings(app)
    first = getpass.getpass("New household password: ")
    if getpass.getpass("Again: ") != first:
        raise _fail("The two passwords do not match. Nothing was changed.")
    if len(first) < MIN_LENGTH:
        raise _fail(f"The password needs at least {MIN_LENGTH} characters. Nothing was changed.")
    conn = connect(settings.db_path, settings.vault_root)
    try:
        migrate(conn)
        store = Store(conn)
        store.set_setting(PASSWORD_KEY, hash_password(first))
        SessionStore(store, lambda: datetime.now().astimezone()).end_all()
    finally:
        conn.close()
    print("The household password is set. Every phone has to sign in again.")


def _agent(action: str) -> None:
    from household_vault import agent

    home = Path.home()
    try:
        if action == "install":
            checkout = agent.default_checkout()
            print(f"Running from the checkout at {checkout}")
            path = agent.install(home, agent.which_uv(), checkout)
            print(f"Installed {path}. The app now starts at login; logs: {agent.log_dir(home)}")
        elif action == "uninstall":
            agent.uninstall(home)
            print("Removed the launch agent.")
        elif action == "restart":
            agent.restart()
            print("Restarted the app.")
            checkout = agent.running_checkout(home)
            warning = agent.stale_build_warning(
                agent.web_build_time(checkout), agent.web_source_time(checkout)
            )
            if warning:
                print(warning)
        else:
            print(agent.status(home))
    except agent.AgentError as exc:
        raise _fail(str(exc)) from None


def _push_test(app: bool) -> None:
    from household_vault.access import tailnet
    from household_vault.db import Store, connect, migrate
    from household_vault.periods import local_today
    from household_vault.push.send import PushSender, send_test

    settings = _settings(app)
    ts_host = tailnet.configured_host(settings)
    conn = connect(settings.db_path, settings.vault_root)
    try:
        migrate(conn)

        def _now() -> datetime:
            return datetime.now().astimezone()

        store = Store(conn, _now)
        sender = PushSender(store, settings.push_key_path, settings.push_subject, clock=_now)
        results = send_test(store, sender, local_today(_now), ts_host=ts_host, now=_now())
    finally:
        conn.close()
    if not results:
        print("No devices have reminders turned on.")
        return
    for name, outcome in results:
        print(f"{name}: {outcome}")


def _calendar(action: str) -> None:
    from household_vault.gcal import command

    try:
        print(command.run(action, _settings(app=True)))
    except command.CommandError as exc:
        raise _fail(str(exc)) from None


def _openapi() -> None:
    """Print `app.openapi()`. Routes need an app state to be built, so one is made on empty
    folders that are removed again: this never opens the configured vault or database."""
    import tempfile

    from household_vault.api.app import create_app
    from household_vault.app_state import build_app_state

    with tempfile.TemporaryDirectory(prefix="vault-openapi-") as tmp:
        folder = Path(tmp)
        settings = Settings(
            mode="dev",
            vault_root=folder / "vault",
            db_path=folder / "vault.db",
            household_path=folder / "household.json",
            log_dir=folder / "logs",
            reader="stand-in",
        )
        state = build_app_state(settings)
        try:
            spec = create_app(state, start_worker=False, web_dist=folder / "none").openapi()
        finally:
            state.store.conn.close()
    print(json.dumps(spec, indent=2, sort_keys=True))


def _emergency_sheet(out: Path, app: bool) -> None:
    settings = _settings(app)
    try:
        target = assert_safe_path(out.expanduser().absolute())
    except UnsafePathError as exc:
        raise _fail(str(exc)) from None
    if is_within(target, settings.vault_root):
        raise _fail("write the sheet outside the vault folder, so Drive does not keep a copy")
    target.write_text(sheet_html(settings.vault_root, date.today()), encoding="utf-8")
    print(f"Wrote {target}")


def _dev_vault(source: Path, split: str, limit: int, app: bool) -> None:
    if app:
        raise _fail("dev-vault works only on the synthetic vault, never on the real one")
    settings = _settings()
    if settings.mode != "dev":
        raise _fail("dev-vault works only on the synthetic vault, never on the real one")
    try:
        folder = assert_safe_path(source.expanduser().absolute())
        manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
        household = Household.model_validate_json((folder / "household.json").read_text())
    except (UnsafePathError, OSError, ValueError) as exc:
        raise _fail(f"cannot read the dataset in {source}: {type(exc).__name__}") from None
    names = [
        name for doc in manifest["documents"] if doc["split"] == split for name in doc["files"]
    ][: max(limit, 0)]
    for name in names:
        if not _SAFE_NAME.fullmatch(name) or name in (".", "..") or ".." in name:
            raise _fail("the dataset lists a file name that is not a plain name")
    vault = VaultRoot.from_settings(settings)
    vault.mkdirs(INBOX)
    copied = 0
    for name in names:
        rel = f"{INBOX}/{name}"
        if vault.exists(rel):
            continue
        vault.write_atomic(rel, (folder / name).read_bytes())
        copied += 1
    settings.household_path.parent.mkdir(parents=True, exist_ok=True)
    assert_safe_path(settings.household_path).write_text(
        household.model_dump_json(indent=2) + "\n", encoding="utf-8"
    )
    print(f"Copied {copied} of {len(names)} {split} files into {INBOX}.")
