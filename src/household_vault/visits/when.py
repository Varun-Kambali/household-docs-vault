"""The day that was meant by words such as "after two weeks", counted from the day of a visit.

A day comes back only when the words give exactly one. "Next month", "two or three weeks",
"within a week" and the like give none, and a person is asked instead.
"""

from __future__ import annotations

import re
from datetime import date, timedelta

from household_vault.search.dates import add_months
from household_vault.visits.words import side_by_side, tokens

# `split` reads better here than sixty lines of one word each
_WEEKDAYS = "monday tuesday wednesday thursday friday saturday sunday".split()  # noqa: SIM905
_MONTHS = (  # noqa: SIM905
    "january february march april may june july august september october november december"
).split()
_ORDINALS = (  # noqa: SIM905
    "first second third fourth fifth sixth seventh eighth ninth tenth "
    "eleventh twelfth thirteenth fourteenth fifteenth "
    "sixteenth seventeenth eighteenth nineteenth twentieth"
).split()
_FAR = 183  # a day said without its year that is further off than this was most likely past
_FURTHEST = 366  # nobody is asked back more than a year ahead
# words that make a time a range, a limit, a repeat, the past or a condition
_UNSURE = re.compile(
    r"\b(or|within|before|by|about|around|every|ago|not|if|some|few|couple|since|until|till)\b"
    r"|\b(unless|maybe|perhaps|in case|may be|onwards)\b"
    r"|\b\d+ (st|nd|rd|th) week\b|\bweek of\b"
    r"|\b\d+ to\b"
    r"|\bnext (week|month|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b"
    # half a span, or two spans added up
    r"|\bhalf\b|\band (a|\d+) (day|week|month)"
)
_MONTH = "|".join(_MONTHS)
_FROM_A_DAY = re.compile(  # it starts there: the day itself is not said
    rf"\b(after|from) (the )?(\d+ (st|nd|rd|th)\b|(\d+ )?({_MONTH})\b|({'|'.join(_WEEKDAYS)})\b)"
)
_DAY = r"(?:the )?(\d{1,2})(?: ?(?:st|nd|rd|th))?"
_SPANS = (
    r"(?:after|in) (a|\d+) (day|week|fortnight|month)s?\b",
    r"(?<![\w./])(a|\d+) (day|week|fortnight|month)s? (?:later|from now)\b",  # not the 5 of 1.5
)


def _text(words: str) -> str:
    """The words as compared: numbers in figures, "twenty first" as 21, no punctuation."""
    text = " ".join(t.canon for t in tokens(words.replace("-", " ")))
    text = re.sub(
        r"\b(?:(20|30) )?(" + "|".join(_ORDINALS) + r"|thirtieth)\b",
        lambda m: (
            f"{int(m.group(1) or 0) + (_ORDINALS + [''] * 9 + ['thirtieth']).index(m.group(2)) + 1}"
            " th"
        ),
        text,
    )
    return text


def _on(year: int, month: int, day: int) -> date | None:
    try:
        return date(year, month, day)
    except ValueError:
        return None


def _calendar_day(text: str, visit_day: date) -> list[date | None]:
    """Every day of the month that the words name."""
    named: list[tuple[str, str, str]] = [
        (m[1], m[2], m[3] or "")
        for m in re.finditer(rf"\b{_DAY}(?: of)? ({_MONTH})(?: (\d{{4}}))?\b", text)
    ] + [
        (m[2], m[1], m[3] or "")
        for m in re.finditer(rf"\b({_MONTH}) {_DAY}(?: (\d{{4}}))?\b", text)
    ]
    out: list[date | None] = []
    for day, month_name, year in named:
        number = _MONTHS.index(month_name) + 1
        if year:
            found = _on(int(year), number, int(day))
        else:
            found = _on(visit_day.year, number, int(day))
            if found is None or found <= visit_day:
                found = _on(visit_day.year + 1, number, int(day))
            if found is not None and (found - visit_day).days > _FAR:
                found = None
        out.append(found if found is not None and found > visit_day else None)
    if named:
        return out
    for m in re.finditer(r"\bthe (\d{1,2}) ?(?:st|nd|rd|th)\b", text):
        first = visit_day.replace(day=1)
        month = first if int(m[1]) > visit_day.day else add_months(first, 1)
        out.append(_on(month.year, month.month, int(m[1])))
    return out


def day_said(words: str, visit_day: date) -> date | None:
    text = _text(words)
    if not text or _UNSURE.search(text) or _FROM_A_DAY.search(text) or side_by_side(words):
        return None
    found: list[date | None] = []
    try:
        for pattern in _SPANS:
            for m in re.finditer(pattern, text):
                n = 1 if m[1] == "a" else int(m[1])
                if n == 0:
                    found.append(None)
                elif m[2] == "month":
                    found.append(add_months(visit_day, n))
                else:
                    days = {"day": 1, "week": 7, "fortnight": 14}[m[2]]
                    found.append(visit_day + timedelta(days=n * days))
        if re.search(r"\bday after tomorrow\b", text):
            found.append(visit_day + timedelta(days=2))
        elif re.search(r"\btomorrow\b", text):
            found.append(visit_day + timedelta(days=1))
        for m in re.finditer(r"\b(" + "|".join(_WEEKDAYS) + r")\b( week)?", text):
            ahead = (_WEEKDAYS.index(m[1]) - visit_day.weekday()) % 7
            found.append(visit_day + timedelta(days=ahead) if ahead and not m[2] else None)
        found += _calendar_day(text, visit_day)
    except (ValueError, OverflowError):
        return None
    day = found[0] if len(found) == 1 else None
    return day if day is not None and (day - visit_day).days <= _FURTHEST else None
