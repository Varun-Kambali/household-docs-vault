"""What-we-have routes: one person's summary and the settings behind it (the checklist of types
each person should have, and how many days ahead counts as running out)."""

from datetime import date

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import JSONResponse

from household_vault.api.models import (
    ChecklistIO,
    ChecklistOut,
    KeyDetailOut,
    SummaryGroupOut,
    SummaryOut,
    SummaryRowOut,
    SummarySettingsIO,
)
from household_vault.api.pages import _hostname, is_mac_request
from household_vault.app_state import AppState
from household_vault.doctypes import AREA, DocType
from household_vault.periods import local_today
from household_vault.reveal import RevealFailed
from household_vault.search.vocab import TYPE_LABELS
from household_vault.summary.checklist import (
    WINDOW_KEY,
    load_checklist,
    load_window,
    save_checklist,
)
from household_vault.summary.model import (
    Row,
    Summary,
    load_summary_settings,
    summarise,
    valid_owner_ids,
)
from household_vault.summary.pdf import summary_path
from household_vault.vaultroot import VaultPathError

NO_PERSON = "That person is not in the household."
PDF_NOT_HERE = (
    "Show the PDF works only on the Mac that holds the vault. The PDF is at the path shown above."
)
PDF_NOT_OPENED = "The folder did not open. The PDF is at the path shown above."
NO_PDF = "No What we have page yet. It is written after the next filing or tonight."


def _row(r: Row) -> SummaryRowOut:
    return SummaryRowOut(
        document_id=r.document_id,
        doc_type=r.doc_type.value,
        type_label=TYPE_LABELS[r.doc_type],
        area=r.area.value,
        status=r.status,
        key_details=[
            KeyDetailOut(label=k, value=v, identifier=k in r.identifier_labels)
            for k, v in r.key_details
        ],
        due=r.due,
        paper=r.paper,
        login=r.login,
        rel_path=r.rel_path,
        reason=r.reason,
        date_missing=r.date_missing,
    )


def summary_out(s: Summary, pdf_path: str, pdf_exists: bool) -> SummaryOut:
    return SummaryOut(
        person_id=s.person_id,
        name=s.name,
        attention=[_row(r) for r in s.attention],
        groups=[SummaryGroupOut(area=a.value, rows=[_row(r) for r in rs]) for a, rs in s.groups],
        window_days=s.window_days,
        generated=s.generated,
        pdf_path=pdf_path,
        pdf_exists=pdf_exists,
    )


def add_summary_routes(app: FastAPI, state: AppState) -> None:
    store = state.store

    def today() -> date:
        return local_today(state.worker.clock)

    @app.get("/v1/people/{person_id}/what-we-have")
    def what_we_have(person_id: str) -> SummaryOut:
        if person_id not in valid_owner_ids(store):
            raise HTTPException(404, NO_PERSON)
        summary = summarise(store, person_id, today(), load_summary_settings(store))
        rel = summary_path(person_id, store.household())
        try:
            exists = state.vault.exists(rel)
        except VaultPathError:
            exists = False
        return summary_out(summary, rel, exists)

    @app.post("/v1/people/{person_id}/what-we-have/reveal", response_model=None)
    def reveal_what_we_have(person_id: str, request: Request) -> Response:
        if person_id not in valid_owner_ids(store):
            raise HTTPException(404, NO_PERSON)
        if not is_mac_request(_hostname(request.headers.get("host", ""))):
            return JSONResponse(status_code=409, content={"detail": PDF_NOT_HERE})
        try:
            rel = summary_path(person_id, store.household())
            if not state.vault.exists(rel):
                raise HTTPException(404, NO_PDF)
            target = state.vault.path(rel)
        except VaultPathError:
            raise HTTPException(404, NO_PDF) from None
        try:
            state.revealer.reveal(target)
        except RevealFailed:
            return JSONResponse(status_code=409, content={"detail": PDF_NOT_OPENED})
        return Response(status_code=204)

    @app.get("/v1/settings/checklist")
    def get_checklist() -> ChecklistOut:
        return ChecklistOut(
            checklist={p: [t.value for t in ts] for p, ts in load_checklist(store).items()}
        )

    @app.put("/v1/settings/checklist")
    def put_checklist(body: ChecklistIO) -> ChecklistOut:
        people = valid_owner_ids(store)
        parsed: dict[str, list[DocType]] = {}
        for person, names in body.checklist.items():
            if person not in people:
                raise HTTPException(422, f"{person} is not a person in the household or Home.")
            kinds: list[DocType] = []
            for name in names:
                try:
                    kind = DocType(name)
                except ValueError:
                    raise HTTPException(422, f"There is no document type called {name}.") from None
                if kind not in AREA:
                    raise HTTPException(422, f"{name} is not a type a checklist can hold.")
                if kind not in kinds:
                    kinds.append(kind)
            parsed[person] = kinds
        save_checklist(store, parsed)
        return ChecklistOut(checklist={p: [t.value for t in ts] for p, ts in parsed.items()})

    @app.get("/v1/settings/summary")
    def get_summary_settings() -> SummarySettingsIO:
        return SummarySettingsIO(window_days=load_window(store))

    @app.put("/v1/settings/summary")
    def put_summary_settings(body: SummarySettingsIO) -> SummarySettingsIO:
        store.set_setting(WINDOW_KEY, str(body.window_days))
        return SummarySettingsIO(window_days=load_window(store))
