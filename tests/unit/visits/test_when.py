from datetime import date

import pytest

from household_vault.visits.when import day_said

DAY = date(2026, 12, 28)  # a Monday


@pytest.mark.parametrize(
    ("words", "day", "expected"),
    [
        ("after two weeks", DAY, date(2027, 1, 11)),
        ("in ten days", DAY, date(2027, 1, 7)),
        ("Come back in four weeks with the report", DAY, date(2027, 1, 25)),
        ("after 3 months", DAY, date(2027, 3, 28)),
        ("after a week", DAY, date(2027, 1, 4)),
        ("two weeks later", DAY, date(2027, 1, 11)),
        ("after a fortnight", DAY, date(2027, 1, 11)),
        (
            "Come to see me after one month with a log, two days a week is enough",
            DAY,
            date(2027, 1, 28),
        ),
        ("Come back in two weeks for more tests", DAY, date(2027, 1, 11)),
        ("tomorrow", DAY, date(2026, 12, 29)),
        ("the day after tomorrow", DAY, date(2026, 12, 30)),
        ("Come on Friday", DAY, date(2027, 1, 1)),
        ("on the 14th of January", DAY, date(2027, 1, 14)),
        ("on January the fourteenth", DAY, date(2027, 1, 14)),
        ("on 14 January 2027", DAY, date(2027, 1, 14)),
        ("on the 14th", DAY, date(2027, 1, 14)),
        ("on the 31st", DAY, date(2026, 12, 31)),
        ("after a month", date(2027, 2, 28), date(2027, 3, 28)),
        ("after two weeks", date(2027, 2, 28), date(2027, 3, 14)),
        ("on the 14th", date(2027, 2, 28), date(2027, 3, 14)),
        ("in ten days", date(2027, 2, 28), date(2027, 3, 10)),
        ("after one month", date(2027, 1, 31), date(2027, 2, 28)),
    ],
)
def test_the_words_give_a_day(words, day, expected):
    assert day_said(words, day) == expected


@pytest.mark.parametrize(
    "words",
    [
        "next month",
        "next week",
        "next Friday",
        "Monday week",
        "on Monday",  # the visit's own weekday: today or in a week
        "after some days",
        "after two or three weeks",
        "within two weeks",
        "before the 14th",
        "after about two weeks",
        "after a week or so",
        "for two weeks",
        "for two more weeks",
        "every two weeks",
        "two weeks ago",
        "after two weeks, or on Friday",
        "if it does not settle in two days",
        "on the 14th of December",  # just past, so not this December and hardly the next
        "on 14 January 2026",
        "on the 28th of December",  # the day of the visit
        "after ten to twelve hours",
        "see you soon",
        "after one and a half months",
        "one and a half months later",
        "in a month and a half",
        "after two weeks and three days",
        "",
    ],
)
def test_no_day_when_the_words_give_none(words):
    assert day_said(words, DAY) is None


def test_a_day_the_month_does_not_have_is_no_day():
    assert day_said("on the 30th", date(2027, 2, 1)) is None
    assert day_said("on 30 February", date(2027, 1, 1)) is None


def test_never_raises_on_a_huge_number():
    assert day_said("after 99999999999 weeks", DAY) is None


@pytest.mark.parametrize("words", ["Monday week", "next month", "on the 14th of February"])
def test_no_day_on_the_28th_of_february_when_the_words_give_none(words):
    assert day_said(words, date(2027, 2, 28)) is None
