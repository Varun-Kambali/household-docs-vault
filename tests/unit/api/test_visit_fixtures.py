"""The visits the browser tests are served are what the server answers (scripts/visit_fixtures.py).
All of it is made up."""

import json
import os
from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Any

import pytest

from household_vault.access.password import PASSWORD_KEY, hash_password
from scripts import visit_fixtures as made
from tests.conftest import HOUSEHOLD_PASSWORD
from tests.unit.api.conftest import _build
from tests.unit.api.test_own_papers import RAVI, TS
from tests.unit.api.test_visits_api import Visit
from tests.visit_world import file_visit


@pytest.fixture
def answers(settings, tmp_path, clock, fast_hashing) -> Iterator[dict[str, Any]]:
    state = _build(settings.model_copy(update={"ts_host": TS}), tmp_path, clock)
    state.store.set_setting(PASSWORD_KEY, hash_password(HOUSEHOLD_PASSWORD))
    out: dict[str, Any] = {}
    world = Visit(state)
    for name, build, day in made.VISITS:
        # The plain one carries no day of its own, so that the page has to ask for it.
        created = None if day is None else datetime(day.year, day.month, day.day, 10, tzinfo=UTC)
        filed = file_visit(world.world, f"{name}.m4a", RAVI, created=created, sound=name.encode())
        world.use(str(filed.document_id))
        build(world)
        out[name] = made.steady(world.get(), name)
    again = out["doc-visit-again"]["lines"]
    assert [x["before"]["choice"] for x in again if x["before"]] == ["stopped"]
    assert [x["answer"]["choice"] for x in again if x["part"] == "next_visit"] == ["keep", "drop"]
    (kept,) = [x for x in out["doc-visit-kept"]["lines"] if x["about"]]
    assert (kept["about"], kept["before"]["choice"]) == ("Ecosprin 75 mg", "stopped")
    renamed, _ = out["doc-visit-renamed"]["lines"]  # and the last question
    assert (renamed["before"]["name"], renamed["paper"]["name"]) == ("Atorvas", "Atorva")
    forty = out["doc-visit-twice"]["lines"][0]
    assert "strength" in forty["why"] and forty["heard"]["doses"] == ["40"]
    lines = out["doc-visit-lines"]["lines"][0]
    assert [c["number"] for c in lines["clips"] if c["main"]] == [1, 4, 8]
    assert (len(lines["clips"]), "doubt" in lines["why"]) == (10, True)
    pair = [x for x in out["doc-visit-pair"]["lines"] if x["other_names"]]
    assert [(x["other_names"], len(x["clips"])) for x in pair] == [
        (["Amlong 5 mg"], 1),
        (["amlodipine 5 mg"], 0),
    ]
    beside = [len(out[name]["lines"][-1]["clips"]) for name in ("doc-visit", "doc-visit-sixteen")]
    assert beside == [0, 16]
    # The last one as it reads once a person has answered and saved it.
    seen = world.settle()["seen"]
    assert world.confirm(seen).status_code == 200
    out["doc-visit-confirmed"] = made.steady(world.get(), "doc-visit-confirmed")
    yield out
    state.gate.lock()
    state.store.conn.close()


def test_the_browser_tests_are_served_what_the_server_answers(answers):
    text = json.dumps(answers, indent=2, sort_keys=True, ensure_ascii=False) + "\n"
    if os.environ.get(made.WRITE):
        made.TARGET.write_text(text)
    assert made.TARGET.read_text() == text, "run: uv run python scripts/visit_fixtures.py"
