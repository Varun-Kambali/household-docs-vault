import json
from pathlib import Path
from typing import ClassVar

from vault_synth.sets import load_set

from evals.recordings import smoke_selection
from evals.runner import (
    SMOKE_RECORDINGS,
    check_smoke,
    load_thresholds,
    main,
    smoke_metrics,
    write_summary,
)
from household_vault.leakscan import scan_text
from tests.fakes import EVAL_V1, smoke_vectors_read


def break_one_recording(folder: Path) -> None:
    """Turn the recorded fill of one document into broken JSON."""
    for path in folder.glob("*.json"):
        rec = json.loads(path.read_text())
        if rec["doc_id"] == "health_policy-1-photo":
            rec["fill_raw"] = "{not json"
            path.write_text(json.dumps(rec))
            return
    raise AssertionError("the recording to break is missing")


def test_smoke_fails_below_its_threshold(oracle_dir, capsys):
    break_one_recording(oracle_dir)  # turns one recorded fill into broken JSON
    assert main(["smoke", "--recordings", str(oracle_dir)]) == 1
    out = capsys.readouterr().out
    assert "field_exact_photo" in out and "below the minimum" in out


def test_smoke_passes_on_the_committed_recordings(capsys):
    assert main(["smoke"]) == 0
    assert "smoke run passed on 22 documents" in capsys.readouterr().out


def test_smoke_fails_when_a_recording_is_missing(oracle_dir, capsys):
    next(oracle_dir.glob("*.json")).unlink()
    assert main(["smoke", "--recordings", str(oracle_dir)]) == 1
    assert "no recording" in capsys.readouterr().out


def test_the_committed_smoke_list_follows_its_written_rule():
    committed = json.loads((EVAL_V1 / "smoke.json").read_text())["documents"]
    assert committed == smoke_selection(load_set(EVAL_V1))
    assert len(committed) == len(set(committed)) and 20 <= len(committed) <= 26


def test_the_committed_smoke_recordings_hold_no_secret_or_password():
    from vault_synth.sets import locked_password

    passwords = {locked_password(d.base_id) for d in load_set(EVAL_V1) if d.variant == "locked"}
    for path in SMOKE_RECORDINGS.glob("*.json"):
        text = path.read_text()
        assert scan_text(text, allow_test_cards=True) == [], path.name
        assert not any(p in text for p in passwords), path.name


def test_thresholds_name_only_known_metrics():
    thresholds = load_thresholds()["smoke"]
    metrics = smoke_metrics(
        {
            "type_accuracy": 1.0,
            "person_accuracy": 1.0,
            "linked_accuracy": 1.0,
            "field_exact": {"photo": 1.0, "all": 1.0},
            "line_recall_photo": 1.0,
            "silent_misfiles_per_100": 0.0,
            "needs_a_look_share": {"expected_clean": 0.0},
        },
        {
            "placement_matches_decision": 1.0,
            "documents_placed": 12,
            "exact_copies": 4,
            "undo_tried": 1,
            "exact_copies_caught": 1.0,
            "undo_same_path": 1.0,
            "wrong_merges": 0,
            "secrets_found": 0,
            "cvv_stored": 0,
            "inbox_left": 0,
            "needs_a_look_share": {"expected_clean": 0.0},
        },
    )
    assert set(thresholds["min"]) | set(thresholds["max"]) <= set(metrics)
    assert check_smoke(metrics, load_thresholds()) == []
    assert check_smoke({**metrics, "wrong_merges": 1}, load_thresholds()) == [
        "wrong_merges: 1 is above the maximum 0"
    ]


def test_a_reading_run_writes_results_and_the_test_summary(
    oracle_dir, eval_slice, tmp_path, monkeypatch
):
    import evals.runner as runner

    run = runner.run_reading
    monkeypatch.setattr(runner, "run_reading", lambda *a, **k: run(*a, **{**k, "only": eval_slice}))
    results = tmp_path / "results"
    argv = ["--engines", "recorded", "--record", str(oracle_dir), "--results", str(results)]
    assert main(["reading", "--split", "val", *argv]) == 0
    (path,) = results.glob("*_reading_val_*.json")
    body = json.loads(path.read_text())
    assert body["dataset"]["name"] == "eval-v1" and len(body["dataset"]["manifest_sha256"]) == 64
    assert body["prompt_version"] == "v4" and body["run"]["commit"]
    assert body["models"] == {"recorded_engines": ["oracle"]}
    assert not (results / "summary.md").exists()  # only the test split writes it


def test_summary_md_leads_with_the_headline_and_copies_the_newest_test_results(tmp_path):
    reading = {
        "run": {"date": "2026-12-01", "machine": "Mac", "commit": "abc1234"},
        "models": {"tags": {"qwen3-vl:4b": "sha256:x"}},
        "summary": {
            "documents": 10,
            "type_accuracy": 0.9,
            "person_accuracy": 0.8,
            "field_exact": {"all": 0.7, "photo": 0.6, "clean": 0.8, "scan": 0.5, "locked": 0.9},
            "line_recall_photo": 0.95,
            "silent_misfiles_per_100": 1.5,
            "needs_a_look_share": {"expected_clean": 0.1, "all": 0.2},
            "seconds_photo": {"median": 30.0, "max": 41.0},
        },
    }
    older = {**reading, "summary": {**reading["summary"], "type_accuracy": 0.1}}
    (tmp_path / "2026-11-01_reading_test_old1111.json").write_text(json.dumps(older))
    (tmp_path / "2026-12-01_reading_test_abc1234.json").write_text(json.dumps(reading))
    text = write_summary(tmp_path).read_text()
    assert text.splitlines()[2].startswith("**Fields exactly right on photos: 60.0%**")
    assert "| Type accuracy | 90.0% |" in text


def test_summary_md_takes_the_later_run_of_the_same_day(tmp_path):
    """Two test runs on one day: the one written last wins, whatever its commit hash."""
    import os

    base = {
        "run": {"date": "2026-11-20", "machine": "Mac", "commit": "x"},
        "models": {"tags": {}},
        "summary": {
            "documents": 10,
            "type_accuracy": 0.9,
            "person_accuracy": 0.8,
            "field_exact": {"all": 0.7, "photo": 0.6, "clean": 0.8, "scan": 0.5, "locked": 0.9},
            "line_recall_photo": 0.95,
            "silent_misfiles_per_100": 0.0,
            "needs_a_look_share": {"expected_clean": 0.1, "all": 0.2},
            "seconds_photo": {"median": 30.0, "max": 41.0},
        },
    }
    later = {
        **base,
        "summary": {
            **base["summary"],
            "field_exact": {**base["summary"]["field_exact"], "photo": 0.99},
        },
    }
    first = tmp_path / "2026-11-20_reading_test_bcfd85d.json"
    second = tmp_path / "2026-11-20_reading_test_b2a1fde.json"  # sorts first by name
    first.write_text(json.dumps(base))
    second.write_text(json.dumps(later))
    os.utime(first, (1_000, 1_000))
    os.utime(second, (2_000, 2_000))
    text = write_summary(tmp_path).read_text()
    assert "**Fields exactly right on photos: 99.0%**" in text
    assert "replay the committed recordings" not in text


def test_summary_md_says_when_the_numbers_are_a_replay(tmp_path):
    reading = {
        "run": {"date": "2026-11-20", "machine": "Mac", "commit": "x"},
        "models": {"recorded_engines": ["ollama:qwen3-vl:4b"]},
        "summary": {
            "documents": 1,
            "type_accuracy": 1.0,
            "person_accuracy": 1.0,
            "field_exact": {"all": 1.0, "photo": 1.0},
            "line_recall_photo": 1.0,
            "silent_misfiles_per_100": 0.0,
            "needs_a_look_share": {"expected_clean": 0.0, "all": 0.0},
            "seconds_photo": {"median": 1.0, "max": 1.0},
        },
    }
    (tmp_path / "2026-11-20_reading_test_x.json").write_text(json.dumps(reading))
    assert "replay the committed recordings" in write_summary(tmp_path).read_text()


def test_summary_md_is_not_written_without_test_results(tmp_path):
    assert write_summary(tmp_path) is None
    assert not (tmp_path / "summary.md").exists()


def test_a_run_that_places_copies_or_undoes_nothing_fails_the_smoke_check():
    thresholds = load_thresholds()
    reading = {
        "type_accuracy": 1.0,
        "person_accuracy": 1.0,
        "linked_accuracy": 1.0,
        "field_exact": {"photo": 1.0, "all": 1.0},
        "line_recall_photo": 1.0,
        "silent_misfiles_per_100": 0.0,
        "needs_a_look_share": {"expected_clean": 0.0},
    }
    filing = {
        "placement_matches_decision": 1.0,
        "documents_placed": 12,
        "exact_copies": 4,
        "undo_tried": 1,
        "exact_copies_caught": 1.0,
        "undo_same_path": 1.0,
        "wrong_merges": 0,
        "secrets_found": 0,
        "cvv_stored": 0,
        "inbox_left": 0,
        "needs_a_look_share": {"expected_clean": 0.0},
    }
    assert check_smoke(smoke_metrics(reading, filing), thresholds) == []
    for name in ("documents_placed", "exact_copies", "undo_tried"):
        misses = check_smoke(smoke_metrics(reading, {**filing, name: 0}), thresholds)
        assert misses == [f"{name}: 0 is below the minimum 1"]


def test_the_committed_smoke_recordings_are_real_ones_with_honest_thresholds():
    recs = [json.loads(p.read_text()) for p in SMOKE_RECORDINGS.glob("*.json")]
    assert len(recs) == 22
    assert all(r["engine"] != "oracle" and r["prompt_version"] in {"v3", "v4"} for r in recs)
    thresholds = load_thresholds()["smoke"]
    assert all(v < 1.0 for v in thresholds["min"].values() if isinstance(v, float))
    zeros = ("silent_misfiles_per_100", "wrong_merges", "secrets_found", "cvv_stored", "inbox_left")
    assert all(thresholds["max"][name] == 0 for name in zeros)


# -- --fill-vectors: record only the vectors a replay lacks --------------------------------------


class _FakeClient:
    digest = "ac6da0dfba84a81fdbfbaf330198c33cd77c4cdfc53e8bc50eb581914a15621d"
    asked: ClassVar[list[str]] = []

    def __init__(self, *args, **kwargs) -> None:
        pass

    def tags(self):
        return {
            "qwen3-embedding:0.6b": self.digest,
            "qwen3:4b": "359d7dd4bcdab3d86b87d73ac27966f4dbb9f5efdfcc75d34a8764a09474fae7",
        }

    def embed(self, model, texts):
        type(self).asked.extend(texts)
        return [[0.1] * 1024 for _ in texts]

    def chat_json(self, *args, **kwargs):  # the reading model must never be called
        raise AssertionError("the reading model was called")


def _smoke_copy(tmp_path: Path) -> Path:
    import shutil

    from evals.search_eval import SMOKE_DIR

    folder = tmp_path / "smoke"
    shutil.copytree(SMOKE_DIR, folder)
    victim = folder / smoke_vectors_read()[0]  # one the run reads, whatever order glob lists
    victim.unlink()
    return folder


def _fill(folder: Path) -> int:
    from evals.runner import SMOKE_RECORDINGS

    return main(
        [
            "search", "--split", "val", "--smoke", "--recordings", str(SMOKE_RECORDINGS),
            "--replay", str(folder), "--fill-vectors", "--results", str(folder.parent / "res"),
        ]
    )  # fmt: skip


def test_fill_vectors_records_only_what_is_missing(tmp_path, monkeypatch):
    monkeypatch.setattr("evals.runner.OllamaClient", _FakeClient)
    _FakeClient.asked = []
    folder = _smoke_copy(tmp_path)
    before = sorted(p.name for p in folder.glob("*.npy"))
    assert _fill(folder) == 0
    assert _FakeClient.asked  # the missing vector was embedded
    after = sorted(p.name for p in folder.glob("*.npy"))
    assert set(before) <= set(after)
    assert not list(folder.glob("*.json.tmp"))


def test_fill_vectors_refuses_a_changed_embedding_model(tmp_path, monkeypatch):
    monkeypatch.setattr("evals.runner.OllamaClient", _FakeClient)
    monkeypatch.setattr(_FakeClient, "digest", "0" * 64)
    _FakeClient.asked = []
    folder = _smoke_copy(tmp_path)
    before = sorted(p.name for p in folder.glob("*.npy"))
    assert _fill(folder) == 1
    assert sorted(p.name for p in folder.glob("*.npy")) == before
    assert _FakeClient.asked == []


def test_fill_vectors_refuses_when_the_digest_is_unknown(tmp_path, monkeypatch):
    monkeypatch.setattr("evals.runner.OllamaClient", _FakeClient)
    monkeypatch.setattr(_FakeClient, "tags", lambda self: {})
    folder = _smoke_copy(tmp_path)
    assert _fill(folder) == 1


def test_fill_vectors_refuses_a_folder_that_records_no_embedder_digest(tmp_path, monkeypatch):
    import json

    monkeypatch.setattr("evals.runner.OllamaClient", _FakeClient)
    _FakeClient.asked = []
    folder = _smoke_copy(tmp_path)
    manifest = folder / "manifest.json"
    body = json.loads(manifest.read_text())
    body["embedder"] = {"model": body["embedder"]["model"], "digest": None}
    manifest.write_text(json.dumps(body))
    before = sorted(p.name for p in folder.glob("*.npy"))
    assert _fill(folder) == 1
    assert sorted(p.name for p in folder.glob("*.npy")) == before
    assert _FakeClient.asked == []
