"""A recording filed and heard in a test world: a small program stands in for the listener."""

import json
import sys
import textwrap
import wave
from datetime import UTC, datetime
from pathlib import Path

import pytest

from household_vault.doctypes import DocType
from household_vault.retype import Retypes
from household_vault.visits import hear as hearing
from household_vault.visits.store import Visits
from household_vault.worker import HoldCards
from tests.conftest import drop
from tests.sound import mp4

WORDS = "take the zyxadrine tablet at night after food and come back in two weeks for a test please"
MORE = "and bring the old reports with you"
RECORDED = datetime(2026, 11, 18, 10, 0, tzinfo=UTC)

_LISTENER = """
import json, os, sys, time
request = json.load(sys.stdin)
with open({calls!r}, "a") as out:
    out.write(json.dumps([os.getpid(), request]) + "\\n")
with open({mode!r}) as file:
    mode = file.read()
noisy, left_out = True, [[8.5, 10.0]]
again = None
if request["between"] is not None and os.path.exists({again!r}):  # a second listen
    with open({again!r}) as file:
        again = json.load(file)
    mode, noisy, left_out = again["mode"], False, []
if mode == "hang":
    time.sleep(60)
if mode == "crash":
    sys.exit(139)
if mode == "not_set_up":
    print(json.dumps({{"error": "not_set_up"}}))
    sys.exit()
with open({lines!r}) as file:
    lines = json.load(file)
if again is not None:  # each line in the stretch of its place, the last one for any over
    spans = request["between"]
    lines = []
    for n, text in enumerate(again["texts"]):
        start, end = spans[min(n, len(spans) - 1)]
        lines.append({{"start": start, "end": end, "text": text}})
print(json.dumps({{"lines": lines, "noisy": noisy, "left_out": left_out}}))
"""


class Listener:
    def __init__(self, folder: Path) -> None:
        self.calls, self.mode, self.lines = (folder / n for n in ("calls", "mode", "lines"))
        self.again = folder / "again"
        self.program = folder / "stand_in.py"
        files = {"calls": self.calls, "mode": self.mode, "lines": self.lines, "again": self.again}
        text = _LISTENER.format(**{name: str(path) for name, path in files.items()})
        self.program.write_text(textwrap.dedent(text))
        self.answers("answer")
        self.says(WORDS, MORE)

    def answers(self, mode: str) -> None:
        self.mode.write_text(mode)

    def says(self, *texts: str, unsure: tuple[str, ...] = ()) -> None:
        lines = [{"start": n, "end": n + 1, "text": t} for n, t in enumerate(texts)]
        lines += [
            {"start": 50 + n, "end": 51 + n, "text": t, "unsure": True}
            for n, t in enumerate(unsure)
        ]
        self.lines.write_text(json.dumps(lines))

    def says_again(self, *texts: str, mode: str = "answer") -> None:
        """What a second listen writes, a line a stretch."""
        self.again.write_text(json.dumps({"mode": mode, "texts": texts}))

    def heard(self) -> list[tuple[int, dict]]:
        if not self.calls.exists():
            return []
        return [tuple(json.loads(x)) for x in self.calls.read_text().splitlines()]


@pytest.fixture
def listener(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Listener:
    folder = tmp_path / "listener"
    folder.mkdir()
    stand_in = Listener(folder)

    def convert(source: Path, target: Path) -> None:
        if not source.read_bytes():
            raise hearing.HearingFailed("cannot_open")
        with wave.open(str(target), "wb") as out:
            out.setnchannels(1)
            out.setsampwidth(2)
            out.setframerate(16_000)
            out.writeframes(bytes(32_000))

    monkeypatch.setattr(hearing, "convert", convert)
    monkeypatch.setattr(hearing, "program", lambda: stand_in.program)
    return stand_in


def ready(world):
    world.worker.settings = world.worker.settings.model_copy(
        update={"listener_python": Path(sys.executable)}
    )
    return world


def file_visit(world, name="visit.m4a", owner="p1", created=RECORDED, sound=b"one"):
    """Drop a recording, say whose visit it was, and file it. Returns the filed item."""
    drop(world.vault, name, mp4(b"M4A ", created=created, sound=sound * 100))
    world.drain()
    (item,) = [i for i in world.store.items(["asked"]) if i.original_name == name]
    world.actions.answer(item.id, "person", owner)
    world.drain()
    return world.store.item(item.id)


def give(world, doc_id, owner):
    retypes = Retypes(world.worker, world.filer, world.store, world.filer.household)
    retypes.move(doc_id, DocType.visit_recording, owner, {})


def visit_of(world, item):
    return Visits(world.store).of_recording(item.document_id)


class Uploading(HoldCards):
    reading = False

    def reading_now(self) -> bool:
        return self.reading
