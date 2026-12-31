"""The SQLite store: items, documents, people, page text, the job queue and the activity rows.

The database file lives outside the vault (ADR 0006), so a sync client never copies a live
database. It holds fields and line text, never a secret. Times are stored as ISO text with their
offset; job times are normalised to UTC so they compare as text.
"""

import functools
import json
import logging
import re
import sqlite3
import threading
from collections.abc import Callable, Collection, Iterator, Sequence
from contextlib import AbstractContextManager, contextmanager, suppress
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any, Literal, cast

from household_vault.config import ConfigError
from household_vault.doctypes import DocType
from household_vault.people import Household
from household_vault.reading.lines import PageText
from household_vault.reasons import Reason
from household_vault.safety import is_within

SCHEMA_VERSION = 13

ItemState = Literal[
    "queued",
    "reading",
    "filing",
    "filed_pending_clear",
    "filed",
    "undoing",
    "removing",
    "moving",
    "asked",
    "held",
    "waiting_secrets",
    "gone",
    "discarded",
]
JobKind = Literal["process", "refile", "embed", "summary", "retype", "relocate", "hear", "draft"]
RetypeState = Literal["reading", "ready", "locked", "failed"]
# Jobs that are not a paper on its way in: they are left out of the Inbox progress.
QUIET_JOBS = "('embed', 'summary', 'retype', 'relocate', 'hear', 'draft')"
Origin = Literal["inbox", "upload"]

CARD_MARK = "was_card"  # in an item's overrides: it has been read as a card front

_SCHEMA = """
create table people (id text primary key, name text not null default '');
create table items (
    id integer primary key autoincrement,
    sha256 text not null,
    original_name text not null,
    origin text not null check (origin in ('inbox', 'upload')),
    rel_path text,
    target text,
    pending text,
    kind text,
    state text not null,
    reasons text not null default '[]',
    question text,
    reading text,
    overrides text not null default '{}',
    document_id text,
    created_at text not null,
    updated_at text not null
);
create index items_state on items (state);
create index items_sha on items (sha256);
create index items_path on items (rel_path);
create table documents (
    id text primary key,
    item_id integer not null references items (id),
    doc_type text not null,
    owner text not null references people (id),
    area text not null,
    rel_path text not null,
    sha256 text not null,
    doc_date text not null,
    date_source text not null check (date_source in ('document', 'received')),
    description text not null,
    fields text not null,
    issues text not null,
    secret_ref text,
    created_at text not null
);
create index documents_sha on documents (sha256);
create index documents_type on documents (doc_type);
create table document_people (
    document_id text not null references documents (id) on delete cascade,
    person_id text not null references people (id),
    role text not null check (role in ('owner', 'linked')),
    primary key (document_id, person_id)
);
create table pages (
    document_id text not null references documents (id) on delete cascade,
    page integer not null,
    width integer not null,
    height integer not null,
    primary key (document_id, page)
);
create table lines (
    document_id text not null references documents (id) on delete cascade,
    page integer not null,
    idx integer not null,
    text text not null,
    box text not null,
    confidence real,
    primary key (document_id, page, idx)
);
create table jobs (
    id integer primary key autoincrement,
    item_id integer not null references items (id),
    kind text not null,
    state text not null,
    attempts integer not null default 0,
    not_before text,
    created_at text not null
);
create index jobs_state on jobs (state, id);
create table activity (
    id integer primary key autoincrement,
    csv_pending integer not null default 0,
    time text not null,
    item_id integer,
    step text not null,
    outcome text not null,
    file text,
    detail text not null
);
create table meta (key text primary key, value text not null);
"""


_SCHEMA_2 = """
create virtual table search_text using fts5(
    document_id unindexed, page unindexed, idx unindexed, kind unindexed, field unindexed,
    text, tokenize = 'unicode61 remove_diacritics 2'
);
create table vectors (
    id integer primary key,
    document_id text not null references documents (id) on delete cascade,
    page integer,
    first integer,
    last integer,
    model text not null,
    dims integer not null,
    vec blob not null
);
"""

_SCHEMA_3 = """
create table notes (
    document_id text primary key references documents (id) on delete cascade,
    paper text not null default '',
    login text not null default '',
    updated_at text not null
);
create table reminder_state (
    key text primary key,
    state text not null check (state in ('done', 'snoozed')),
    until text,
    at text not null
);
create table custom_reminders (
    id integer primary key,
    document_id text not null references documents (id) on delete cascade,
    due text not null,
    title text not null,
    created_at text not null
);
create table settings (key text primary key, value text not null);
"""

# Schema 4: the phones that have signed in and their sessions. A session id is stored only as a
# hash, so the database never holds a value that could be used as a cookie.
_SCHEMA_4 = """
create table devices (
    id text primary key,
    name text not null,
    platform text not null check (platform in ('android', 'iphone', 'mac', 'other')),
    created_at text not null,
    last_used_at text not null
);
create table sessions (
    id_hash text primary key,
    device_id text not null references devices (id) on delete cascade,
    login text,
    created_at text not null,
    expires_at text not null
);
create index sessions_by_device on sessions (device_id);
"""

# Schema 5: staged and received app uploads, keyed by the client's UUID for idempotency.
_SCHEMA_5 = """
create table uploads (
    client_id text primary key,
    item_id integer not null references items (id),
    device_id text not null,
    staged text,
    pages integer not null,
    created_at text not null
);
create index uploads_by_item on uploads (item_id);
"""

# Schema 6: card secret reveals logged per device (never holds a secret value).
_SCHEMA_6 = """
create table reveal_log (
    id integer primary key,
    document_id text not null,
    device_id text not null,
    at text not null
);
create index reveal_log_by_device on reveal_log (device_id, id);
"""

# Schema 7: private calendar subscription links per device.
_SCHEMA_7 = """
create table calendar_links (
    token_hash text primary key,
    device_id text not null,
    device_name text not null,
    login text,
    kind text not null check (kind in ('feed', 'alarm-test')),
    created_at text not null,
    revoked_at text
);
create index calendar_links_by_device on calendar_links (device_id, created_at);
"""

# Schema 8: Web Push subscriptions per signed-in device.
_SCHEMA_8 = """
create table push_subscriptions (
    device_id text primary key,
    endpoint text not null,
    keys text not null,
    created_at text not null
);
"""

# Schema 9: what a person typed on a paper that was undone, kept by the paper's content until it
# is filed again (typed.py).
_SCHEMA_9 = """
create table kept_typing (
    sha256 text not null,
    from_doc text not null,
    typed text not null,
    kept_at text not null,
    primary key (sha256, from_doc)
);
"""
# Schema 10: a filed paper read again as another type, waiting to be confirmed, and the types
# that were corrected.
_SCHEMA_10 = """
create table retypes (
    document_id text primary key references documents(id) on delete cascade,
    sha256 text not null,
    doc_type text not null,
    state text not null,
    reading text,
    problem text,
    asked_at text not null
);
create table type_corrections (
    id integer primary key autoincrement,
    item_id integer not null references items (id),
    was text not null,
    now text not null,
    at text not null
);
"""
# Schema 11: filed papers that still have to move because their person was renamed (no owner
# here: it keeps the one it has) or because they were given to someone else.
_SCHEMA_11 = """
create table moves (
    document_id text primary key references documents(id) on delete cascade,
    owner text references people(id),
    asked_at text not null
);
"""
# Schema 12: whose phone each one is, as its person said; who sent a paper; and who did each thing
# in the activity log, by the names they had then.
_SCHEMA_12 = """
alter table devices add column person text;
alter table items add column sent_person text;
alter table items add column sent_device text;
update items set sent_device =
    (select device_id from uploads where item_id = items.id limit 1);
alter table activity add column by_name text;
alter table activity add column by_device text;
"""
# Schema 13: a doctor's visit for each filed recording, and what was heard of it (visits/store.py).
# A visit's owner and day are those of its recording; its own columns are filled only when the
# recording goes. The sentences are read by no search.
_SCHEMA_13 = """
create table visits (
    id integer primary key autoincrement,
    recording text unique references documents (id) on delete set null,
    owner text references people (id),
    day text,
    day_known integer not null default 0,
    state text not null,
    trouble text,
    listener_ended integer not null default 0,
    draft text not null default '{}',
    answers text not null default '{}',
    noisy integer not null default 0,
    left_out text not null default '[]',
    prescription text references documents (id) on delete set null,
    note text references documents (id) on delete set null,
    confirmed_by text,
    confirmed_at text
);
create table sentences (
    visit_id integer not null references visits (id) on delete cascade,
    idx integer not null,
    starts real not null,
    ends real not null,
    text text not null,
    heard integer not null,
    primary key (visit_id, idx)
);
"""
_OLD_FOLDERS = "old_folders"
log = logging.getLogger(__name__)


def connect(path: Path, vault_root: Path) -> sqlite3.Connection:
    """Open (and create) the database. A path inside the vault is refused."""
    if is_within(path, vault_root):
        raise ConfigError(f"the database must live outside the vault, not at {path}")
    resolved = path.expanduser().resolve()
    resolved.parent.mkdir(parents=True, exist_ok=True)
    # The worker thread and the API threads share one Store; the Store's lock serialises them.
    conn = sqlite3.connect(resolved, isolation_level=None, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("pragma journal_mode = wal")
    conn.execute("pragma foreign_keys = on")
    conn.execute("pragma busy_timeout = 5000")
    # A removed paper's words are overwritten, not left in the file's free pages.
    conn.execute("pragma secure_delete = on")
    return conn


def migrate(conn: sqlite3.Connection) -> int:
    """Create the tables on a new database, upgrade an older one, return the version."""
    has_meta = conn.execute("select 1 from sqlite_master where name = 'meta'").fetchone()
    if has_meta is None:
        version_row = f"insert into meta values ('schema_version', '{SCHEMA_VERSION}');"
        try:
            conn.executescript(
                "begin;"
                + _SCHEMA
                + _SCHEMA_2
                + _SCHEMA_3
                + _SCHEMA_4
                + _SCHEMA_5
                + _SCHEMA_6
                + _SCHEMA_7
                + _SCHEMA_8
                + _SCHEMA_9
                + _SCHEMA_10
                + _SCHEMA_11
                + _SCHEMA_12
                + _SCHEMA_13
                + version_row
                + "commit;"
            )
        except BaseException:
            if conn.in_transaction:
                conn.execute("rollback")
            raise
    # An owner of "home" is a household-wide document, so it needs a people row for the key.
    conn.execute("insert or ignore into people (id, name) values ('home', 'Home')")
    version = int(conn.execute("select value from meta where key = 'schema_version'").fetchone()[0])
    if version == 1:
        _upgrade_1_to_2(conn)
        version = 2
    if version == 2:
        _upgrade_2_to_3(conn)
        version = 3
    if version == 3:
        _upgrade_3_to_4(conn)
        version = 4
    if version == 4:
        _upgrade_4_to_5(conn)
        version = 5
    if version == 5:
        _upgrade_5_to_6(conn)
        version = 6
    if version == 6:
        _upgrade_6_to_7(conn)
        version = 7
    if version == 7:
        _upgrade_7_to_8(conn)
        version = 8
    if version == 8:
        _upgrade_8_to_9(conn)
        version = 9
    if version == 9:
        _upgrade_9_to_10(conn)
        version = 10
    if version == 10:
        _upgrade_10_to_11(conn)
        version = 11
    if version == 11:
        _upgrade_11_to_12(conn)
        version = 12
    if version == 12:
        _upgrade_12_to_13(conn)
        version = 13
    if version != SCHEMA_VERSION:
        raise ConfigError(f"the database has schema {version}; this app writes {SCHEMA_VERSION}")
    # The same for the search index, which otherwise keeps the words of a deleted row.
    if not conn.execute("select 1 from search_text_config where k = 'secure-delete'").fetchone():
        conn.execute("insert into search_text (search_text, rank) values ('secure-delete', 1)")
    return version


def _upgrade_1_to_2(conn: sqlite3.Connection) -> None:
    """Add the search tables and index the documents already filed, all or nothing."""
    from household_vault.search.index import KeywordIndex

    store = Store(conn)
    with store.transaction():
        for statement in _SCHEMA_2.split(";\n"):
            if statement.strip():
                conn.execute(statement)
        KeywordIndex(store).rebuild()
        conn.execute("update meta set value = '2' where key = 'schema_version'")


def _upgrade_2_to_3(conn: sqlite3.Connection) -> None:
    """Add the notes, reminder state, custom reminder and settings tables, all or nothing."""
    store = Store(conn)
    with store.transaction():
        for statement in _SCHEMA_3.split(";\n"):
            if statement.strip():
                conn.execute(statement)
        conn.execute("update meta set value = '3' where key = 'schema_version'")


def _upgrade_3_to_4(conn: sqlite3.Connection) -> None:
    """Add the devices and sessions tables, all or nothing."""
    store = Store(conn)
    with store.transaction():
        for statement in _SCHEMA_4.split(";\n"):
            if statement.strip():
                conn.execute(statement)
        conn.execute("update meta set value = '4' where key = 'schema_version'")


def _upgrade_4_to_5(conn: sqlite3.Connection) -> None:
    """Add the uploads table, all or nothing."""
    store = Store(conn)
    with store.transaction():
        for statement in _SCHEMA_5.split(";\n"):
            if statement.strip():
                conn.execute(statement)
        conn.execute("update meta set value = '5' where key = 'schema_version'")


def _upgrade_5_to_6(conn: sqlite3.Connection) -> None:
    """Add the reveal_log table, all or nothing."""
    store = Store(conn)
    with store.transaction():
        for statement in _SCHEMA_6.split(";\n"):
            if statement.strip():
                conn.execute(statement)
        conn.execute("update meta set value = '6' where key = 'schema_version'")


def _upgrade_6_to_7(conn: sqlite3.Connection) -> None:
    """Add the calendar_links table, all or nothing."""
    store = Store(conn)
    with store.transaction():
        for statement in _SCHEMA_7.split(";\n"):
            if statement.strip():
                conn.execute(statement)
        conn.execute("update meta set value = '7' where key = 'schema_version'")


def _upgrade_7_to_8(conn: sqlite3.Connection) -> None:
    """Add the push_subscriptions table, all or nothing."""
    store = Store(conn)
    with store.transaction():
        for statement in _SCHEMA_8.split(";\n"):
            if statement.strip():
                conn.execute(statement)
        conn.execute("update meta set value = '8' where key = 'schema_version'")


def _upgrade_8_to_9(conn: sqlite3.Connection) -> None:
    """Add the kept_typing table, all or nothing."""
    store = Store(conn)
    with store.transaction():
        for statement in _SCHEMA_9.split(";\n"):
            if statement.strip():
                conn.execute(statement)
        conn.execute("update meta set value = '9' where key = 'schema_version'")


def _upgrade_9_to_10(conn: sqlite3.Connection) -> None:
    """Add the retypes and type_corrections tables, all or nothing."""
    store = Store(conn)
    with store.transaction():
        for statement in _SCHEMA_10.split(";\n"):
            if statement.strip():
                conn.execute(statement)
        conn.execute("update meta set value = '10' where key = 'schema_version'")


def _upgrade_10_to_11(conn: sqlite3.Connection) -> None:
    """Add the moves table, all or nothing."""
    store = Store(conn)
    with store.transaction():
        for statement in _SCHEMA_11.split(";\n"):
            if statement.strip():
                conn.execute(statement)
        conn.execute("update meta set value = '11' where key = 'schema_version'")


def _upgrade_11_to_12(conn: sqlite3.Connection) -> None:
    """Add who is asking to the devices, the papers and the activity log, all or nothing."""
    store = Store(conn)
    with store.transaction():
        for statement in _SCHEMA_12.split(";\n"):
            if statement.strip():
                conn.execute(statement)
        conn.execute("update meta set value = '12' where key = 'schema_version'")


def _upgrade_12_to_13(conn: sqlite3.Connection) -> None:
    """Add the visits and sentences tables, all or nothing."""
    store = Store(conn)
    with store.transaction():
        for statement in _SCHEMA_13.split(";\n"):
            if statement.strip():
                conn.execute(statement)
        conn.execute("update meta set value = '13' where key = 'schema_version'")


class StateChanged(Exception):
    """An item was not in any of the states the caller expected, so nothing was changed."""


@dataclass(frozen=True)
class Item:
    id: int
    sha256: str
    original_name: str
    origin: Origin
    rel_path: str | None
    target: str | None
    pending: dict[str, Any] | None
    kind: str | None
    state: ItemState
    reasons: list[Reason]
    question: dict[str, Any] | None
    reading: dict[str, Any] | None
    overrides: dict[str, Any]
    document_id: str | None
    created_at: datetime
    updated_at: datetime
    sent_person: str | None = None  # whose phone sent it, when it had said
    sent_device: str | None = None  # the phone that sent it; None from the Mac and from Drive


@dataclass(frozen=True)
class DocumentRow:
    id: str
    item_id: int
    doc_type: DocType
    owner: str
    area: str
    rel_path: str
    sha256: str
    doc_date: date
    date_source: Literal["document", "received"]
    description: str
    fields: dict[str, Any] = field(default_factory=dict)
    issues: dict[str, Any] = field(default_factory=dict)
    secret_ref: str | None = None
    created_at: datetime = field(default_factory=lambda: datetime.now().astimezone())


@dataclass(frozen=True)
class StoredLine:
    """One stored (masked) line of a filed document."""

    page: int
    idx: int
    text: str
    bbox: tuple[float, float, float, float]


@dataclass(frozen=True)
class Notes:
    """Where the paper original is kept and a login hint: plain text, never a secret."""

    paper: str = ""
    login: str = ""
    updated_at: datetime | None = None


ReminderMark = Literal["done", "snoozed"]


@dataclass(frozen=True)
class ReminderState:
    state: ReminderMark
    until: date | None
    at: datetime


@dataclass(frozen=True)
class CustomReminder:
    id: int
    document_id: str
    due: date
    title: str
    created_at: datetime


@dataclass(frozen=True)
class Retype:
    """A filed paper that is being read again as another type, or was and waits to be confirmed."""

    document_id: str
    sha256: str
    doc_type: DocType
    state: RetypeState
    reading: dict[str, Any] | None
    problem: str | None
    asked_at: datetime


@dataclass(frozen=True)
class Job:
    id: int
    item_id: int
    kind: JobKind
    state: str
    attempts: int
    not_before: datetime | None


@dataclass(frozen=True)
class RevealEntry:
    """One recorded card reveal on a device; never holds a secret value."""

    document_id: str
    title: str
    at: datetime


_ITEM_COLUMNS = frozenset(
    {
        "sha256",
        "original_name",
        "origin",
        "rel_path",
        "target",
        "pending",
        "kind",
        "state",
        "reasons",
        "question",
        "reading",
        "overrides",
        "document_id",
        "sent_person",
        "sent_device",
    }
)
_JSON_COLUMNS = frozenset({"pending", "reasons", "question", "reading", "overrides"})


def _dump(value: Any) -> str | None:
    return None if value is None else json.dumps(value, ensure_ascii=False, default=str)


def _load(text: str | None) -> Any:
    return None if text is None else json.loads(text)


def _utc(t: datetime) -> str:
    """A fixed-width UTC text, so two job times compare correctly as text."""
    return t.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.%f")


def _from_utc(text: str | None) -> datetime | None:
    if text is None:
        return None
    return datetime.fromisoformat(text).replace(tzinfo=UTC).astimezone()


def _now() -> datetime:
    return datetime.now().astimezone()


def _reasons(values: list[str]) -> list[Reason]:
    """The stored reasons this version knows; one it does not know is dropped and logged."""
    known: list[Reason] = []
    for value in values:
        try:
            known.append(Reason(value))
        except ValueError:
            log.warning("dropping an unknown reason on an item: %r", value)
    return known


def _item(r: sqlite3.Row) -> Item:
    return Item(
        id=r["id"],
        sha256=r["sha256"],
        original_name=r["original_name"],
        origin=r["origin"],
        rel_path=r["rel_path"],
        target=r["target"],
        pending=_load(r["pending"]),
        kind=r["kind"],
        state=r["state"],
        reasons=_reasons(_load(r["reasons"])),
        question=_load(r["question"]),
        reading=_load(r["reading"]),
        overrides=_load(r["overrides"]),
        document_id=r["document_id"],
        created_at=datetime.fromisoformat(r["created_at"]),
        updated_at=datetime.fromisoformat(r["updated_at"]),
        sent_person=r["sent_person"],
        sent_device=r["sent_device"],
    )


def _document(r: sqlite3.Row) -> DocumentRow:
    return DocumentRow(
        id=r["id"],
        item_id=r["item_id"],
        doc_type=DocType(r["doc_type"]),
        owner=r["owner"],
        area=r["area"],
        rel_path=r["rel_path"],
        sha256=r["sha256"],
        doc_date=date.fromisoformat(r["doc_date"]),
        date_source=r["date_source"],
        description=r["description"],
        fields=_load(r["fields"]),
        issues=_load(r["issues"]),
        secret_ref=r["secret_ref"],
        created_at=datetime.fromisoformat(r["created_at"]),
    )


def _job(r: sqlite3.Row) -> Job:
    return Job(
        id=r["id"],
        item_id=r["item_id"],
        kind=r["kind"],
        state=r["state"],
        attempts=r["attempts"],
        not_before=_from_utc(r["not_before"]),
    )


def _marks(values: Collection[Any]) -> str:
    return ",".join("?" * len(values))


def _locked[F: Callable[..., Any]](fn: F) -> F:
    """Run a Store method while holding the Store's lock."""

    @functools.wraps(fn)
    def wrapper(self: "Store", *args: Any, **kwargs: Any) -> Any:
        with self.lock:
            return fn(self, *args, **kwargs)

    return cast(F, wrapper)


class Store:
    """Every read and write the app makes. One Store per thread: a connection is not shared."""

    def __init__(
        self, conn: sqlite3.Connection, clock: Callable[[], datetime] | None = None
    ) -> None:
        self.conn = conn
        self._clock = clock or _now
        self.lock = threading.RLock()
        self._depth = 0
        self._words_removed = False  # and still in the write-ahead log
        # Counts every change to the stored vectors that this Store makes, so a vector index
        # holding them in memory knows to load them again.
        self.vectors_epoch = 0

    def now(self) -> datetime:
        """The clock every row is stamped from."""
        return self._clock()

    @property
    def in_transaction(self) -> bool:
        """True while the calling thread is inside `transaction()`."""
        with self.lock:
            return self._depth > 0

    def transaction(self) -> AbstractContextManager[None]:
        return self._transaction()

    @contextmanager
    def _transaction(self) -> Iterator[None]:
        """All or nothing. A transaction inside another one joins it."""
        with self.lock:
            yield from self._transaction_locked()
            if self._words_removed and not self._depth:
                self.empty_log()

    @_locked
    def words_removed(self) -> None:
        """What a transaction is taking out must not stay in the log: it is emptied after it."""
        self._words_removed = True

    @_locked
    def empty_log(self) -> None:
        """Write the write-ahead log back into the database and cut it to nothing: until then it
        holds the words of what has just been removed. Skipped while another reader is on the
        database; the nightly copy asks again."""
        (timeout,) = self.conn.execute("pragma busy_timeout").fetchone()
        self.conn.execute("pragma busy_timeout = 0")  # a removal does not wait for this
        try:
            with suppress(sqlite3.OperationalError):
                busy = self.conn.execute("pragma wal_checkpoint(truncate)").fetchone()[0]
                self._words_removed = bool(busy)
        finally:
            self.conn.execute(f"pragma busy_timeout = {int(timeout)}")

    def _transaction_locked(self) -> Iterator[None]:
        if self._depth:
            self._depth += 1
            try:
                yield
            finally:
                self._depth -= 1
            return
        self.conn.execute("begin immediate")
        self._depth = 1
        try:
            yield
        except BaseException:
            self.conn.execute("rollback")
            raise
        else:
            self.conn.execute("commit")
        finally:
            self._depth = 0

    # -- items ---------------------------------------------------------------------------------

    @_locked
    def add_item(
        self,
        sha256: str,
        name: str,
        rel_path: str | None,
        now: datetime,
        origin: Origin = "inbox",
    ) -> Item:
        stamp = now.astimezone().isoformat()
        cur = self.conn.execute(
            "insert into items (sha256, original_name, origin, rel_path, state, created_at,"
            " updated_at) values (?, ?, ?, ?, 'queued', ?, ?)",
            (sha256, name, origin, rel_path, stamp, stamp),
        )
        assert cur.lastrowid is not None
        return self.item(cur.lastrowid)

    @_locked
    def item(self, item_id: int) -> Item:
        r = self.conn.execute("select * from items where id = ?", (item_id,)).fetchone()
        if r is None:
            raise KeyError(item_id)
        return _item(r)

    @_locked
    def update_item(self, item_id: int, **changes: Any) -> Item:
        unknown = set(changes) - _ITEM_COLUMNS
        if unknown:
            raise KeyError(f"not an item field: {sorted(unknown)}")
        # Being a card is sticky: once a reading comes back as a card front, the item keeps a
        # marker in its overrides that no later answer or re-read can clear.
        current = self.item(item_id)
        new_reading = changes.get("reading")
        marked = (
            current.overrides.get(CARD_MARK)
            or (changes.get("overrides") or {}).get(CARD_MARK)
            or (isinstance(new_reading, dict) and new_reading.get("doc_type") == "card_front")
        )
        if marked:
            changes["overrides"] = {
                **(changes.get("overrides", current.overrides)),
                CARD_MARK: True,
            }
        sets, args = [], []
        for name, value in changes.items():
            if name == "reasons":
                value = [Reason(x).value for x in value]
            sets.append(f"{name} = ?")
            args.append(_dump(value) if name in _JSON_COLUMNS else value)
        sets.append("updated_at = ?")
        args.append(self._clock().astimezone().isoformat())
        cur = self.conn.execute(
            f"update items set {', '.join(sets)} where id = ?",
            (*args, item_id),
        )
        if cur.rowcount == 0:
            raise KeyError(item_id)
        return self.item(item_id)

    @_locked
    def update_item_if(
        self, item_id: int, from_states: Collection[ItemState], **changes: Any
    ) -> Item:
        """`update_item`, but only while the item is in one of `from_states`; else `StateChanged`.
        The check and the change are one step, so another thread cannot slip in between."""
        if not from_states:
            raise StateChanged(f"item {item_id}: no state allows this")
        with self.transaction():
            if self.item(item_id).state not in from_states:
                raise StateChanged(f"item {item_id} is no longer in the expected state")
            return self.update_item(item_id, **changes)

    @_locked
    def items(self, states: Collection[ItemState]) -> list[Item]:
        if not states:
            return []
        rows = self.conn.execute(
            f"select * from items where state in ({_marks(states)})"
            " order by julianday(created_at), id",
            tuple(states),
        ).fetchall()
        return [_item(r) for r in rows]

    @_locked
    def item_at(self, rel_path: str) -> Item | None:
        """The newest live item at a path. Uploads have no path, so they never match, and a filed
        paper on its way to another folder left Inbox long ago."""
        r = self.conn.execute(
            "select * from items where rel_path = ? and state not in ('gone', 'discarded',"
            " 'filed') and json_extract(pending, '$.relocate') is null order by id desc limit 1",
            (rel_path,),
        ).fetchone()
        return None if r is None else _item(r)

    @_locked
    def is_card_sha(self, sha256: str) -> bool:
        """True when any item, in any state, holding these bytes was read or typed as a card
        front, is marked as a card, waits for the secrets store or asks about a card number."""
        row = self.conn.execute(
            "select 1 from items where sha256 = ? and ("
            " json_extract(reading, '$.doc_type') = 'card_front'"
            " or json_extract(overrides, '$.doc_type') = 'card_front'"
            " or json_extract(overrides, '$.was_card') = 1"
            " or state = 'waiting_secrets' or reasons like '%card_unreadable%'"
            ") limit 1",
            (sha256,),
        ).fetchone()
        return row is not None

    @_locked
    def items_with_sha(self, sha256: str, states: Collection[ItemState]) -> list[Item]:
        if not states:
            return []
        rows = self.conn.execute(
            f"select * from items where sha256 = ? and state in ({_marks(states)})"
            " order by julianday(created_at), id",
            (sha256, *states),
        ).fetchall()
        return [_item(r) for r in rows]

    # -- documents -----------------------------------------------------------------------------

    @_locked
    def filed_with_sha(self, sha256: str) -> list[DocumentRow]:
        rows = self.conn.execute(
            "select * from documents where sha256 = ? order by created_at, id", (sha256,)
        ).fetchall()
        return [_document(r) for r in rows]

    @_locked
    def add_document(
        self,
        row: DocumentRow,
        people: Sequence[tuple[str, Literal["owner", "linked"]]],
        pages: Sequence[PageText],
    ) -> None:
        with self.transaction():
            self.conn.execute(
                "insert into documents (id, item_id, doc_type, owner, area, rel_path, sha256,"
                " doc_date, date_source, description, fields, issues, secret_ref, created_at)"
                " values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    row.id,
                    row.item_id,
                    row.doc_type.value,
                    row.owner,
                    row.area,
                    row.rel_path,
                    row.sha256,
                    row.doc_date.isoformat(),
                    row.date_source,
                    row.description,
                    _dump(row.fields),
                    _dump(row.issues),
                    row.secret_ref,
                    row.created_at.astimezone().isoformat(),
                ),
            )
            self.conn.executemany(
                "insert into document_people values (?, ?, ?)",
                [(row.id, person, role) for person, role in people],
            )
            self._add_pages(row.id, pages)

    def _add_pages(self, doc_id: str, pages: Sequence[PageText]) -> None:
        for p in pages:
            self.conn.execute(
                "insert into pages values (?, ?, ?, ?)", (doc_id, p.page, p.width, p.height)
            )
            self.conn.executemany(
                "insert into lines values (?, ?, ?, ?, ?, ?)",
                [
                    (
                        doc_id,
                        p.page,
                        i,
                        ln.text,
                        json.dumps([round(x, 4) for x in ln.bbox]),
                        None if ln.confidence is None else round(ln.confidence, 4),
                    )
                    for i, ln in enumerate(p.lines)
                ],
            )

    def replace_document(
        self,
        row: DocumentRow,
        people: Sequence[tuple[str, Literal["owner", "linked"]]],
        pages: Sequence[PageText] | None,
    ) -> None:
        """Write a filed document again under its id, in place, so its notes and reminders stay.
        With new pages the old lines go, and so do the vectors made from them."""
        from household_vault.visits.store import forget_second_listen

        with self.transaction():
            if forget_second_listen(self.conn, row.id, row.owner):
                self.words_removed()
            self.conn.execute(
                "update documents set doc_type = ?, owner = ?, area = ?, rel_path = ?,"
                " doc_date = ?, date_source = ?, description = ?, fields = ?, issues = ?"
                " where id = ?",
                (
                    row.doc_type.value,
                    row.owner,
                    row.area,
                    row.rel_path,
                    row.doc_date.isoformat(),
                    row.date_source,
                    row.description,
                    _dump(row.fields),
                    _dump(row.issues),
                    row.id,
                ),
            )
            self.conn.execute("delete from document_people where document_id = ?", (row.id,))
            self.conn.executemany(
                "insert into document_people values (?, ?, ?)",
                [(row.id, person, role) for person, role in people],
            )
            if pages is None:
                return
            for table in ("vectors", "lines", "pages"):
                self.conn.execute(f"delete from {table} where document_id = ?", (row.id,))
            self._add_pages(row.id, pages)
        self.vectors_epoch += 1

    @_locked
    def document(self, doc_id: str) -> DocumentRow | None:
        r = self.conn.execute("select * from documents where id = ?", (doc_id,)).fetchone()
        return None if r is None else _document(r)

    @_locked
    def pages_of(self, doc_id: str) -> int:
        """How many pages the file had when it was read, a page without words included."""
        row = self.conn.execute(
            "select max(page) + 1 from pages where document_id = ?", (doc_id,)
        ).fetchone()
        return int(row[0] or 0)

    @_locked
    def lines_of(self, doc_id: str, page: int | None = None) -> list[StoredLine]:
        """The stored, masked lines of a document in page and line order."""
        sql = "select page, idx, text, box from lines where document_id = ?"
        args: tuple[Any, ...] = (doc_id,)
        if page is not None:
            sql += " and page = ?"
            args = (doc_id, page)
        rows = self.conn.execute(sql + " order by page, idx", args).fetchall()
        return [
            StoredLine(r["page"], r["idx"], r["text"], cast(Any, tuple(json.loads(r["box"]))))
            for r in rows
        ]

    @_locked
    def count_documents_with_secrets(self) -> int:
        """How many filed documents keep something in the secrets file."""
        row = self.conn.execute(
            "select count(*) from documents where secret_ref is not null"
        ).fetchone()
        return int(row[0])

    @_locked
    def documents_of_type(self, doc_type: DocType) -> list[DocumentRow]:
        rows = self.conn.execute(
            "select * from documents where doc_type = ? order by created_at, id",
            (doc_type.value,),
        ).fetchall()
        return [_document(r) for r in rows]

    @_locked
    def people_of(self, doc_id: str) -> list[tuple[str, str]]:
        rows = self.conn.execute(
            "select person_id, role from document_people where document_id = ?"
            " order by role desc, person_id",
            (doc_id,),
        ).fetchall()
        return [(r[0], r[1]) for r in rows]

    @_locked
    def remove_document(self, doc_id: str) -> None:
        # The foreign key removes the document's vector rows with it; reminder states are keyed
        # by text ("<doc>:..."), so they go here, in the same transaction. What was heard of a
        # recording goes with it too.
        from household_vault.visits.store import forget_recording

        with self.transaction():
            self._words_removed = True
            forget_recording(self.conn, doc_id)
            self.conn.execute("delete from documents where id = ?", (doc_id,))
            self.conn.execute(
                "delete from reminder_state where substr(key, 1, ?) = ?",
                (len(doc_id) + 1, f"{doc_id}:"),
            )
        self.vectors_epoch += 1

    # -- changing the type of a filed paper ----------------------------------------------------

    @_locked
    def retype(self, doc_id: str) -> Retype | None:
        r = self.conn.execute("select * from retypes where document_id = ?", (doc_id,)).fetchone()
        if r is None:
            return None
        return Retype(
            r["document_id"],
            r["sha256"],
            DocType(r["doc_type"]),
            r["state"],
            None if r["reading"] is None else json.loads(r["reading"]),
            r["problem"],
            datetime.fromisoformat(r["asked_at"]),
        )

    @_locked
    def start_retype(self, doc: DocumentRow, doc_type: DocType, state: RetypeState) -> None:
        """Begin again, whatever an earlier choice left. The worker reads one that is `reading`."""
        with self.transaction():
            self.conn.execute(
                "insert or replace into retypes values (?, ?, ?, ?, null, null, ?)",
                (doc.id, doc.sha256, doc_type.value, state, self._clock().isoformat()),
            )
            if state == "reading":
                self.enqueue(doc.item_id, "retype")

    @_locked
    def end_retype(
        self,
        asked: Retype,
        state: RetypeState,
        reading: dict[str, Any] | None = None,
        problem: str | None = None,
    ) -> None:
        """What came of a reading; nothing when another type was chosen since."""
        self.conn.execute(
            "update retypes set state = ?, reading = ?, problem = ?"
            " where document_id = ? and doc_type = ? and sha256 = ? and state = 'reading'",
            (
                state,
                None if reading is None else _dump(reading),
                problem,
                asked.document_id,
                asked.doc_type.value,
                asked.sha256,
            ),
        )

    @_locked
    def drop_retype(self, doc_id: str) -> None:
        self.conn.execute("delete from retypes where document_id = ?", (doc_id,))

    @_locked
    def jobs_ahead(self, item_id: int, kind: JobKind) -> int:
        """How many readings are queued or running before this item's latest job of a kind."""
        row = self.conn.execute(
            "select count(*) from jobs where state in ('queued', 'running')"
            " and kind not in ('embed', 'summary', 'relocate') and item_id != ? and id <"
            " (select max(id) from jobs where item_id = ? and kind = ?)",
            (item_id, item_id, kind),
        ).fetchone()
        return int(row[0])

    @_locked
    def add_type_correction(self, item_id: int, was: DocType, now: DocType) -> None:
        self.conn.execute(
            "insert into type_corrections (item_id, was, now, at) values (?, ?, ?, ?)",
            (item_id, was.value, now.value, self._clock().isoformat()),
        )

    # -- notes, reminders and settings ---------------------------------------------------------

    @_locked
    def notes_of(self, doc_id: str) -> Notes:
        r = self.conn.execute(
            "select paper, login, updated_at from notes where document_id = ?", (doc_id,)
        ).fetchone()
        if r is None:
            return Notes()
        return Notes(r["paper"], r["login"], datetime.fromisoformat(r["updated_at"]))

    @_locked
    def set_notes(self, doc_id: str, paper: str, login: str) -> Notes:
        now = self._clock()
        self.conn.execute(
            "insert into notes (document_id, paper, login, updated_at) values (?, ?, ?, ?)"
            " on conflict (document_id) do update set paper = excluded.paper,"
            " login = excluded.login, updated_at = excluded.updated_at",
            (doc_id, paper, login, now.isoformat()),
        )
        return Notes(paper, login, now)

    @_locked
    def reminder_states(self) -> dict[str, ReminderState]:
        rows = self.conn.execute("select key, state, until, at from reminder_state").fetchall()
        return {
            r["key"]: ReminderState(
                cast(ReminderMark, r["state"]),
                None if r["until"] is None else date.fromisoformat(r["until"]),
                datetime.fromisoformat(r["at"]),
            )
            for r in rows
        }

    @_locked
    def set_reminder_state(self, key: str, state: ReminderMark, until: date | None) -> None:
        self.conn.execute(
            "insert into reminder_state (key, state, until, at) values (?, ?, ?, ?)"
            " on conflict (key) do update set state = excluded.state, until = excluded.until,"
            " at = excluded.at",
            (key, state, None if until is None else until.isoformat(), self._clock().isoformat()),
        )

    @_locked
    def clear_reminder_state(self, key: str) -> None:
        self.conn.execute("delete from reminder_state where key = ?", (key,))

    @_locked
    def add_custom_reminder(self, doc_id: str, due: date, title: str) -> int:
        cur = self.conn.execute(
            "insert into custom_reminders (document_id, due, title, created_at)"
            " values (?, ?, ?, ?)",
            (doc_id, due.isoformat(), title, self._clock().isoformat()),
        )
        assert cur.lastrowid is not None
        return cur.lastrowid

    @_locked
    def ensure_custom_reminder(self, doc_id: str, due: date, title: str) -> tuple[int, bool]:
        """The custom reminder for this document and due date, made if it is not there yet.
        Returns its id and whether this call made it. Select and insert happen under one hold of
        the store lock, so two quick calls make one."""
        with self.transaction():
            found = self.conn.execute(
                "select id from custom_reminders where document_id = ? and due = ?"
                " order by id limit 1",
                (doc_id, due.isoformat()),
            ).fetchone()
            if found is not None:
                return int(found["id"]), False
            return self.add_custom_reminder(doc_id, due, title), True

    @_locked
    def retitle_custom_reminders(self, doc_id: str, was: str, now: str) -> None:
        """Rename the ones that still have the name the app gave them."""
        self.conn.execute(
            "update custom_reminders set title = ? where document_id = ? and title = ?",
            (now, doc_id, was),
        )

    @_locked
    def custom_reminders(self) -> list[CustomReminder]:
        rows = self.conn.execute(
            "select id, document_id, due, title, created_at from custom_reminders order by due, id"
        ).fetchall()
        return [
            CustomReminder(
                r["id"],
                r["document_id"],
                date.fromisoformat(r["due"]),
                r["title"],
                datetime.fromisoformat(r["created_at"]),
            )
            for r in rows
        ]

    @_locked
    def remove_custom_reminder(self, reminder_id: int) -> None:
        self.conn.execute("delete from custom_reminders where id = ?", (reminder_id,))

    @_locked
    def setting(self, key: str) -> str | None:
        r = self.conn.execute("select value from settings where key = ?", (key,)).fetchone()
        return None if r is None else r["value"]

    @_locked
    def set_setting(self, key: str, value: str) -> None:
        self.conn.execute(
            "insert into settings (key, value) values (?, ?)"
            " on conflict (key) do update set value = excluded.value",
            (key, value),
        )

    # -- household -----------------------------------------------------------------------------

    @_locked
    def set_household(self, h: Household) -> None:
        with self.transaction():
            for person in h.people:
                self.conn.execute(
                    "insert into people (id, name) values (?, ?)"
                    " on conflict (id) do update set name = excluded.name",
                    (person.id, person.name),
                )
            self.conn.execute(
                "insert into meta values ('household', ?)"
                " on conflict (key) do update set value = excluded.value",
                (h.model_dump_json(),),
            )

    @_locked
    def household(self) -> Household:
        r = self.conn.execute("select value from meta where key = 'household'").fetchone()
        return Household() if r is None else Household.model_validate_json(r[0])

    @_locked
    def next_person_id(self) -> str:
        """One more than the highest number ever used: a person's row is never deleted, so an id
        is never used twice."""
        ids = [r[0] for r in self.conn.execute("select id from people")]
        used = [int(i[1:]) for i in ids if re.fullmatch(r"p[0-9]{1,9}", i)]
        return f"p{max(used, default=0) + 1}"

    @_locked
    def papers_by_owner(self) -> dict[str, int]:
        rows = self.conn.execute("select owner, count(*) from documents group by owner")
        return {r[0]: int(r[1]) for r in rows}

    @_locked
    def documents_of_owner(self, owner: str) -> list[DocumentRow]:
        rows = self.conn.execute(
            "select * from documents where owner = ? order by created_at, id", (owner,)
        ).fetchall()
        return [_document(r) for r in rows]

    @_locked
    def unlink_person(self, person_id: str) -> None:
        self.conn.execute(
            "delete from document_people where person_id = ? and role = 'linked'", (person_id,)
        )

    # -- papers that have to move --------------------------------------------------------------

    @_locked
    def queue_move(self, doc: DocumentRow, owner: str | None) -> None:
        """This paper is to be filed under its person's folder of now, or under a new owner. An
        owner that was asked for before stays when only a name changes. A job that runs already
        does not count: it may have moved the paper before this was asked."""
        with self.transaction():
            self.conn.execute(
                "insert into moves values (?, ?, ?) on conflict (document_id) do update"
                " set owner = coalesce(excluded.owner, moves.owner), asked_at = excluded.asked_at",
                (doc.id, owner, self._clock().isoformat()),
            )
            queued = self.conn.execute(
                "select 1 from jobs where item_id = ? and kind = 'relocate' and state = 'queued'",
                (doc.item_id,),
            ).fetchone()
            if queued is None:
                self.enqueue(doc.item_id, "relocate")

    @_locked
    def move_of(self, doc_id: str) -> tuple[str | None] | None:
        """The owner a waiting move asks for, in a tuple; None when no move waits."""
        row = self.conn.execute(
            "select owner from moves where document_id = ?", (doc_id,)
        ).fetchone()
        return None if row is None else (row["owner"],)

    @_locked
    def drop_move(self, doc_id: str) -> None:
        self.conn.execute("delete from moves where document_id = ?", (doc_id,))

    @_locked
    def moves_by_owner(self) -> dict[str, int]:
        """How many papers of each person still have to move."""
        rows = self.conn.execute(
            "select d.owner, count(*) from moves m join documents d on d.id = m.document_id"
            " group by d.owner"
        )
        return {r[0]: int(r[1]) for r in rows}

    @_locked
    def moves_without_a_job(self) -> list[int]:
        """The items of papers that wait to move with no job that would do it."""
        rows = self.conn.execute(
            "select d.item_id from moves m join documents d on d.id = m.document_id"
            " where not exists (select 1 from jobs j where j.item_id = d.item_id"
            " and j.kind = 'relocate' and j.state in ('queued', 'running')) order by d.item_id"
        )
        return [int(r[0]) for r in rows]

    @_locked
    def moves_to(self, owner: str) -> int:
        row = self.conn.execute("select count(*) from moves where owner = ?", (owner,)).fetchone()
        return int(row[0])

    @_locked
    def old_folders(self) -> dict[str, str | None]:
        """Folders of an earlier name, with the name that took their place (None: the person was
        removed). They go once they are empty."""
        return cast(dict[str, str | None], json.loads(self.setting(_OLD_FOLDERS) or "{}"))

    @_locked
    def add_old_folder(self, was: str, now: str | None) -> None:
        with self.transaction():
            self.set_setting(_OLD_FOLDERS, json.dumps({**self.old_folders(), was: now}))

    @_locked
    def drop_old_folder(self, was: str) -> None:
        with self.transaction():
            rest = {k: v for k, v in self.old_folders().items() if k != was}
            self.set_setting(_OLD_FOLDERS, json.dumps(rest))

    # -- jobs ----------------------------------------------------------------------------------

    @_locked
    def enqueue(self, item_id: int, kind: JobKind, not_before: datetime | None = None) -> int:
        cur = self.conn.execute(
            "insert into jobs (item_id, kind, state, not_before, created_at)"
            " values (?, ?, 'queued', ?, ?)",
            (item_id, kind, None if not_before is None else _utc(not_before), _utc(self._clock())),
        )
        assert cur.lastrowid is not None
        return cur.lastrowid

    @_locked
    def enqueue_summary(self, item_id: int) -> bool:
        """Queue a job that writes every What we have page again, unless one is queued already
        (a change that arrives while one runs still gets its own run). It carries the item
        that changed, because a job row needs one. True when a job was added."""
        with self.transaction():
            queued = self.conn.execute(
                "select 1 from jobs where kind = 'summary' and state = 'queued' limit 1"
            ).fetchone()
            if queued is not None:
                return False
            self.enqueue(item_id, "summary")
            return True

    @_locked
    def requeue(
        self,
        item_id: int,
        kind: JobKind = "process",
        not_before: datetime | None = None,
        from_states: Collection[ItemState] | None = None,
    ) -> int:
        """Put an item back in the queue: its state and a new job, together. With `from_states`
        the state change only happens while the item is in one of them (checked in the same
        transaction), and `StateChanged` is raised, with nothing changed, when it is not."""
        with self.transaction():
            if from_states is None:
                self.update_item(item_id, state="queued")
            else:
                self.update_item_if(item_id, from_states, state="queued")
            return self.enqueue(item_id, kind, not_before)

    @_locked
    def claim_next(self, now: datetime) -> Job | None:
        with self.transaction():
            r = self.conn.execute(
                "select * from jobs where state = 'queued' and (not_before is null"
                " or not_before <= ?) order by id limit 1",
                (_utc(now),),
            ).fetchone()
            if r is None:
                return None
            self.conn.execute("update jobs set state = 'running' where id = ?", (r["id"],))
            return _job(self.conn.execute("select * from jobs where id = ?", (r["id"],)).fetchone())

    @_locked
    def defer(self, job_id: int, not_before: datetime, *, tried: bool = True) -> None:
        cur = self.conn.execute(
            "update jobs set state = 'queued', attempts = attempts + ?, not_before = ?"
            " where id = ? and state = 'running'",
            (int(tried), _utc(not_before), job_id),
        )
        if cur.rowcount == 0:
            raise KeyError(f"job {job_id} is not running")

    @_locked
    def finish(self, job_id: int, state: Literal["done", "failed"]) -> None:
        cur = self.conn.execute(
            "update jobs set state = ? where id = ? and state = 'running'", (state, job_id)
        )
        if cur.rowcount == 0:
            raise KeyError(f"job {job_id} is not running")

    @_locked
    def has_open_job(self, item_id: int, kind: JobKind) -> bool:
        row = self.conn.execute(
            "select 1 from jobs where item_id = ? and kind = ? and state in ('queued', 'running')"
            " limit 1",
            (item_id, kind),
        ).fetchone()
        return row is not None

    @_locked
    def has_queued_job(self, item_id: int, kind: JobKind) -> bool:
        row = self.conn.execute(
            "select 1 from jobs where item_id = ? and kind = ? and state = 'queued' limit 1",
            (item_id, kind),
        ).fetchone()
        return row is not None

    @_locked
    def deferred_waiting_detail(self, item_id: int) -> str | None:
        """Latest `waiting` activity detail when `item_id` has a deferred queued job."""
        deferred = self.conn.execute(
            "select 1 from jobs where item_id = ? and state = 'queued' and attempts > 0 limit 1",
            (item_id,),
        ).fetchone()
        if deferred is None:
            return None
        row = self.conn.execute(
            "select detail from activity where item_id = ? and step = 'waiting'"
            " order by id desc limit 1",
            (item_id,),
        ).fetchone()
        return "" if row is None else str(row["detail"])

    @_locked
    def running_jobs(self) -> list[Job]:
        rows = self.conn.execute("select * from jobs where state = 'running' order by id")
        return [_job(r) for r in rows.fetchall()]

    # -- uploads -------------------------------------------------------------------------------

    @_locked
    def staged_name(self, item_id: int) -> str | None:
        """The staging folder name for `item_id`, or None when not staged or already cleared."""
        row = self.conn.execute(
            "select staged from uploads where item_id = ? and staged is not null limit 1",
            (item_id,),
        ).fetchone()
        return None if row is None else str(row["staged"])

    @_locked
    def clear_staged(self, item_id: int) -> None:
        """Mark `item_id`'s staged folder as removed."""
        self.conn.execute("update uploads set staged = null where item_id = ?", (item_id,))

    @_locked
    def active_staged_names(self) -> set[str]:
        """Staging folder names of uploads whose items are not yet finished."""
        rows = self.conn.execute(
            "select u.staged from uploads u join items i on i.id = u.item_id"
            " where u.staged is not null and i.state not in ('filed', 'discarded', 'gone')"
        ).fetchall()
        return {str(r[0]) for r in rows}

    @_locked
    def clear_finished_staged(self) -> None:
        """Clear `staged` on uploads whose items are already finished."""
        self.conn.execute(
            "update uploads set staged = null where staged is not null and item_id in ("
            " select id from items where state in ('filed', 'discarded', 'gone'))"
        )

    # -- reveal log ----------------------------------------------------------------------------

    @_locked
    def record_reveal(self, document_id: str, device_id: str) -> int:
        """Record that `device_id` revealed `document_id`. Never holds a secret value."""
        cur = self.conn.execute(
            "insert into reveal_log (document_id, device_id, at) values (?, ?, ?)",
            (document_id, device_id, self._clock().astimezone().isoformat()),
        )
        assert cur.lastrowid is not None
        return cur.lastrowid

    @_locked
    def reveals_for_device(self, device_id: str, limit: int = 20) -> list[RevealEntry]:
        """The newest reveals on `device_id`, newest first, up to `limit`."""
        rows = self.conn.execute(
            "select r.document_id,"
            " coalesce(d.description, 'A card no longer in the vault') as title, r.at"
            " from reveal_log r left join documents d on d.id = r.document_id"
            " where r.device_id = ? order by r.id desc limit ?",
            (device_id, limit),
        ).fetchall()
        return [
            RevealEntry(
                document_id=r["document_id"],
                title=r["title"],
                at=datetime.fromisoformat(r["at"]),
            )
            for r in rows
        ]
