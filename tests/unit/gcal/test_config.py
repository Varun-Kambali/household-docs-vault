"""The script's address and secret: what is accepted, and how the file is kept."""

import os
import stat

import pytest

from household_vault.gcal.config import GcalConfig, load, remove, save, valid_secret, valid_url

URL = "https://script.google.com/macros/s/AKfycbTESTTESTTESTTESTTEST_-0123/exec"
SECRET = "ab" * 32


def test_only_a_deployed_scripts_address_is_accepted():
    assert valid_url(URL)
    for wrong in (
        "",
        URL.replace("https", "http"),
        URL.replace("/exec", "/dev"),
        URL + "?x=1",
        URL + "\n",
        URL.replace("script.google.com", "script.google.com.example.com"),
        URL.replace("script.google.com", "user@script.google.com"),
        URL.replace("script.google.com", "script.google.com:8443"),
        URL.replace("/macros/s/", "/macros/s/../"),
        "https://script.google.com/home/projects/abcdefghijklmnopqrstuvwxyz/edit",
    ):
        assert not valid_url(wrong), wrong


def test_only_a_secret_in_the_scripts_own_shape_is_accepted():
    assert valid_secret(SECRET)
    for wrong in ("", SECRET[:-1], SECRET + "0", SECRET.upper(), "g" * 64, SECRET + "\n"):
        assert not valid_secret(wrong)


def test_save_load_and_remove(tmp_path):
    path = tmp_path / "app" / "gcal.json"
    assert load(path) is None
    save(path, GcalConfig(URL, SECRET))
    assert load(path) == GcalConfig(URL, SECRET)
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    other = GcalConfig(URL.replace("0123/", "4567/"), "f" * 64)
    save(path, other)
    assert load(path) == other
    assert [p.name for p in path.parent.iterdir()] == ["gcal.json"], "no temporary file is left"
    assert remove(path) is True
    assert load(path) is None and remove(path) is False


def test_a_file_open_to_others_is_tightened(tmp_path):
    path = tmp_path / "gcal.json"
    save(path, GcalConfig(URL, SECRET))
    os.chmod(path, 0o644)
    assert load(path) is not None
    assert stat.S_IMODE(path.stat().st_mode) == 0o600


@pytest.mark.parametrize(
    "text",
    ["", "[]", "{}", '{"url": 1, "secret": 2}', f'{{"url": "http://x", "secret": "{SECRET}"}}'],
)
def test_a_damaged_file_counts_as_not_connected_and_is_not_quoted(tmp_path, caplog, text):
    path = tmp_path / "gcal.json"
    path.write_text(text)
    assert load(path) is None
    assert "could not be read" in caplog.text and SECRET not in caplog.text


def test_a_symlink_is_refused(tmp_path):
    target = tmp_path / "elsewhere.json"
    save(target, GcalConfig(URL, SECRET))
    link = tmp_path / "gcal.json"
    link.symlink_to(target)
    assert load(link) is None
    with pytest.raises(OSError, match="symlink"):
        save(link, GcalConfig(URL, SECRET))


def test_the_address_and_secret_are_not_in_the_repr():
    text = repr(GcalConfig(URL, SECRET))
    assert URL not in text and SECRET not in text


def test_save_refuses_what_it_would_not_load(tmp_path):
    for config in (GcalConfig("https://example.com", SECRET), GcalConfig(URL, "short")):
        with pytest.raises(ValueError, match="not valid"):
            save(tmp_path / "gcal.json", config)
    assert not (tmp_path / "gcal.json").exists()
