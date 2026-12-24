"""Add, rename and remove the people of the household.

`household.json` is the household; the database and the folders follow it. A change is written to
the file first, then to the database in one transaction with a waiting move for every paper it
touches (`moves`), and only then do the running parts see it, because they all share one
`Household`. A stop between the file and the database is finished at the next start, which reads
the file as it does after an edit by hand. The worker moves the papers one by one with the same
saved intents as filing, so a Mac that stops halfway goes on.

A person's id never changes and is never used again: papers, notes and links name it.
"""

from __future__ import annotations

import contextlib
import os
import tempfile
import threading
import unicodedata
from collections.abc import Callable, Sequence
from dataclasses import asdict, dataclass
from datetime import datetime
from pathlib import Path

from household_vault.activity import Step
from household_vault.db import Item, StateChanged, Store
from household_vault.filing.decide import decide
from household_vault.filing.filer import Filer
from household_vault.filing.names import folder_key, person_folder
from household_vault.filing.questions import Question, question_for
from household_vault.people import Household, PersonEntry, load_household, normalise_name
from household_vault.reading.pipeline import Reading
from household_vault.reasons import Reason
from household_vault.summary.checklist import load_checklist, save_checklist
from household_vault.vaultroot import INBOX, NEEDS_A_LOOK, SECRETS_FILE, SYSTEM
from household_vault.worker import effective_reading, overrides_of

MAX_NAME = 60
MAX_OTHER_NAMES = 20
HOME = "home"
_OURS = frozenset(folder_key(n) for n in (INBOX, NEEDS_A_LOOK, SYSTEM, SECRETS_FILE))
_WHOSE = frozenset({Reason.person_unknown, Reason.person_unsure})


class PeopleError(Exception):
    """A change that cannot be made. The message is shown to the person as it is, and `field` is
    the box it is about, when there is one."""

    def __init__(self, message: str, field: str | None = None) -> None:
        super().__init__(message)
        self.field = field


class ChangedMeanwhile(PeopleError):
    """Someone else changed this person since the page that sends the change was opened."""

    def __init__(self, now: PersonEntry) -> None:
        also = f", also printed as {', '.join(now.aliases)}" if now.aliases else ""
        super().__init__(
            f"This was changed on another device. It is now {now.name}{also}."
            " Save again to replace that with what is typed here."
        )


class NoSuchPerson(PeopleError):
    def __init__(self) -> None:
        super().__init__("That person is not in the household any more.")


@dataclass(frozen=True)
class PersonRow:
    id: str
    name: str
    aliases: list[str]
    papers: int
    moving: int  # papers that still have to move, away from this person or to their new folder


def _plain(name: str) -> str:
    return " ".join(unicodedata.normalize("NFC", name).split())


def _papers(count: int) -> str:
    return "1 paper" if count == 1 else f"{count} papers"


class HouseholdBook:
    def __init__(
        self,
        filer: Filer,
        store: Store,
        household: Household,
        path: Path,
        clock: Callable[[], datetime],
    ) -> None:
        self.clock = clock
        self.filer = filer
        self.store = store
        self.household = household  # the one every other part holds: only its list is replaced
        self.path = path
        # One change at a time, from reading the list to saving it. Taken before the filer's lock,
        # never after it.
        self._turn = threading.RLock()

    # -- reading -------------------------------------------------------------------------------

    def people(self) -> list[PersonRow]:
        with self.store.lock:
            papers, moving = self.store.papers_by_owner(), self.store.moves_by_owner()
            return [
                PersonRow(p.id, p.name, list(p.aliases), papers.get(p.id, 0), moving.get(p.id, 0))
                for p in self.household.people
            ]

    def read_file(self) -> None:
        """Take over the household file as it is on disk: at a start, and before a change here,
        so an edit by hand is never written over."""
        with self._turn:
            if not self.path.exists():
                return
            on_disk = load_household(self.path)
            with self.filer.lock:
                if on_disk != self.store.household() or on_disk.people != self.household.people:
                    self._apply(on_disk)

    # -- changes -------------------------------------------------------------------------------

    def add(self, name: str, aliases: Sequence[str]) -> PersonEntry:
        with self._turn:
            people = self._current()
            entry = PersonEntry(id=self.store.next_person_id(), name=name, aliases=list(aliases))
            entry = self._checked(entry, people)
            self._save([*people, entry])
            self._say("added", f"Added {entry.name} to the household.")
            return entry

    def change(
        self,
        person_id: str,
        name: str,
        aliases: Sequence[str],
        *,
        seen: tuple[str, Sequence[str]] | None = None,
    ) -> PersonEntry:
        """Another name, and the other names they are printed under. A new name moves their
        papers to a folder with that name, and so does saving the same name again for papers that
        could not move before. `seen` is what the page that sends this showed when it was opened."""
        with self._turn:
            people = self._current()
            now = self._known(person_id, people)
            if seen is not None and (now.name, now.aliases) != (seen[0], list(seen[1])):
                raise ChangedMeanwhile(now)
            entry = PersonEntry(id=person_id, name=name, aliases=list(aliases))
            entry = self._checked(entry, [p for p in people if p.id != person_id])
            self._save([entry if p.id == person_id else p for p in people])
            self.filer.queue_out_of_place(person_id)
            if entry.name != now.name:
                self._say("renamed", f"{now.name} is now called {entry.name}.")
            elif entry.aliases != now.aliases:
                self._say("renamed", f"Changed the other names of {entry.name}.")
            return entry

    def move_papers(self, person_id: str, to: str) -> int:
        """Give every paper of one person to another, or to Home. Returns how many will move."""
        with self._turn:
            people = self._current()
            name = self._known(person_id, people).name
            if to == person_id:
                raise PeopleError("Choose another person, or Home.")
            new = "Home" if to == HOME else self._known(to, people).name
            with self.filer.lock, self.store.transaction():
                docs = self.store.documents_of_owner(person_id)
                for doc in docs:
                    self.store.queue_move(doc, to)
            if docs:
                self._say("given", f"Gave the {_papers(len(docs))} of {name} to {new}.")
            return len(docs)

    def remove(self, person_id: str) -> None:
        """Only once no paper is theirs, and none is on its way to them."""
        with self._turn, self.filer.lock:
            people = self._current()
            name = self._known(person_id, people).name
            count = self.store.papers_by_owner().get(person_id, 0)
            count += self.store.moves_to(person_id)
            if count:
                raise PeopleError(
                    f"{name} still has {_papers(count)}. Move them to someone else first."
                )
            if self.filer.on_its_way_to(person_id):
                raise PeopleError(
                    f"A paper of {name} is still on its way to its folder. Try again once it is"
                    " there."
                )
            self._save([p for p in people if p.id != person_id])
            self._say("removed", f"Removed {name} from the household.")

    # -- parts ---------------------------------------------------------------------------------

    def _say(self, outcome: str, detail: str) -> None:
        self.filer.activity.record(None, Step.household, outcome, detail)

    def _current(self) -> list[PersonEntry]:
        try:
            self.read_file()
        except ValueError:
            raise PeopleError(
                "household.json on the Mac was edited and cannot be read. Nothing was changed."
                " Mend it there first."
            ) from None
        return list(self.household.people)

    @staticmethod
    def _known(person_id: str, people: Sequence[PersonEntry]) -> PersonEntry:
        found = next((p for p in people if p.id == person_id), None)
        if found is None:
            raise NoSuchPerson
        return found

    def _checked(self, entry: PersonEntry, others: Sequence[PersonEntry]) -> PersonEntry:
        """The entry with tidy names, or the reason it cannot be used."""
        name = self._usable(entry.name, "name")
        taken = {normalise_name(n): p for p in others for n in (p.name, *p.aliases)}
        folders = {folder_key(person_folder(p.id, Household(people=[p]))): p for p in others}
        folder = person_folder("new", Household(people=[PersonEntry(id="new", name=name)]))
        if folder_key(folder) == folder_key("Home"):
            raise PeopleError(
                "Home is for papers of the whole household. Choose another name.", "name"
            )
        if folder_key(folder) in _OURS:
            raise PeopleError(
                f'"{name}" is a folder Arca uses itself. Choose another name.', "name"
            )
        other = taken.get(normalise_name(name)) or folders.get(folder_key(folder))
        if other is not None:
            raise PeopleError(f"{other.name} is in the household already.", "name")
        # Names that read the same to Arca ("Mrs Kavita Rao", "KAVITA RAO") all stay, as they were
        # typed; a line that only repeats another is dropped.
        aliases: list[str] = []
        for text in entry.aliases:
            if not text.strip():
                continue
            alias = self._usable(text, "aliases")
            key = normalise_name(alias)
            if key in taken:
                raise PeopleError(f'"{alias}" is a name of {taken[key].name} already.', "aliases")
            if alias != name and alias.casefold() not in {a.casefold() for a in aliases}:
                aliases.append(alias)
        if len(aliases) > MAX_OTHER_NAMES:
            raise PeopleError(f"Give at most {MAX_OTHER_NAMES} other names.", "aliases")
        return PersonEntry(id=entry.id, name=name, aliases=aliases)

    @staticmethod
    def _usable(text: str, field: str) -> str:
        name = _plain(text)
        if not name:
            raise PeopleError("Type a name.", field)
        if len(name) > MAX_NAME:
            raise PeopleError(f"A name has at most {MAX_NAME} letters.", field)
        if not normalise_name(name):
            raise PeopleError("Type a name with letters in it.", field)
        return name

    def _save(self, people: list[PersonEntry]) -> None:
        """The file, then the database, then the running parts. With the filer's lock held no
        paper is being filed or moved meanwhile, so none is missed."""
        new = Household(people=people)
        before = self.path.read_bytes() if self.path.exists() else None
        with self.filer.lock:
            self._write(new.model_dump_json(indent=2).encode() + b"\n")
            try:
                self._apply(new)
            except Exception:
                if before is None:
                    self.path.unlink(missing_ok=True)
                else:
                    self._write(before)
                raise

    def _write(self, data: bytes) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        fd, partial = tempfile.mkstemp(dir=self.path.parent, prefix=".household-")
        try:
            with os.fdopen(fd, "wb") as out:
                out.write(data)
                out.flush()
                os.fsync(out.fileno())
            os.replace(partial, self.path)
        except BaseException:
            with contextlib.suppress(OSError):
                os.unlink(partial)
            raise

    def _apply(self, new: Household) -> None:
        """The database's half of a change, all or nothing, then the shared list."""
        old = self.store.household()
        now_there = {p.id: p for p in new.people}
        with self.store.transaction():
            self.store.set_household(new)
            for person in old.people:
                was = person_folder(person.id, old)
                if person.id not in now_there:
                    self._forget(person.id)
                    self.store.add_old_folder(was, None)
                    continue
                folder = person_folder(person.id, new)
                if folder == was:
                    continue
                self.store.add_old_folder(was, folder)
                if folder_key(folder) != folder_key(was):  # not a change of capitals only
                    for doc in self.store.documents_of_owner(person.id):
                        self.store.queue_move(doc, None)
            self._ask_again(new)
        self.household.people = list(new.people)

    def _forget(self, person_id: str) -> None:
        """What names a removed person: links from others' papers, answers that wait, and the
        list of papers they should have."""
        self.store.unlink_person(person_id)
        for item in self.store.items(["queued", "reading", "asked", "held", "waiting_secrets"]):
            if item.overrides.get("owner") == person_id:
                rest = {k: v for k, v in item.overrides.items() if k != "owner"}
                self.store.update_item(item.id, overrides=rest)
        checklist = load_checklist(self.store)
        if checklist.pop(person_id, None) is not None:
            save_checklist(self.store, checklist)

    def _ask_again(self, new: Household) -> None:
        """A paper that waits for "Whose is it?" is decided again when the name on it now belongs
        to one person; otherwise its question names the people of now."""
        for item in self.store.items(["asked"]):
            if (item.question or {}).get("answer_kind") != "person":
                continue
            question = self._whose(item, new)
            if question is None:
                with contextlib.suppress(StateChanged):
                    self.store.requeue(item.id, "refile", from_states=["asked"])
            else:
                self.store.update_item(item.id, question=asdict(question))

    def _whose(self, item: Item, household: Household) -> Question | None:
        """The question with the people of now, or None when the paper answers it itself."""
        if Reason.recording in item.reasons:
            return question_for([Reason.recording], None, household, {})
        if not item.reading:
            return question_for([Reason.person_unknown], None, household, {})
        reading, ov = Reading.model_validate(item.reading), overrides_of(item)
        decision = decide(reading, household, self.clock().date(), [], ov)
        whose = [r for r in decision.reasons if r in _WHOSE]
        if not whose:
            return None
        printed = next(iter(decision.printed_names.values()), None)
        context = {} if printed is None else {"printed": printed}
        return question_for(whose, effective_reading(reading, ov), household, context)
