"""The leak scan over everything the app writes, and the redaction that keeps numbers out of
logs. Cards here are the networks' published test numbers; a number that is not one is built at
runtime."""

import io
import logging

from reportlab.pdfgen import canvas

from household_vault.checks import TEST_CARD_NUMBERS, luhn_valid
from household_vault.leakscan import (
    install_log_redaction,
    redact,
    scan_outputs,
    scan_text,
    unscanned_files,
    waiting_original_paths,
)
from household_vault.vaultroot import SECRETS_FILE

VISA = "4111111111111111"


def _other_card() -> str:
    """A 16-digit number that passes Luhn and is not a published test number."""
    body = "453201511283036"
    return body + next(d for d in "0123456789" if luhn_valid(body + d))


def test_app_output_scan_counts_test_cards_and_redacts(vault, settings):
    assert scan_text("4111 1111 1111 1111", allow_test_cards=False)
    assert scan_text("4111 1111 1111 1111", allow_test_cards=True) == []
    assert redact("card 4111111111111111 ok") == "card XXXXXXXXXXXX1111 ok"
    (settings.log_dir / "vault.log").write_text("oops 4111111111111111")
    assert scan_outputs(vault, settings.db_path, settings.log_dir)


def test_descriptions_show_only_the_last_four():
    (hit,) = scan_text(f"x {VISA} y", allow_test_cards=False)
    assert hit == "card-shaped XXXXXXXXXXXX1111"


def test_redact_keeps_the_separators_and_covers_every_hit():
    assert redact("4111-1111-1111-1111") == "XXXX-XXXX-XXXX-1111"
    assert redact("a 5555555555554444 b 378282246310005") == (
        "a XXXXXXXXXXXX4444 b XXXXXXXXXXX0005"
    )
    assert redact("no numbers here, 2026-11-20") == "no numbers here, 2026-11-20"


def test_every_published_test_number_is_redacted():
    for number in TEST_CARD_NUMBERS:
        assert number[:-4] not in redact(f"n={number}")


def test_the_log_filter_redacts_messages_and_arguments(caplog):
    install_log_redaction()
    log = logging.getLogger("household_vault.test_redaction")
    with caplog.at_level(logging.INFO, logger=log.name):
        log.info("read %s and 4111111111111111", _other_card())
    assert VISA[:-4] not in caplog.text
    assert _other_card()[:-4] not in caplog.text
    assert "XXXXXXXXXXXX" in caplog.text


def test_the_scan_reads_vault_text_pdf_text_and_leaves_the_secrets_file(vault, settings):
    vault.mkdirs("Home/Notes")
    vault.write_atomic("Home/Notes/note.txt", f"card {VISA}".encode())
    vault.write_atomic(SECRETS_FILE, VISA.encode())  # stands for the encrypted file
    hits = scan_outputs(vault, settings.db_path, settings.log_dir)
    assert hits == ["Home/Notes/note.txt: card-shaped XXXXXXXXXXXX1111"]

    buf = io.BytesIO()
    pdf = canvas.Canvas(buf)
    pdf.drawString(50, 700, f"number {_other_card()}")
    pdf.save()
    vault.write_atomic("Home/Notes/page.pdf", buf.getvalue())
    vault.unlink("Home/Notes/note.txt")
    (hit,) = scan_outputs(vault, settings.db_path, settings.log_dir)
    assert hit.startswith("Home/Notes/page.pdf: card-shaped XXXXXXXXXXXX")
    assert _other_card()[:-4] not in hit


def test_images_are_listed_as_not_scanned(vault):
    vault.write_atomic("Inbox/a.jpg", b"\xff\xd8\xff")
    vault.write_atomic("Inbox/b.txt", b"hello")
    assert unscanned_files(vault) == ["Inbox/a.jpg"]


def test_the_scan_reads_the_database_bytes_and_every_text_column(vault, settings, store):
    store.conn.execute("create table scratch (id integer primary key, body text)")
    store.conn.execute("insert into scratch (body) values (?)", (f"see {_other_card()}",))
    hits = scan_outputs(vault, settings.db_path, settings.log_dir)
    assert any("scratch" in h and _other_card()[:-4] not in h for h in hits)


def test_the_scan_finds_a_known_secret_with_spaces_removed(vault, settings):
    secret = "9876 5432 1098"
    (settings.log_dir / "a.log").write_text("the number was 98765432 1098 here")
    hits = scan_outputs(vault, settings.db_path, settings.log_dir, known_secrets=[secret])
    assert len(hits) == 1 and "9876" not in hits[0] and hits[0].startswith("a.log")
    assert "1098" in hits[0]


def test_a_known_password_is_reported_without_its_value(vault, settings):
    (settings.log_dir / "a.log").write_text("pw=correct-horse-battery")
    (hit,) = scan_outputs(
        vault, settings.db_path, settings.log_dir, known_secrets=["correct-horse-battery"]
    )
    assert "correct" not in hit


def test_a_clean_world_has_no_hits(vault, settings):
    vault.write_atomic("Home/ok.json", b'{"x": 1.12345678901234}')
    assert scan_outputs(vault, settings.db_path, settings.log_dir) == []


def _logger_with_plain_handler(name: str):
    buf = io.StringIO()
    handler = logging.StreamHandler(buf)
    handler.setFormatter(logging.Formatter("%(message)s"))
    log = logging.getLogger(name)
    log.handlers = [handler]
    log.propagate = False
    log.setLevel(logging.DEBUG)
    return log, buf


def test_redact_hides_a_misread_number_and_spaced_or_dotted_forms():
    assert redact("misread 4111111111111112") == "misread XXXXXXXXXXXX1112"
    assert redact("4111 1111 1111 1111") == "XXXX XXXX XXXX 1111"
    assert redact("4111.1111.1111.1111") == "XXXX.XXXX.XXXX.1111"
    assert redact("version 1.2.3 on 2026-11-20 took 0.12345678901234 s") == (
        "version 1.2.3 on 2026-11-20 took 0.12345678901234 s"
    )


def test_redact_hides_digits_after_a_cvv_cvc_cid_or_pin_label():
    assert redact("cvv 737 and CVV: 1234") == "cvv XXX and CVV: XXXX"
    assert redact("cvc=123, Cid 4567, PIN 9876") == "cvc=XXX, Cid XXXX, PIN XXXX"
    assert redact("pinned 12 items") == "pinned 12 items"


def test_redact_hides_the_secrets_it_is_given():
    assert redact(f"master {MASTER} here", secrets=[MASTER]) == "master [removed] here"


MASTER = "synthetic-master-password"


def test_the_handler_redacts_the_final_text_including_a_traceback():
    install_log_redaction(lambda: [MASTER])
    log, buf = _logger_with_plain_handler("household_vault.t_tb")
    try:
        raise ValueError("bad card 5555555555554444 and " + MASTER)
    except ValueError:
        log.exception("failed")
    log.info("extra", extra={"number": "4111111111111111"})
    out = buf.getvalue()
    assert "5555555555554444" not in out and MASTER not in out
    assert "XXXXXXXXXXXX4444" in out and "Traceback" in out


def test_a_bad_format_call_does_not_raise_and_is_still_redacted():
    install_log_redaction()
    log, buf = _logger_with_plain_handler("household_vault.t_bad")
    log.warning("two args %s %s 4111111111111111", 1)
    assert "4111111111111111" not in buf.getvalue()


def test_the_scan_finds_digits_after_a_cvv_label(vault, settings):
    vault.write_atomic("Home/note.txt", b"the cvv 737 was here")
    (hit,) = scan_outputs(vault, settings.db_path, settings.log_dir)
    assert hit == "Home/note.txt: digits after a cvv, cvc, cid or pin label"
    vault.write_atomic("Home/note.txt", b"the cvv XXX was here")
    assert scan_outputs(vault, settings.db_path, settings.log_dir) == []


def test_a_card_record_is_scanned_for_any_long_digit_run(vault, settings):
    vault.mkdirs("_system/records")
    sha = "a123456789012345678901234567890123456789012345678901234567890123"
    body = f'{{"doc_type": "card_front", "sha256": "{sha}", "text": "4111111111111112"}}'
    vault.write_atomic("_system/records/a.json", body.encode())
    vault.write_atomic("Home/other.txt", b"order 4111111111111112")
    hits = scan_outputs(vault, settings.db_path, settings.log_dir)
    assert hits == ["_system/records/a.json: card-shaped XXXXXXXXXXXX1112"]


def test_the_database_card_columns_are_scanned_for_any_long_digit_run(vault, settings, store):
    store.conn.execute(
        "insert into items (sha256, original_name, origin, state, created_at, updated_at, reading)"
        " values ('a', 'a.jpg', 'inbox', 'queued', 'x', 'x', ?)",
        ('{"lines": ["4111111111111112"]}',),
    )
    hits = scan_outputs(vault, settings.db_path, settings.log_dir)
    assert any(h.startswith("vault.db:items.reading") for h in hits)


def test_an_id_made_only_of_digits_is_not_a_card_number_in_a_card_record(vault, settings):
    vault.mkdirs("_system/records")
    body = '{"doc_type": "card_front", "secret_ref": "12345678-1234-1234-1234-123456789012"}'
    vault.write_atomic("_system/records/b.json", body.encode())
    assert scan_outputs(vault, settings.db_path, settings.log_dir) == []


def test_a_formatter_that_reads_the_args_still_works_and_its_line_is_redacted():
    install_log_redaction()

    class AccessFormatter(logging.Formatter):
        def format(self, record):
            client, request = record.args[0], record.args[1]
            return f"{client} - {request}"

    buf = io.StringIO()
    handler = logging.StreamHandler(buf)
    handler.setFormatter(AccessFormatter())
    log = logging.getLogger("household_vault.t_access")
    log.handlers = [handler]
    log.propagate = False
    log.setLevel(logging.INFO)
    log.info('%s - "%s"', "4111111111111111", "GET /x")
    assert buf.getvalue().strip() == "XXXXXXXXXXXX1111 - GET /x"


def _luhn_check_digit(body: str) -> str:
    return next(d for d in "0123456789" if luhn_valid(body + d))


def test_values_that_sit_side_by_side_in_the_database_file_do_not_join_into_a_number(
    vault, settings, store
):
    """A hash tail and a date (or any two values) are stored back to back; a scan over the raw
    file would read their digits as one number that passes the card check by chance."""
    first = "x1234567890123"
    second = _luhn_check_digit("1234567890123") + "z"
    assert not luhn_valid("1234567890123")
    store.conn.execute("create table scratch (id integer primary key, a text, b text)")
    store.conn.execute("insert into scratch (a, b) values (?, ?)", (first, second))
    raw = "".join(
        p.read_bytes().decode("latin-1")
        for p in (settings.db_path, settings.db_path.with_name("vault.db-wal"))
        if p.is_file()
    )
    assert scan_text(raw, allow_test_cards=False)  # the raw bytes do join into a number
    assert scan_outputs(vault, settings.db_path, settings.log_dir) == []


def test_a_known_card_number_in_a_deleted_row_is_still_found_in_the_file(vault, settings, store):
    store.conn.execute("create table scratch (id integer primary key, body text)")
    store.conn.execute("insert into scratch (body) values (?)", (f"n {VISA}",))
    store.conn.execute("insert into scratch (body) values (?)", ("n 4111 1111 1111 1111",))
    store.conn.execute("insert into scratch (body) values (?)", ("n 4111-1111-1111-1111",))
    store.conn.execute("delete from scratch")
    hits = scan_outputs(vault, settings.db_path, settings.log_dir, known_secrets=[VISA])
    files = {h.split(":")[0] for h in hits if "known secret" in h}
    assert files & {"vault.db", "vault.db-wal"}
    assert all(VISA[:-4] not in h for h in hits)


def test_a_known_password_in_the_wal_is_found_without_its_value(vault, settings, store):
    store.conn.execute("create table scratch (id integer primary key, body text)")
    store.conn.execute("insert into scratch (body) values (?)", ("pw=correct-horse-battery",))
    hits = scan_outputs(
        vault, settings.db_path, settings.log_dir, known_secrets=["correct-horse-battery"]
    )
    assert hits and all("correct" not in h for h in hits)


def test_a_misread_number_in_a_card_text_column_is_still_flagged(vault, settings, store):
    misread = "4111111111111112"
    assert not luhn_valid(misread)
    store.conn.execute(
        "insert into items (sha256, original_name, origin, state, created_at, updated_at, reading)"
        " values ('a', 'a.jpg', 'inbox', 'queued', 'x', 'x', ?)",
        (f'{{"lines": ["{misread}"]}}',),
    )
    hits = scan_outputs(vault, settings.db_path, settings.log_dir)
    assert any(h.startswith("vault.db:items.reading") and h.endswith("1112") for h in hits)


def _scan_log(vault, settings, text):
    (settings.log_dir / "vault.log").write_text(text)
    return scan_outputs(vault, settings.db_path, settings.log_dir)


def _padded(core: str, length: int, fill: str = "cdef0123456789abcdef" * 4) -> str:
    """`core` inside a lowercase hex token of `length` characters that holds a letter."""
    head = "ab"
    return (head + core + fill)[:length]


def test_a_document_id_or_hash_is_not_an_aadhaar_number(vault, settings):
    """A uuid4 hex id (32) and a sha256 (64) can hold a 12-digit run that passes the Aadhaar
    check by chance. The strip applies to every caller of scan_outputs."""
    import uuid

    from tests.conftest import valid_aadhaar

    number = valid_aadhaar()
    uuid_hex = _padded(number, 32)
    sha = _padded(number, 64)
    dashed = str(uuid.UUID(uuid_hex))
    assert (len(uuid_hex), len(sha)) == (32, 64) and number not in dashed
    for token in (uuid_hex, sha):
        assert _scan_log(vault, settings, f'{{"id": "{token}"}}') == []
    assert _scan_log(vault, settings, f"number {number} here") == [
        f"vault.log: Aadhaar-shaped {'X' * 8}{number[-4:]}"
    ]


def test_the_hex_strip_does_not_hide_numbers_in_other_long_tokens(vault, settings):
    from household_vault.leakscan import _HEX_TOKEN
    from tests.conftest import valid_aadhaar

    card = _other_card()
    number = valid_aadhaar()
    # the pattern leaves alone: a bare 32-digit run (two cards pasted together), 33 and 31 hex
    # characters, a token with a letter that is not hex or in capitals, a longer token
    blob = ("9" * 8) + card + ("9" * 8)
    assert len(blob) == 32
    for token in (blob, _padded(number, 33), _padded(number, 31), "g" + _padded(number, 31)):
        assert _HEX_TOKEN.sub("", f"x {token} y") == f"x {token} y"
    upper = f"x {_padded(number, 32).upper()} y"
    assert _HEX_TOKEN.sub("", upper) == upper
    # and the scan still finds the number in a token that is not an id
    for token in (_padded(number, 33), "g" + _padded(number, 31)):
        found = _scan_log(vault, settings, f"x {token} y")
        assert f"vault.log: Aadhaar-shaped {'X' * 8}{number[-4:]}" in found
    # a card in groups beside the digit blob is still found
    grouped = " ".join(card[i : i + 4] for i in range(0, 16, 4))
    assert _scan_log(vault, settings, f"{blob} then {grouped}") == [
        f"vault.log: card-shaped {'X' * 12}{card[-4:]}"
    ]


# -- an untouched original that is waiting on a question ------------------------------------------


def _card_pdf(number: str = VISA, note: str = "") -> bytes:
    buf = io.BytesIO()
    page = canvas.Canvas(buf)
    page.drawString(72, 700, f"Card {number} {note}".strip())
    page.save()
    return buf.getvalue()


def _sha(data: bytes) -> str:
    import hashlib

    return hashlib.sha256(data).hexdigest()


def test_an_inbox_original_waiting_on_a_question_is_not_a_hit(vault, settings):
    data = _card_pdf()
    vault.write_atomic("Inbox/card.pdf", data)
    assert scan_outputs(vault, settings.db_path, settings.log_dir)  # scanned by default
    waiting = {"Inbox/card.pdf": _sha(data)}
    assert scan_outputs(vault, settings.db_path, settings.log_dir, waiting_originals=waiting) == []
    assert waiting_original_paths(vault, waiting) == ["Inbox/card.pdf"]


def test_the_same_inbox_file_with_one_byte_changed_is_a_hit(vault, settings):
    waiting = {"Inbox/card.pdf": _sha(_card_pdf())}
    vault.write_atomic("Inbox/card.pdf", _card_pdf(note="x"))
    assert scan_outputs(vault, settings.db_path, settings.log_dir, waiting_originals=waiting)
    assert waiting_original_paths(vault, waiting) == []


def test_a_leftover_inbox_original_with_nothing_waiting_is_a_hit(vault, settings):
    vault.write_atomic("Inbox/card.pdf", _card_pdf())
    hits = scan_outputs(vault, settings.db_path, settings.log_dir, waiting_originals=())
    assert any(h.startswith("Inbox/card.pdf:") for h in hits)


def test_the_same_bytes_outside_the_inbox_are_a_hit(vault, settings):
    data = _card_pdf()
    vault.mkdirs("Home/Cards")
    vault.write_atomic("Home/Cards/card.pdf", data)
    vault.mkdirs("Inbox/sub")
    vault.write_atomic("Inbox/sub/card.pdf", data)
    hits = scan_outputs(
        vault,
        settings.db_path,
        settings.log_dir,
        waiting_originals={"Home/Cards/card.pdf": _sha(data)},
    )
    assert {h.split(":")[0] for h in hits} == {"Home/Cards/card.pdf", "Inbox/sub/card.pdf"}
    assert waiting_original_paths(vault, {"Inbox/sub/card.pdf": _sha(data)}) == []


def test_database_log_and_record_hits_ignore_waiting_originals(vault, settings, store):
    data = _card_pdf()
    waiting = {"Inbox/card.pdf": _sha(data)}
    (settings.log_dir / "vault.log").write_text(f"oops {VISA}")
    store.conn.execute("create table scratch (id integer primary key, body text)")
    store.conn.execute("insert into scratch (body) values (?)", (f"n {VISA}",))
    vault.mkdirs("Home/Records")
    vault.write_atomic("Home/Records/r.json", f'{{"number": "{VISA}"}}'.encode())
    hits = scan_outputs(vault, settings.db_path, settings.log_dir, waiting_originals=waiting)
    where = {h.split(":")[0] for h in hits}
    assert {"vault.log", "vault.db", "Home/Records/r.json"} <= where
    assert any(h.startswith("vault.db:scratch.body") for h in hits)


def test_only_the_waiting_items_own_path_is_skipped_not_an_identical_leftover(vault, settings):
    data = _card_pdf()
    vault.write_atomic("Inbox/held.pdf", data)
    vault.write_atomic("Inbox/leftover.pdf", data)
    waiting = {"Inbox/held.pdf": _sha(data)}
    hits = scan_outputs(vault, settings.db_path, settings.log_dir, waiting_originals=waiting)
    assert {h.split(":")[0] for h in hits} == {"Inbox/leftover.pdf"}
    assert waiting_original_paths(vault, waiting) == ["Inbox/held.pdf"]


def test_the_skipped_count_leaves_out_photos_the_scan_never_reads(vault):
    photo = b"\xff\xd8\xff photo"
    vault.write_atomic("Inbox/card.jpg", photo)
    pdf = _card_pdf()
    vault.write_atomic("Inbox/card.pdf", pdf)
    waiting = {"Inbox/card.jpg": _sha(photo), "Inbox/card.pdf": _sha(pdf)}
    assert waiting_original_paths(vault, waiting) == ["Inbox/card.pdf"]


def test_a_nightly_backup_is_scanned_value_by_value_like_the_live_database(world):
    """Two stored values whose digits sit side by side in the database file must not join into a
    card-shaped number in its backup copy."""
    from datetime import date

    from household_vault import nightly

    with world.store.lock:
        world.store.conn.execute(
            "insert into settings (key, value) values ('4111', '111111111111')"
        )
    nightly.run(world.vault, world.store, date(2026, 11, 20))
    db_path = world.db_dir / "vault.db"
    assert scan_outputs(world.vault, db_path, world.db_dir / "nologs") == []


def test_a_known_secret_in_a_backup_copy_is_found(world):
    from datetime import date

    from household_vault import nightly

    world.store.set_setting("note", "locker code 987654321012")
    nightly.run(world.vault, world.store, date(2026, 11, 20))
    hits = scan_outputs(
        world.vault, world.db_dir / "vault.db", world.db_dir / "nologs", ["987654321012"]
    )
    assert any(h.startswith("_system/backup/") and "known secret" in h for h in hits)


def test_a_wal_mode_backup_copy_is_read_value_by_value(world):
    """A nightly copy written by an earlier version keeps the live database's WAL header (bytes
    18 and 19 are 2), which SQLite refuses to open from memory. The scan sets them to 1 on its
    own copy so it can read every value."""
    from datetime import date

    from household_vault import nightly
    from household_vault.leakscan import _texts_of_bytes

    world.store.set_setting("probe", "a known value")
    nightly.run(world.vault, world.store, date(2026, 11, 20))
    data = bytearray(world.vault.read_bytes("_system/backup/vault-2026-11-20.db"))
    data[18:20] = b"\x02\x02"  # as the earlier copies were written
    data = bytes(data)
    assert ("settings.value", "a known value") in _texts_of_bytes(data)
    assert (data[18], data[19]) == (2, 2)  # the caller's bytes are not changed


def test_a_card_number_only_in_a_backup_copy_is_reported(world):
    from datetime import date

    from household_vault import nightly
    from household_vault.checks import TEST_CARD_NUMBERS

    card = sorted(TEST_CARD_NUMBERS)[0]
    spaced = " ".join(card[i : i + 4] for i in range(0, len(card), 4))
    world.store.set_setting("probe", spaced)
    nightly.run(world.vault, world.store, date(2026, 11, 20))
    world.store.set_setting("probe", "gone now")  # out of the live database, still in the copy
    hits = scan_outputs(world.vault, world.db_dir / "vault.db", world.db_dir / "nologs")
    assert any(h.startswith("_system/backup/") and "settings" in h for h in hits), hits


def test_a_backup_copy_that_cannot_be_read_is_a_hit(world):
    world.vault.mkdirs("_system/backup")
    world.vault.write_atomic("_system/backup/vault-2026-11-21.db", b"not a database at all" * 50)
    hits = scan_outputs(world.vault, world.db_dir / "vault.db", world.db_dir / "nologs")
    assert "_system/backup/vault-2026-11-21.db: backup copy could not be read" in hits


def test_three_digits_inside_a_hash_are_not_the_cvv(vault, settings, store):
    """About one hash in seventy holds the three digits of a given CVV by chance."""
    store.conn.execute("create table scratch (id integer primary key, hash text, body text)")
    row = ("ab737" + "c0" * 29 + "d", "ab737c0d" * 2)  # a session's hash, and a device's id
    assert [len(value) for value in row] == [64, 16]
    store.conn.execute("insert into scratch (hash, body) values (?, ?)", row)

    def hits(*secrets: str) -> set[str]:
        found = scan_outputs(vault, settings.db_path, settings.log_dir, known_secrets=secrets)
        return {h.partition(": ")[0] for h in found}

    assert hits("737") == set()
    # A longer secret is looked for everywhere, and the CVV everywhere but in such a token.
    assert "vault.db:scratch.hash" in hits("737c0c0c0")
    for leak in ("737", "09/29 737", "7 3 7", "the back says 737.", "bad737", f"{row[0]} 737"):
        store.conn.execute("update scratch set body = ?", (leak,))
        assert "vault.db:scratch.body" in hits("737"), leak
