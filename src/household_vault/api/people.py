"""Who is in the household, and changing it. A rename moves every paper a person has, so each
change asks for the household password again. The rules are in `household_vault.household_book`."""

from __future__ import annotations

from typing import Annotated

from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse
from pydantic import Field

from household_vault.access.password import PASSWORD_KEY
from household_vault.api.access import refuse_password
from household_vault.api.models import PersonOut, Strict
from household_vault.app_state import AppState
from household_vault.household_book import ChangedMeanwhile, NoSuchPerson, PeopleError

# Longer than the book allows, so that a long name is refused in the book's own words.
Name = Annotated[str, Field(max_length=200)]


class ChangeIn(Strict):
    password: Annotated[str, Field(max_length=1024)] = ""


class PersonIn(ChangeIn):
    name: Name
    aliases: list[Name] = Field(max_length=50)


class SeenIn(Strict):
    name: Name
    aliases: list[Name] = Field(max_length=50)


class PersonChangeIn(PersonIn):
    # What the page showed when it was opened: refused when it has changed since.
    seen: SeenIn | None = None


class MovePapersIn(ChangeIn):
    to: Annotated[str, Field(min_length=1, max_length=40)]


class MovingOut(Strict):
    moving: int


def add_people_routes(app: FastAPI, state: AppState) -> None:
    book = state.book

    @app.exception_handler(PeopleError)
    def refused(_: Request, exc: PeopleError) -> JSONResponse:
        status = 404 if isinstance(exc, NoSuchPerson) else 409
        return JSONResponse(
            status_code=status,
            content={
                "detail": str(exc),
                "field": exc.field,
                "changed": isinstance(exc, ChangedMeanwhile),
            },
        )

    def stop(request: Request, body: ChangeIn) -> JSONResponse | None:
        """On the Mac itself, before a household password is set, there is nothing to ask for: no
        phone can sign in yet."""
        on_the_mac = getattr(request.state, "kind", None) == "mac"
        if on_the_mac and state.store.setting(PASSWORD_KEY) is None:
            return None
        return refuse_password(state, request, body.password)

    def listed() -> list[PersonOut]:
        return [
            PersonOut(id=p.id, name=p.name, aliases=p.aliases, papers=p.papers, moving=p.moving)
            for p in book.people()
        ]

    def one(person_id: str) -> PersonOut:
        found = next((p for p in listed() if p.id == person_id), None)
        if found is None:  # removed by someone else a moment ago
            raise NoSuchPerson
        return found

    @app.get("/v1/people")
    def people() -> list[PersonOut]:
        return listed()

    @app.post("/v1/people", status_code=201, response_model=PersonOut)
    def add(body: PersonIn, request: Request) -> Response | PersonOut:
        return stop(request, body) or one(book.add(body.name, body.aliases).id)

    @app.patch("/v1/people/{person_id}", response_model=PersonOut)
    def change(person_id: str, body: PersonChangeIn, request: Request) -> Response | PersonOut:
        seen = None if body.seen is None else (body.seen.name, body.seen.aliases)
        answer = stop(request, body)
        return answer or one(book.change(person_id, body.name, body.aliases, seen=seen).id)

    @app.post("/v1/people/{person_id}/move-papers", status_code=202, response_model=MovingOut)
    def move_papers(person_id: str, body: MovePapersIn, request: Request) -> Response | MovingOut:
        return stop(request, body) or MovingOut(moving=book.move_papers(person_id, body.to))

    @app.delete("/v1/people/{person_id}", status_code=204)
    def remove(person_id: str, body: ChangeIn, request: Request) -> Response:
        answer = stop(request, body)
        if answer is not None:
            return answer
        book.remove(person_id)
        return Response(status_code=204)
