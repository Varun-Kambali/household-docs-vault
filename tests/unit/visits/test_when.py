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
        ("Please come back, see me again after two weeks", DAY, date(2027, 1, 11)),
        ("Friday at ten thirty", DAY, date(2027, 1, 1)),
        ("tomorrow at 9 a.m.", DAY, date(2026, 12, 29)),
        ("after two weeks at 10:30", DAY, date(2027, 1, 11)),
        ("January 14 2027", DAY, date(2027, 1, 14)),
        ("for a review on Friday", DAY, date(2027, 1, 1)),
        ("Bring him back after three days", DAY, date(2026, 12, 31)),
        ("Next visit after three months", DAY, date(2027, 3, 28)),
        ("Come and see me in ten days", DAY, date(2027, 1, 7)),
        ("Come back in four weeks with the lipid report and the diary", DAY, date(2027, 1, 25)),
        ("Come back in two weeks for more tests", DAY, date(2027, 1, 11)),
        ("Your next appointment will be in ten days", DAY, date(2027, 1, 7)),
        ("on Saturday morning", DAY, date(2027, 1, 2)),
        ("in two weeks' time", DAY, date(2027, 1, 11)),
        ("exactly after two weeks", DAY, date(2027, 1, 11)),
        ("after two weeks sharp", DAY, date(2027, 1, 11)),
        ("after 100 days", DAY, date(2027, 4, 7)),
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
        "the last Friday of January",
        "week two of January",
        "two weeks after your scan on the 5th",
        "two weeks after your scan on the 5th of January",
        # a second time, or a word the form does not have: a person is asked
        "Come to see me after one month with a log, two days a week is enough",
        "Come on Friday, not before",
        "Don't come back in two weeks",
        "Come back in two weeks if the pain stays",
        "No need to come on Friday",
        "Come in two weeks or so",
        "in two weeks to a month",
        "in ten days and then every month",
        "after two weeks to three weeks",
        "See me in ten days when the report is back",
        "in two weeks and call me tomorrow",
        "Come back on Friday to Sunday",
        "in ten days, no later",
        "only in two weeks",
        "in a week and a half",
        "last week on Friday",
        "stop it in two weeks",
        "start the tablet in two days",
        "He went home in two days",
        "See me in two weeks for ten days",
        "Friday or Saturday morning",
        "on Friday to collect it but the visit is later",
        "every Friday",
        "Not on Friday",
        "Come Friday week",
        "next week on Friday",
        "Come back in two weeks, sooner if it hurts",
        "after one ten days",
        "after one fifteen days",
        "come after one twenty days",
        "after two ten days",
        "in one ten days",
        "The report will come on Friday",
        "Your report will come after two days",
        "The reports will come in two days",
        "I will see the report on Friday",
        "It will come back in a week",
        "Can I come on Friday",
        "Shall I come on Friday",
        "Come for the second visit with the reports",
        "Come back for the third review",
        "See me for the first time with your husband",
        "On the second visit bring the reports",
        "Come for the 2nd follow-up",
        "So can I come on Friday",
        "And shall I come on Friday",
        "The reports come on Friday",
        "Your report we will see on Friday",
        "",
    ],
)
def test_no_day_when_the_words_give_none(words):
    assert day_said(words, DAY) is None


@pytest.mark.parametrize(
    ("words", "expected"),
    [
        ("Come on the fifteenth", date(2027, 1, 15)),
        ("come back with the report on the 5th", date(2027, 1, 5)),
    ],
)
def test_an_ordinal_that_counts_no_visit_is_still_a_day(words, expected):
    assert day_said(words, DAY) == expected


def test_a_day_the_month_does_not_have_is_no_day():
    assert day_said("on the 30th", date(2027, 2, 1)) is None
    assert day_said("on 30 February", date(2027, 1, 1)) is None


def test_never_raises_on_a_huge_number():
    assert day_said("after 99999999999 weeks", DAY) is None


@pytest.mark.parametrize("words", ["Monday week", "next month", "on the 14th of February"])
def test_no_day_on_the_28th_of_february_when_the_words_give_none(words):
    assert day_said(words, date(2027, 2, 28)) is None


@pytest.mark.parametrize(
    "words",
    [
        "Come in January second week",
        "January first week",
        "in the second week of January",
        "after the 14th",
        "after 14 January",
        "after the 14th of January",
        "after Friday",
        "from Friday",
        "Friday onwards",
        "after seven ten days",
        "after five ten days",
        "after two three weeks",
        "after 7-10 days",
        "after 4 5 weeks",
        "after 24 months",
        "in 400 days",
        "on 14 January 2029",
        "Come back only if the burning is not gone in three days.",
        "Unless it settles, come in two weeks.",
        "Maybe after two weeks",
        "Perhaps in ten days",
        "In case of fever come in two days",
    ],
)
def test_no_day_for_a_range_a_start_or_a_condition(words):
    assert day_said(words, DAY) is None


@pytest.mark.parametrize(
    ("words", "expected"),
    [("after twenty one days", date(2027, 1, 18)), ("after 12 months", date(2027, 12, 28))],
)
def test_one_number_in_two_words_and_a_year_are_still_a_day(words, expected):
    assert day_said(words, DAY) == expected
