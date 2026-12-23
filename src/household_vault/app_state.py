"""Everything the app needs at run time, built once and shared by the API, the worker and the
command line. One clock drives the store, the activity log, the worker and the secrets gate, so
a test can move time for all of them at once.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime

from household_vault.access import tailnet
from household_vault.access.links import CalendarLinks
from household_vault.access.sessions import SessionStore
from household_vault.access.throttle import FailedSignIns
from household_vault.actions import Actions
from household_vault.activity import Activity
from household_vault.agent import Runner
from household_vault.config import Settings
from household_vault.db import Store, connect, migrate
from household_vault.filing.filer import Filer
from household_vault.gcal.sync import GcalSync
from household_vault.household_book import HouseholdBook
from household_vault.intake.papers import PaperIntake
from household_vault.intake.staging import Staging
from household_vault.leakscan import install_log_redaction
from household_vault.people import Household
from household_vault.push.send import PushSender
from household_vault.reading import heic
from household_vault.reading.engines import Engines, make_engines
from household_vault.reading.ollama import OllamaClient
from household_vault.retype import Retypes
from household_vault.reveal import MacRevealer, Revealer
from household_vault.search.index import KeywordIndex
from household_vault.search.query import OllamaPromptReader, PromptReader
from household_vault.search.retrieve import Searcher
from household_vault.search.vectors import Embedder, VectorIndex, embedder_for
from household_vault.secrets.cards import CardIntake
from household_vault.secrets.gate import SecretsGate
from household_vault.vaultroot import (
    BACKUP,
    INBOX,
    LOGS,
    NEEDS_A_LOOK,
    RECORDS,
    VaultGone,
    VaultRoot,
)
from household_vault.worker import Worker

log = logging.getLogger(__name__)

_FOLDERS = (INBOX, NEEDS_A_LOOK, RECORDS, LOGS, BACKUP)


def _now() -> datetime:
    return datetime.now().astimezone()


@dataclass
class AppState:
    settings: Settings
    vault: VaultRoot
    store: Store
    activity: Activity
    household: Household
    engines: Engines
    filer: Filer
    gate: SecretsGate
    cards: CardIntake
    worker: Worker
    actions: Actions
    vectors: VectorIndex
    searcher: Searcher
    prompt_reader: PromptReader | None  # None: no model reads prompts (the reading is off)
    revealer: Revealer
    sessions: SessionStore
    links: CalendarLinks
    throttle: FailedSignIns
    tailnet_host: str | None  # this Mac's tailnet name; None: tailnet requests are refused
    serve: tailnet.ServeWatch  # the latest `tailscale serve` check; the worker refreshes it
    staging: Staging
    papers: PaperIntake
    clock: Callable[[], datetime]
    push_sender: PushSender
    gcal: GcalSync
    retypes: Retypes
    book: HouseholdBook


def build_app_state(
    settings: Settings,
    *,
    engines: Engines | None = None,
    embedder: Embedder | None = None,
    prompt_reader: PromptReader | None = None,
    revealer: Revealer | None = None,
    clock: Callable[[], datetime] | None = None,
    tailscale_runner: Runner | None = None,
) -> AppState:
    """Make the folders, open and migrate the database, load the household file and wire the
    parts. There is one secrets gate, shared by the actions and the card intake. Passing
    `engines` means no real models run, so the embedder and the prompt reader are then only the
    ones passed."""
    install_log_redaction()  # before anything can log
    now = clock or _now
    vault = VaultRoot.from_settings(settings)
    try:
        for rel in _FOLDERS:
            vault.mkdirs(rel)
    except VaultGone:
        # The vault folder is away (Drive not mounted). The worker waits for it to come back.
        log.warning("the vault folder is not there yet")
    conn = connect(settings.db_path, vault.root)
    migrate(conn)
    store = Store(conn, now)
    household = store.household()
    chosen = engines or make_engines(settings)
    if embedder is None and engines is None:
        embedder = embedder_for(settings)
    if prompt_reader is None and engines is None and settings.reader == "mac":
        prompt_reader = OllamaPromptReader(
            OllamaClient(settings.ollama_url, timeout_s=60.0), settings.query_model
        )
    vectors = VectorIndex(store, embedder)
    searcher = Searcher(store, KeywordIndex(store), vectors)
    activity = Activity(store, vault, now)
    filer = Filer(vault, store, activity, household, now)
    gate = SecretsGate(vault, lambda: now().timestamp())
    cards = CardIntake(gate, vault, filer, activity, store, chosen, household)
    ts_cli = tailnet.find_tailscale(settings.tailscale_cli)
    serve_run = tailscale_runner or tailnet.run_tailscale
    serve = tailnet.ServeWatch(serve_run, settings.port, ts_cli)
    # The real command runs only for the real reader or a given runner, as for the host lookup.
    watching = tailscale_runner is not None or settings.reader == "mac"
    watch = serve if watching else None
    staging = Staging.from_settings(settings)
    heic.set_workdir(staging.root)
    ts_host = settings.ts_host.strip().rstrip(".").lower() if settings.ts_host else None
    if ts_host is None and (tailscale_runner is not None or settings.reader == "mac"):
        # Looked up once, now. The real command runs only for the real reader or a given runner.
        ts_host = tailnet.tailnet_host(tailscale_runner or tailnet.run_tailscale, ts_cli)
    push_sender = PushSender(store, settings.push_key_path, settings.push_subject, clock=now)
    gcal = GcalSync(store, household, settings.gcal_path, clock=now, link_host=ts_host)
    worker = Worker(
        settings,
        vault,
        store,
        activity,
        chosen,
        filer,
        cards,
        now,
        vectors,
        watch,
        staging,
        push_sender=push_sender,
        ts_host=ts_host,
        gcal=gcal if settings.reader == "mac" else None,  # sample papers never leave the Mac
    )
    actions = Actions(worker, filer, store, activity, household, gate)
    book = HouseholdBook(filer, store, household, settings.household_path, now)
    book.read_file()
    activity.backfill_csv()  # rows a failed CSV write left behind reach the vault log
    papers = PaperIntake(store, staging, now, activity)
    return AppState(
        settings,
        vault,
        store,
        activity,
        household,
        chosen,
        filer,
        gate,
        cards,
        worker,
        actions,
        vectors,
        searcher,
        prompt_reader,
        revealer or MacRevealer(),
        SessionStore(store, now),
        CalendarLinks(store, now),
        FailedSignIns(now),
        ts_host,
        serve,
        staging,
        papers,
        now,
        push_sender,
        gcal,
        Retypes(worker, filer, store, household),
        book,
    )
