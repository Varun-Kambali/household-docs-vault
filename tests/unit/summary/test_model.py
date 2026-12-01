from datetime import date

from household_vault.doctypes import Area, DocType
from household_vault.summary.model import SummarySettings, summarise, valid_owner_ids
from tests.conftest import add_doc, item_id, row

TODAY = date(2026, 11, 20)
BULLET = "••••"


def test_attention_lists_expired_running_out_missing_and_no_nominee(store):
    add_doc(store, "old", "passport", {"expiry_date": "2026-10-01"}, ["x"])
    add_doc(store, "soon", "driving_licence", {"expiry_date": "2027-01-10"}, ["x"])
    add_doc(
        store, "far", "health_policy", {"end_date": "2028-01-10", "nominee": "Kavita Rao"}, ["x"]
    )
    add_doc(store, "nom", "life_policy", {"end_date": "2028-01-10"}, ["x"])
    settings = SummarySettings(checklist={"p1": [DocType.pan, DocType.passport]})
    s = summarise(store, "p1", TODAY, settings)
    assert [(r.status, r.document_id, r.doc_type) for r in s.attention] == [
        ("expired", "old", DocType.passport),
        ("running out", "soon", DocType.driving_licence),
        ("missing", None, DocType.pan),
        ("on file", "nom", DocType.life_policy),
    ]
    assert [r.reason for r in s.attention][3] == "No nominee found"
    assert s.window_days == 60 and s.generated == TODAY and s.name == "Ravi Kumar Rao"
    missing = s.attention[2]
    assert missing.rel_path is None and missing.key_details == [] and missing.due is None
    assert "far" not in {r.document_id for r in s.attention}


def test_the_window_decides_running_out(store):
    add_doc(store, "d", "driving_licence", {"expiry_date": "2027-01-10"}, ["x"])
    wide = summarise(store, "p1", TODAY, SummarySettings(window_days=90))
    narrow = summarise(store, "p1", TODAY, SummarySettings(window_days=30))
    assert [r.status for r in wide.attention] == ["running out"]
    assert narrow.attention == []
    assert narrow.window_days == 30


def test_a_row_without_a_date_says_so(store):
    add_doc(store, "inv", "tax_invoice", {"seller": "Croma"}, ["x"])
    add_doc(store, "bad", "passport", {"expiry_date": "junk"}, ["x"])
    s = summarise(store, "p1", TODAY, SummarySettings())
    got = {r.document_id: r for g in s.groups for r in g[1]}
    assert got["inv"].status == "on file" and got["inv"].due is None
    assert got["bad"].status == "on file" and got["bad"].due is None
    assert s.attention == []


def test_identifiers_show_only_their_last_four(store):
    add_doc(store, "pan", "pan", {"holder": "Ravi Kumar Rao", "number": "ABCDE1234F"}, ["x"])
    add_doc(
        store,
        "pol",
        "health_policy",
        {"insurer": "Star", "policy_number": "P/12/3456789", "nominee": "K"},
        ["x"],
    )
    s = summarise(store, "p1", TODAY, SummarySettings())
    got = {r.document_id: r for g in s.groups for r in g[1]}
    pan = dict(got["pan"].key_details)
    assert pan["number"] == f"{BULLET} 234F" and pan["holder"] == "Ravi Kumar Rao"
    assert dict(got["pol"].key_details)["policy number"] == f"{BULLET} 6789"
    dump = repr(s)
    assert "ABCDE1234F" not in dump and "3456789" not in dump


def test_a_card_shaped_number_in_any_value_is_masked(store):
    add_doc(
        store,
        "c",
        "card_front",
        {"bank": "HDFC 4111 1111 1111 1111", "card_name": "Regalia"},
        ["x"],
    )
    s = summarise(store, "p1", TODAY, SummarySettings())
    assert "4111" not in repr(s)


def _fridge(store, links):
    store.add_document(
        row(
            "fridge",
            item_id=item_id(store),
            doc_type=DocType.warranty_card,
            area="purchases",
            owner="home",
            fields={
                "brand": "LG",
                "product": "Fridge",
                "purchase_date": "2026-03-14",
                "warranty_parts": [
                    {"part": "Comprehensive", "years": 1},
                    {"part": "Compressor", "years": 10},
                ],
            },
        ),
        links,
        [],
    )


def _ids(store, person):
    s = summarise(store, person, TODAY, SummarySettings())
    return [r.document_id for g in s.groups for r in g[1]]


def test_home_has_its_own_page(store):
    _fridge(store, [])
    home = summarise(store, "home", TODAY, SummarySettings())
    found = [r for g in home.groups for r in g[1]]
    assert home.name == "Home" and [r.document_id for r in found] == ["fridge"]
    assert found[0].due == date(2036, 3, 13)  # the latest part end, the long part listed second
    assert found[0].status == "on file" and home.groups[0][0] == Area.purchases
    assert _ids(store, "p1") == [] and _ids(store, "p2") == []


def test_a_home_document_shows_on_a_person_only_when_linked(store):
    _fridge(store, [("p1", "linked")])
    assert _ids(store, "p1") == ["fridge"]
    assert _ids(store, "p2") == []


def test_valid_owner_ids_are_the_household_and_home(store):
    assert valid_owner_ids(store) == {p.id for p in store.household().people} | {"home"}
    assert "nobody" not in valid_owner_ids(store)


def test_a_type_without_a_schema_still_lists(store):
    add_doc(store, "v", "visit_recording", {"patient": "Ravi", "doctor": "Dr Rao"}, ["x"])
    s = summarise(store, "p1", TODAY, SummarySettings())
    got = {r.document_id: r for g in s.groups for r in g[1]}
    assert dict(got["v"].key_details) == {"patient": "Ravi", "doctor": "Dr Rao"}


def test_a_card_shaped_number_in_a_schemaless_type_is_masked(store):
    add_doc(store, "v", "visit_recording", {"patient": "4111 1111 1111 1111"}, ["x"])
    assert "4111 1111" not in repr(summarise(store, "p1", TODAY, SummarySettings()))


def test_a_checklist_type_with_no_area_is_skipped(store):
    s = summarise(store, "p1", TODAY, SummarySettings(checklist={"p1": [DocType.other]}))
    assert s.attention == []


def test_notes_do_not_echo_the_documents_own_identifier(store):
    add_doc(store, "pan", "pan", {"holder": "Ravi", "number": "ABCDE1234F"}, ["x"])
    store.set_notes("pan", "PAN ABCDE1234F in the red folder", "login 4111 1111 1111 1111 ok")
    s = summarise(store, "p1", TODAY, SummarySettings())
    r = next(r for g in s.groups for r in g[1])
    assert r.paper == f"PAN {BULLET} 234F in the red folder"
    assert "4111" not in r.login and r.login.startswith("login ")
    assert "ABCDE1234F" not in repr(s)


def test_notes_are_shown_as_typed_otherwise(store):
    add_doc(store, "pan", "pan", {"number": "ABCDE1234F"}, ["x"])
    store.set_notes("pan", "Steel cupboard, shelf 2", "Mobile number")
    r = next(r for g in summarise(store, "p1", TODAY, SummarySettings()).groups for r in g[1])
    assert (r.paper, r.login) == ("Steel cupboard, shelf 2", "Mobile number")


def test_non_sensitive_identifier_fields_show_whole(store):
    add_doc(store, "f16", "form_16", {"assessment_year": "2025-26", "employer": "Searce"}, ["x"])
    add_doc(store, "cs", "card_statement", {"last4": "1234", "bank": "HDFC"}, ["x"])
    s = summarise(store, "p1", TODAY, SummarySettings())
    got = {r.document_id: dict(r.key_details) for g in s.groups for r in g[1]}
    assert "2025-26" in got["f16"].values()
    assert "1234" in got["cs"].values() and f"{BULLET} 1234" not in got["cs"].values()


def _status_of(store, due, window=60):
    add_doc(store, "d", "driving_licence", {"expiry_date": due}, ["x"])
    s = summarise(store, "p1", TODAY, SummarySettings(window_days=window))
    return next(r for g in s.groups for r in g[1])


def test_due_today_runs_out_today(store):
    r = _status_of(store, "2026-11-20")
    assert (r.status, r.reason) == ("running out", "Runs out today")


def test_due_at_the_window_edge_is_still_running_out(store):
    r = _status_of(store, "2026-12-20", window=30)
    assert (r.status, r.reason) == ("running out", "Runs out in 30 days")


def test_due_one_day_past_the_window_is_on_file(store):
    assert _status_of(store, "2026-12-21", window=30).status == "on file"


def test_due_yesterday_is_expired(store):
    r = _status_of(store, "2026-11-19")
    assert (r.status, r.reason) == ("expired", "Expired")


def test_expired_and_no_nominee_is_one_row_ranked_expired(store):
    add_doc(store, "p", "life_policy", {"end_date": "2026-10-01"}, ["x"])
    add_doc(store, "q", "passport", {"expiry_date": "2026-11-25"}, ["x"])
    s = summarise(store, "p1", TODAY, SummarySettings())
    assert [r.document_id for r in s.attention].count("p") == 1
    first = s.attention[0]
    assert first.document_id == "p" and first.status == "expired"
    assert first.reason == "Expired; no nominee found"
    assert s.attention[1].document_id == "q"


def test_a_checklist_type_held_by_another_person_is_still_missing(store):
    add_doc(store, "pp", "passport", {"expiry_date": "2030-01-01"}, ["x"], owner="p2")
    s = summarise(store, "p1", TODAY, SummarySettings(checklist={"p1": [DocType.passport]}))
    assert [(r.status, r.document_id) for r in s.attention] == [("missing", None)]


def test_a_warranty_with_an_unreadable_purchase_date_has_no_due(store):
    add_doc(
        store,
        "w",
        "warranty_card",
        {"purchase_date": "junk", "warranty_parts": [{"part": "All", "years": 2}]},
        ["x"],
    )
    s = summarise(store, "p1", TODAY, SummarySettings())
    r = next(r for g in s.groups for r in g[1])
    assert r.due is None and r.status == "on file" and s.attention == []


def test_a_persons_own_and_linked_documents_only(store):
    add_doc(store, "mine", "passport", {"expiry_date": "2030-01-01"}, ["x"], owner="p1")
    add_doc(store, "theirs", "passport", {"expiry_date": "2030-01-01"}, ["x"], owner="p2")
    store.add_document(
        row(
            "shared",
            item_id=item_id(store),
            doc_type=DocType.health_policy,
            owner="p2",
            fields={"nominee": "x"},
        ),
        [("p2", "owner"), ("p1", "linked")],
        [],
    )

    def ids(p):
        return sorted(
            r.document_id
            for g in summarise(store, p, TODAY, SummarySettings()).groups
            for r in g[1]
        )

    assert ids("p1") == ["mine", "shared"]
    assert ids("p2") == ["shared", "theirs"]


def test_groups_follow_area_order_and_rows_sort_by_due_then_label(store):
    add_doc(store, "b", "passport", {"expiry_date": "2031-01-01"}, ["x"])
    add_doc(store, "a", "driving_licence", {"expiry_date": "2029-01-01"}, ["x"])
    add_doc(store, "h", "health_policy", {"end_date": "2027-06-01", "nominee": "x"}, ["x"])
    s = summarise(store, "p1", TODAY, SummarySettings())
    assert [g[0] for g in s.groups] == [Area.insurance, Area.identity]
    assert [r.document_id for r in s.groups[1][1]] == ["a", "b"]


def test_paper_and_login_come_from_the_notes(store):
    add_doc(store, "d", "passport", {"expiry_date": "2030-01-01"}, ["x"])
    store.set_notes("d", "Steel cupboard", "Mobile number")
    s = summarise(store, "p1", TODAY, SummarySettings())
    r = s.groups[0][1][0]
    assert (r.paper, r.login) == ("Steel cupboard", "Mobile number")
    assert r.rel_path == "Ravi Kumar Rao/Insurance/d.pdf"


def test_amounts_and_dates_read_the_way_answers_write_them(store):
    add_doc(
        store,
        "inv",
        "tax_invoice",
        {"seller": "Croma", "product": "Fridge", "amount": "1,00,000"},
        ["x"],
    )
    add_doc(store, "pol", "health_policy", {"insurer": "Star", "end_date": "2028-01-10"}, ["x"])
    s = summarise(store, "p1", TODAY, SummarySettings())
    got = {r.document_id: dict(r.key_details) for g in s.groups for r in g[1]}
    assert got["inv"]["amount"] == "Rs 1,00,000"
    assert got["pol"]["end date"] == "10 Jan 2028"


def test_a_no_claim_bonus_reads_as_a_percent(store, monkeypatch):
    from household_vault.summary import model

    key = {**model.KEY_FIELDS, DocType.vehicle_policy: ("insurer", "ncb_percent")}
    monkeypatch.setattr(model, "KEY_FIELDS", key)
    add_doc(store, "veh", "vehicle_policy", {"insurer": "ICICI", "ncb_percent": "20"}, ["x"])
    s = summarise(store, "p1", TODAY, SummarySettings())
    got = {r.document_id: dict(r.key_details) for g in s.groups for r in g[1]}
    assert got["veh"]["no claim bonus percent"] == "20%"


def _paper(store, text):
    if not store.documents_of_type(DocType.health_policy):
        add_doc(store, "pol", "health_policy", {"insurer": "Star"}, ["x"])
    store.set_notes("pol", text, "")
    return next(
        r for g in summarise(store, "p1", TODAY, SummarySettings()).groups for r in g[1]
    ).paper


def test_a_gstin_typed_in_a_note_is_masked(store):
    assert "22AAAAA0000A1Z5" not in _paper(store, "firm 22AAAAA0000A1Z5 filed")
    assert _paper(store, "firm 22AAAAA0000A1Z5 filed").startswith("firm ")


def test_a_pan_typed_in_a_note_is_masked(store):
    assert "ABCDE1234F" not in _paper(store, "pan ABCDE1234F")


def test_an_aadhaar_typed_in_a_note_is_masked(store):
    for typed in ("2345 6789 0123", "2345-6789-0123", "2345.6789.0123", "2345/6789/0123"):
        paper = _paper(store, f"id {typed} ok")
        assert "6789" not in paper and "0123" in paper


def test_a_long_digit_run_in_a_note_is_masked(store):
    paper = _paper(store, "ref 123456789012 here")
    assert "123456789" not in paper and paper.endswith("here")


def test_a_cvv_after_a_card_number_is_masked_with_it(store):
    paper = _paper(store, "card 4111 1111 1111 1111 123 done")
    assert "4111" not in paper and "1111 1111" not in paper


def test_a_short_number_in_a_note_stays(store):
    assert _paper(store, "shelf 2, room 14") == "shelf 2, room 14"


def test_date_missing_is_true_only_for_a_dated_type_whose_date_was_not_found(store):
    add_doc(store, "bad", "passport", {"expiry_date": "junk"}, ["x"])
    add_doc(store, "ok", "driving_licence", {"expiry_date": "2030-01-10"}, ["x"])
    add_doc(store, "inv", "tax_invoice", {"seller": "Croma"}, ["x"])
    add_doc(
        store,
        "w",
        "warranty_card",
        {"purchase_date": "junk", "warranty_parts": [{"part": "All", "years": 2}]},
        ["x"],
    )
    add_doc(store, "card", "card_front", {"expiry": "??"}, ["x"])
    s = summarise(store, "p1", TODAY, SummarySettings(checklist={"p1": [DocType.pan]}))
    got = {r.document_id: r for g in s.groups for r in g[1]}
    assert got["bad"].date_missing and got["w"].date_missing and got["card"].date_missing
    assert not got["ok"].date_missing and not got["inv"].date_missing
    missing = next(r for r in s.attention if r.status == "missing")
    assert not missing.date_missing
