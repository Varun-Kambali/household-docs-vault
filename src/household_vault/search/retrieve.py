"""Retrieval: filters on the stored fields, keyword matches and vector matches, fused into one
row per document.

The filters mean what the search eval's truth means (`apply_query` in `evals/search_set.py`):
people match the owner or a linked person; a document fits when its type is in `types` or its
area is in `areas`; a range applies to the field of the query's role, and a document with no
value there is left out of a filtered list; a place is a contained phrase of one of the type's
place fields.
"""

import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, replace
from datetime import date

from pydantic import JsonValue

from household_vault.db import DocumentRow, Store
from household_vault.doctypes import AREA, DocType
from household_vault.people import normalise_name
from household_vault.search.dates import DateRange
from household_vault.search.index import KeywordHit, KeywordIndex
from household_vault.search.query import PlaceValues, Query, _words
from household_vault.search.vectors import VectorHit, VectorIndex
from household_vault.search.vocab import (
    DATE_ROLES,
    KEY_FIELDS,
    PLACE_FIELDS,
    TYPE_LABELS,
    UTILITY_KINDS,
    UTILITY_SENDERS,
)

_THING_FIELDS = ("product", "brand", "model", "seller", "insurer")  # held words of the vault
POOL = 500  # hits taken from each ranking before fusing
_SOONEST_FIRST = {"expiry", "renewal", "due"}  # dates to come; every other list is newest first
UNFILTERED_VOTES = 5  # documents of the unfiltered rankings that vote in a filtered lookup


@dataclass(frozen=True)
class LineRef:
    page: int
    idx: int
    bbox: tuple[float, float, float, float]


@dataclass(frozen=True)
class Row:
    document_id: str
    doc_type: DocType
    owner: str
    people: list[str]
    area: str
    rel_path: str
    doc_date: date
    key_fields: dict[str, JsonValue]
    date: date | None  # the role's date (the document date by default); None when it has none
    score: float
    lines: list[LineRef]
    vector: float = 0.0  # the best cosine of the document's chunks to a query vector
    word_hit: bool = False  # the query's residual words matched a line or a field by keyword


Rows = list[Row]
_Hits = list[KeywordHit]  # `list` is a method inside `Searcher`


def rrf(rankings: Sequence[Sequence[str]], k: int = 60) -> list[tuple[str, float]]:
    """Reciprocal rank fusion: a document scores the sum of 1 / (k + rank) over the rankings that
    list it. Ties keep the order the documents were first seen."""
    scores: dict[str, float] = {}
    for ranking in rankings:
        for rank, doc_id in enumerate(ranking, start=1):
            scores[doc_id] = scores.get(doc_id, 0.0) + 1.0 / (k + rank)
    return sorted(scores.items(), key=lambda item: -item[1])


def _as_date(value: object) -> date | None:
    try:
        return date.fromisoformat(str(value))
    except ValueError:
        return None


def _has_phrase(text: str, phrase: str) -> bool:
    words, want = normalise_name(text).split(), normalise_name(phrase).split()
    if not want:
        return False
    return any(words[i : i + len(want)] == want for i in range(len(words) - len(want) + 1))


def _role_date(doc: DocumentRow, role: str) -> date | None:
    if role == "document":
        return doc.doc_date if doc.date_source == "document" else None
    name = DATE_ROLES[doc.doc_type].get(role)  # type: ignore[call-overload]
    return _as_date(doc.fields.get(name)) if name else None


def _in_range(value: date, span: DateRange) -> bool:
    return (span.start is None or value >= span.start) and (span.end is None or value <= span.end)


def _filtered(query: Query) -> bool:
    return bool(
        query.people or query.types or query.areas or query.place or query.range is not None
    )


_DATE_WORD = re.compile(r"\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}")
_ID_STRIP = "'\u2019\"?.,!;:()[]"


def identifier_tokens(text: str) -> list[str]:
    """The identifier-shaped words of a prompt: a run of 8 or more digits, or a word of 8 or
    more characters holding at least 4 digits (an IMEI, a policy number such as
    "P/21/2138/5675525"), but not a numeric date. Each is kept whole, in order, once."""
    out: list[str] = []
    for word in text.split():
        w = word.strip(_ID_STRIP)
        if _DATE_WORD.fullmatch(w):
            continue  # a date typed numerically is a date, not a key
        digits = sum(c.isdigit() for c in w)
        shaped = (digits >= 8 and digits == len(w)) or (len(w) >= 8 and digits >= 4)
        if shaped and w not in out:
            out.append(w)
    return out


def _ids(hits: Sequence[KeywordHit] | Sequence[VectorHit]) -> list[str]:
    """The documents of a ranking, best first, each once."""
    return list(dict.fromkeys(h.document_id for h in hits))


class Searcher:
    def _keywords(
        self,
        text: str,
        only: set[str] | None = None,
        prefix_last: bool = True,
        loose: bool = False,
    ) -> list[KeywordHit]:
        """Keyword hits for ranking: the documents with every word on one line or in one field
        first, then, when `loose`, those holding only some of the words (best BM25 sum first).

        The loose ranking is a fallback for when the vectors give nothing (Ollama off, the
        embedding model changed): beside working vectors it is noise that pushes the right
        document down."""
        strict = self.keyword.search(text, limit=POOL, prefix_last=prefix_last, only=only)
        if not loose:
            return strict
        more = self.keyword.search(
            text, limit=POOL, prefix_last=prefix_last, only=only, any_word=True
        )
        seen = {h.document_id for h in strict}
        return [*strict, *(h for h in more if h.document_id not in seen)]

    def _identifier_hits(self, text: str, only: set[str] | None = None) -> list[list[KeywordHit]]:
        """One keyword query per identifier-shaped word of the text, against field rows only, so
        the other words of the prompt cannot stop an exact key matching. Empty when the text has
        none. The key is matched whole (its parts as one phrase)."""
        return [
            self.keyword.search(tok, limit=POOL, prefix_last=False, only=only, fields_only=True)
            for tok in identifier_tokens(text)
        ]

    def __init__(self, store: Store, keyword: KeywordIndex, vectors: VectorIndex) -> None:
        self.store = store
        self.keyword = keyword
        self.vectors = vectors

    # -- filters ---------------------------------------------------------------------------

    def _documents(self) -> Iterable[DocumentRow]:
        with self.store.lock:
            ids = [r[0] for r in self.store.conn.execute("select id from documents order by id")]
        for doc_id in ids:
            doc = self.store.document(doc_id)
            if doc is not None:
                yield doc

    def place_values(self) -> PlaceValues:
        """The distinct place values stored in the vault (an insurer, shop, employer, hospital
        and so on), sorted, each with the document types it is stored on. Built once per search
        by the caller of `resolve`. It also carries the words of the stored product, brand,
        model, seller and insurer values."""
        found: dict[str, set[DocType]] = {}
        words: set[str] = set()
        for doc in self._documents():
            for field in PLACE_FIELDS[doc.doc_type]:
                value = doc.fields.get(field)
                if isinstance(value, str) and value.strip():
                    found.setdefault(value.strip(), set()).add(doc.doc_type)
            for field in (*PLACE_FIELDS[doc.doc_type], *_THING_FIELDS):
                value = doc.fields.get(field)
                if isinstance(value, str):
                    words.update(_words(value))
        return PlaceValues({v: found[v] for v in sorted(found)}, words)

    def _matches(self, doc: DocumentRow, people: list[str], query: Query) -> bool:
        if query.people and not set(query.people) & set(people):
            return False
        if (query.types or query.areas) and not (
            doc.doc_type in query.types or AREA[doc.doc_type] in query.areas
        ):
            return False
        if query.place and not any(
            isinstance(v, str) and _has_phrase(v, query.place)
            for v in (doc.fields.get(f) for f in PLACE_FIELDS[doc.doc_type])
        ):
            return False
        if query.range is not None:
            when = _role_date(doc, query.role or "document")
            if when is None or not _in_range(when, query.range):
                return False
        return True

    def _candidates(self, query: Query) -> dict[str, DocumentRow]:
        found: dict[str, DocumentRow] = {}
        for doc in self._documents():
            people = [p for p, _ in self.store.people_of(doc.id)]
            if self._matches(doc, people, query):
                found[doc.id] = doc
        return found

    # -- rows ------------------------------------------------------------------------------

    def _row(
        self, doc: DocumentRow, score: float, hits: Sequence[KeywordHit], role: str | None
    ) -> Row:
        wanted = [(h.page, h.idx) for h in hits if h.kind == "line" and h.page is not None]
        lines: list[LineRef] = []
        if wanted:
            boxes = {(ln.page, ln.idx): ln.bbox for ln in self.store.lines_of(doc.id)}
            for page, idx in dict.fromkeys(wanted):
                if idx is not None and (page, idx) in boxes:
                    lines.append(LineRef(page, idx, boxes[(page, idx)]))
        key = {
            name: doc.fields[name]
            for name in KEY_FIELDS.get(doc.doc_type, ())
            if doc.fields.get(name) not in (None, "", [])
        }
        return Row(
            document_id=doc.id,
            doc_type=doc.doc_type,
            owner=doc.owner,
            people=[p for p, _ in self.store.people_of(doc.id)],
            area=doc.area,
            rel_path=doc.rel_path,
            doc_date=doc.doc_date,
            key_fields=key,
            date=_role_date(doc, role or "document"),
            score=score,
            lines=lines,
        )

    def _fuse(
        self,
        rankings: Sequence[Sequence[str]],
        keyword_hits: Sequence[Sequence[KeywordHit]],
        role: str | None,
        limit: int,
    ) -> Rows:
        """One row per document, fused over the rankings. The keyword hits give each row the
        lines that matched."""
        by_doc: dict[str, list[KeywordHit]] = {}
        for hits in keyword_hits:
            for h in hits:
                by_doc.setdefault(h.document_id, []).append(h)
        rows: Rows = []
        for doc_id, score in rrf(rankings)[:limit]:
            doc = self.store.document(doc_id)
            if doc is not None:
                rows.append(self._row(doc, score, by_doc.get(doc_id, []), role))
        return rows

    # -- the three entry points --------------------------------------------------------------

    def quick(self, text: str, limit: int = 20) -> Rows:
        """Keywords (the last word as a prefix) and vectors, fused. Runs no model. With no vector
        hits the keywords match any word of the text."""
        vec = self.vectors.search(text, limit=POOL)
        kw = self._keywords(text, loose=not vec)
        ident = self._identifier_hits(text)
        return self._fuse([_ids(kw), _ids(vec), *map(_ids, ident)], [kw, *ident], None, limit)

    def lookup(self, query: Query, prompt: str, limit: int = 20) -> Rows:
        """The filters narrow the candidates; the query's words, place and type words (or the
        prompt when it has none) rank them."""
        allowed = self._candidates(query) if _filtered(query) else None
        only = None if allowed is None else set(allowed)  # rank inside the candidates
        base = " ".join(p for p in (query.words, query.place or "") if p).strip() or prompt
        text = " ".join([base, *(TYPE_LABELS[t] for t in query.types)])
        word_hits = (
            self.keyword.search(query.words, limit=POOL, prefix_last=False, only=only)
            if query.words.strip()
            else []
        )
        vec = self.vectors.search(text, limit=POOL, only=only)
        keyword_hits = [
            word_hits
            if p == query.words
            else self.keyword.search(p, limit=POOL, prefix_last=False, only=only)
            for p in (query.words, query.place or "")
            if p.strip()
        ] or [self._keywords(prompt, only, prefix_last=False, loose=not vec)]
        ident = self._identifier_hits(prompt, only)
        keyword_hits = [*keyword_hits, *ident]
        rankings = [_ids(hits) for hits in keyword_hits] + [_ids(vec)]
        # `vector` keeps the best of two cosines for a document: its chunks against the query's
        # words and type labels, and against the whole prompt. MIN_VECTOR is therefore a floor
        # on the better of the two, not on one fixed query text.
        best: dict[str, float] = {}
        votes = [vec]
        if allowed is not None:
            # The reading may have named the wrong person or type. The prompt's own keyword and
            # vector matches, unfiltered, vote too, so a misread filter cannot remove the
            # document they find. Only their first documents vote, so the filter still leads.
            quick_vec = self.vectors.search(prompt, limit=POOL)
            quick_kw = self._keywords(prompt, loose=not quick_vec)
            keyword_hits = [*keyword_hits, quick_kw]
            rankings += [_ids(quick_kw)[:UNFILTERED_VOTES], _ids(quick_vec)[:UNFILTERED_VOTES]]
            votes.append(quick_vec)
        for hits in votes:
            for h in hits:
                best[h.document_id] = max(best.get(h.document_id, -1.0), h.score)
        found = {h.document_id for h in word_hits}
        rows = [
            replace(r, vector=best.get(r.document_id, 0.0), word_hit=r.document_id in found)
            for r in self._fuse(rankings, keyword_hits, query.role, limit)
        ]
        if allowed is not None and len(rows) < limit:
            # The filters named documents the rankings did not reach: they still answer.
            seen = {r.document_id for r in rows}
            rest = sorted(
                (d for d in allowed.values() if d.id not in seen),
                key=lambda d: (d.doc_date, d.id),
                reverse=True,
            )
            rows += [self._row(d, 0.0, [], query.role) for d in rest[: limit - len(rows)]]
        return rows

    def list(self, query: Query, limit: int | None = 500) -> Rows:
        """Every document the filters keep (and `words` match by keyword), by the role's date: the
        soonest first for a date to come (expiry, renewal, due), else the newest first. The rows
        that have none are last. `limit=None` keeps them all (the list screens and the
        sidebar's counts need every row)."""
        found = self._candidates(query)
        hits: dict[str, list[KeywordHit]] = {}
        if query.words.strip():
            for h in self.keyword.search(
                query.words, limit=100_000, prefix_last=False, only=set(found)
            ):
                hits.setdefault(h.document_id, []).append(h)
            found = {i: d for i, d in found.items() if i in hits}
        rows = [self._row(d, 0.0, hits.get(i, []), query.role) for i, d in found.items()]
        rows.sort(key=lambda r: r.document_id)
        rows.sort(key=lambda r: r.date or date.min, reverse=query.role not in _SOONEST_FIRST)
        rows.sort(key=lambda r: r.date is None)
        return rows if limit is None else rows[:limit]

    def newest(self, query: Query, min_vector: float, limit: int = 20) -> Rows:
        """The documents the filters keep, by the date printed on them, newest first (the one
        filed last when two share a date, and those with no date of their own at the end).

        The query's words have to be on the paper: every one of them in a line or a field, or,
        when no paper has them, a meaning at least `min_vector` close ("dentist" and a dental
        clinic). Without either there is no row, so the newest of something else never answers."""
        found = self._candidates(query)
        hits: dict[str, list[KeywordHit]] = {}
        near: dict[str, float] = {}
        if query.words.strip():
            for h in self._word_hits(query.words, set(found)):
                hits.setdefault(h.document_id, []).append(h)
            by_name = query.words.lower() in UTILITY_KINDS.keys() | UTILITY_SENDERS
            if not hits and not by_name:
                for v in self.vectors.search(query.words, limit=POOL, only=set(found)):
                    if v.score >= min_vector:
                        near[v.document_id] = max(near.get(v.document_id, 0.0), v.score)
            found = {i: d for i, d in found.items() if i in hits or i in near}
        docs = sorted(found.values(), key=lambda d: (d.created_at, d.id), reverse=True)
        docs.sort(key=lambda d: _role_date(d, "document") or date.min, reverse=True)
        docs.sort(key=lambda d: d.date_source != "document")
        return [
            replace(
                self._row(d, 0.0, hits.get(d.id, []), "document"),
                vector=near.get(d.id, 0.0),
                word_hit=d.id in hits,
            )
            for d in docs[:limit]
        ]

    def _word_hits(self, words: str, only: set[str]) -> _Hits:
        """The lines and fields that hold every word. A kind of utility bill also matches by the
        other names it goes by ("electricity" on a BESCOM bill), and a bill is of the kind it
        names first: "pay by internet banking" at its foot does not make it a broadband bill."""
        kind = words.lower()
        if kind not in UTILITY_KINDS:
            return self.keyword.search(words, limit=100_000, prefix_last=False, only=only)
        hits: dict[str, _Hits] = {}
        first: dict[str, dict[str, tuple[int, int]]] = {}
        for k, printed in UTILITY_KINDS.items():
            hits[k] = self.keyword.search(
                " ".join(printed), limit=100_000, prefix_last=False, only=only, any_word=True
            )
            for h in hits[k]:
                # a field (who sends it) says more than any line of the page
                at = (-1, -1) if h.page is None or h.idx is None else (h.page, h.idx)
                seen = first.setdefault(h.document_id, {})
                seen[k] = min(at, seen.get(k, at))
        return [
            h
            for h in hits[kind]
            if first[h.document_id][kind] == min(first[h.document_id].values())
        ]
