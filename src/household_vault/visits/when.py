"""The day that was meant by words such as "after two weeks", counted from the day of a visit.

A day comes back only when every word of the phrase is known: the words of one form that gives a
day, a time of day, and a few words that change nothing. Anything else gives none ("next month",
"two or three weeks", "the last Friday of January"), and a person is asked instead.
"""

from __future__ import annotations

import re
from datetime import date, timedelta

from household_vault.search.dates import add_months
from household_vault.visits.words import tokens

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
_MONTH = "|".join(_MONTHS)
_DAY = r"\d{1,2}(?: ?(?:st|nd|rd|th))?"
_YEAR = r"(?: \d{4})?"
_FORM = re.compile(  # the longer of two that start at one place stands first
    r"\b(?:day after tomorrow|tomorrow"
    rf"|(?:the )?{_DAY}(?: of)? (?:{_MONTH}){_YEAR}"
    rf"|(?:{_MONTH}) (?:the )?{_DAY}{_YEAR}"
    r"|(?:after|in) (?:a|\d+) (?:day|week|fortnight|month)s?"
    r"|(?:a|\d+) (?:day|week|fortnight|month)s? (?:later|from now)"
    rf"|{'|'.join(_WEEKDAYS)}"
    r"|the \d{1,2} ?(?:st|nd|rd|th))\b"
)
_AT_A_TIME = re.compile(r"\bat \d{1,2}(?:\.\d+| \d{1,2})?(?: (?:am|pm|a m|p m|oclock))?(?![\w.])")
_FILLERS = set(
    "come back see me on again with the report reports please for a review".split()  # noqa: SIM905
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


def _calendar_day(form: str, visit_day: date) -> date | None:
    """The day of a month, or of the month, that the form names."""
    month_name = re.search(_MONTH, form)
    day = int(re.search(r"\d{1,2}", form)[0])  # type: ignore[index]  # every such form has one
    if month_name is None:
        first = visit_day.replace(day=1)
        month = first if day > visit_day.day else add_months(first, 1)
        return _on(month.year, month.month, day)
    number = _MONTHS.index(month_name[0]) + 1
    year = re.search(r"\d{4}$", form)
    if year:
        found = _on(int(year[0]), number, day)
    else:
        found = _on(visit_day.year, number, day)
        if found is None or found <= visit_day:
            found = _on(visit_day.year + 1, number, day)
        if found is not None and (found - visit_day).days > _FAR:
            found = None
    return found if found is not None and found > visit_day else None


def _day(form: str, visit_day: date) -> date | None:
    if form == "day after tomorrow":
        return visit_day + timedelta(days=2)
    if form == "tomorrow":
        return visit_day + timedelta(days=1)
    if form in _WEEKDAYS:
        ahead = (_WEEKDAYS.index(form) - visit_day.weekday()) % 7
        return visit_day + timedelta(days=ahead) if ahead else None
    span = re.search(r"\b(a|\d+) (day|week|fortnight|month)", form)
    if span:
        n = 1 if span[1] == "a" else int(span[1])
        if n == 0:
            return None
        if span[2] == "month":
            return add_months(visit_day, n)
        return visit_day + timedelta(days=n * {"day": 1, "week": 7, "fortnight": 14}[span[2]])
    return _calendar_day(form, visit_day)


def day_said(words: str, visit_day: date) -> date | None:
    text = _AT_A_TIME.sub(" ", _text(words), count=1)
    forms = list(_FORM.finditer(text))
    if len(forms) != 1:
        return None
    form = forms[0]
    if set((text[: form.start()] + " " + text[form.end() :]).split()) - _FILLERS:
        return None
    try:
        day = _day(form[0], visit_day)
    except (ValueError, OverflowError):
        return None
    return day if day is not None and (day - visit_day).days <= _FURTHEST else None
