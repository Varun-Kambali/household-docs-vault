"""Whether anybody is asked about a medicine. A number or a stop said near a medicine, and not
borne out as its own, puts the doubt on the medicine and keeps the line with it. No model: each
answer is one a model can give."""

from datetime import date

import pytest

from household_vault.reading.ollama import ModelError
from household_vault.visits.draft import Unfinished, draft
from household_vault.visits.when import day_said
from household_vault.visits.words import tokens
from tests.draft_answers import Model, doses, medicine, one, pick, said


def _names(line, name):
    have = [t.canon for t in tokens(line)]
    want = [t.canon for t in tokens(name)]
    return any(have[n : n + len(want)] == want for n in range(len(have)))


def asked(result, lines, m):
    """What the check against the paper asks about even when the paper agrees."""
    if len(m.doses) != 1 or m.doses[0].doubt or m.change not in ("new", "continued"):
        return True
    return any(
        _names(lines[p.sentences[0] - 1], m.name)
        or any(0 < p.sentences[0] - at <= 2 for at in m.sentences)
        for p in result.unplaced
    )


def run(lines, *medicines):
    result = one(said(*lines), *medicines)
    return result, [asked(result, lines, m) for m in result.medicines]


def m(name, *sentences, dose=None, change="continued"):
    return medicine(name, *sentences, doses=[dose] if dose else [], change=change)


NOT_FOR_NOW = [
    (
        ["My sister takes Thyronorm one hundred.", "You continue Thyronorm, empty stomach."],
        [m("Thyronorm", 1, dose="one hundred", change="mentioned"), m("Thyronorm", 2)],
    ),
    (
        ["My sister takes Thyronorm one hundred.", "You continue Thyronorm, empty stomach."],
        [m("Thyronorm", 1, 2, dose="one hundred")],
    ),
    (
        [
            "Can I take Dolo six fifty?",
            "No need, Dolo for children is enough, when there is fever.",
        ],
        [m("Dolo", 1, 2, dose="six fifty", change="new")],
    ),
    (
        ["Should we make it Telma eighty, doctor?", "No, continue the same Telma."],
        [m("Telma", 1, 2, dose="eighty")],
    ),
    (
        ["Two years ago I was on Telma eighty.", "Now you take Telma every morning."],
        [m("Telma", 1, 2, dose="eighty", change="new")],
    ),
    (
        ["You used to take Telma eighty.", "Start Telma again, the small one."],
        [m("Telma", 1, 2, dose="eighty", change="new")],
    ),
]


@pytest.mark.parametrize(("lines", "medicines"), NOT_FOR_NOW)
def test_a_strength_that_was_not_said_for_now_is_doubted(lines, medicines):
    result, _ = run(lines, *medicines)
    (only,) = result.medicines
    assert [d.doubt for d in only.doses] == [True]


# the lines, the medicine, the strength the model gave, and the line that puts the doubt on it
NEW_DOSE = [
    (["Telma forty is not controlling it.", "Take eighty from tomorrow."], "forty", 2),
    (
        ["You are on Telma forty.", "That is too little.", "From tomorrow you take eighty."],
        "forty",
        3,
    ),
    (["Your Telma 40 is not enough.", "Take 80 from tomorrow."], "40", 2),
    (["You take Telma forty.", "Sixty two point five from tomorrow."], "forty", 2),
    (["Telma forty is not enough.", "Take eighty."], "forty", 2),
    (["Take Telma forty.", "We will double it, eighty."], "forty", 2),
    (["Take Telma forty.", "We raise it to eighty."], "forty", 2),
    (["Take Telma forty.", "We bring it down to twenty."], "forty", 2),
    (["Take Telma forty.", "Change it to eighty."], "forty", 2),
    (["Take Telma forty.", "We will start with twenty."], "forty", 2),
    (["Take Telma forty.", "No, eighty."], "forty", 2),  # doubted, so not listed as well
]


@pytest.mark.parametrize(("lines", "dose", "line"), NEW_DOSE)
def test_a_number_near_a_medicine_that_nobody_holds_doubts_it(lines, dose, line):
    result, ask = run(lines, m("Telma", 1, dose=dose))
    (only,) = result.medicines
    assert ask == [True]
    assert [d.doubt for d in only.doses] == [True]
    assert line in only.sentences and result.unplaced == []


def test_a_new_dose_far_from_the_name_is_listed():
    lines = [
        "You are on Telma forty.",
        "Yes doctor.",
        "I forget it on Sundays.",
        "That is not good.",
        "We will increase it to eighty.",
    ]
    result, _ = run(lines, m("Telma", 1, dose="forty"))
    assert [p.sentences for p in result.unplaced] == [(5,)]


@pytest.mark.parametrize(
    "line",
    [
        "Come back after ten days.",
        "Take two tablets of it.",
        "Come on the 14th.",
        "Come at 9 am.",
        "Your next visit is 14 January.",
        "Walk five days a week.",
        "Is that one going to make you sleepy?",
        "Drink three litres of water.",
        "You are sixteen kilos.",
    ],
)
def test_a_count_a_time_or_a_day_near_a_medicine_is_no_doubt(line):
    result, ask = run(["Take Telma forty.", line], m("Telma", 1, dose="forty"))
    assert ask == [False] and result.medicines[0].sentences == (1,)


def test_another_medicines_name_ends_what_is_near():
    lines = ["Take Telma forty.", "Ecosprin after lunch, seventy five."]
    _, ask = run(lines, m("Telma", 1, dose="forty"), m("Ecosprin", 2, dose="seventy five"))
    assert ask == [False, False]


# A number that is not this medicine's strength, in the model's own answer: nothing here can tell.
# What comes out today, and so what only the paper stops.
LEFT_OPEN = [
    (["Continue Metolar as before.", "Your pulse is fifty, that is fine."], "Metolar", "fifty"),
    (["We continue Glimisave, your sugar went to sixty only once."], "Glimisave", "sixty"),
    (["Continue Combiflam, two or three a day for the pain."], "Combiflam", "two"),
    (["Give Calpol, she is four now."], "Calpol", "four"),
    (["Do not increase the Telma to eighty, stay on the same."], "Telma", "eighty"),
    (
        ["In the hospital they gave Telma eighty.", "At home continue Telma, half of it."],
        "Telma",
        "eighty",
    ),
    (["For you Telma, for your husband forty, Ecosprin for both."], "Telma", "forty"),
]


@pytest.mark.parametrize(("lines", "name", "dose"), LEFT_OPEN)
def test_what_only_the_paper_stops(lines, name, dose):
    result, ask = run(lines, m(name, *range(1, len(lines) + 1), dose=dose))
    assert doses(result.medicines[0]) == (dose,)
    # "three a day" and "half of it" are numbers nobody holds, so these two are asked
    assert ask[0] is (name == "Combiflam" or "half of it." in lines[-1])


@pytest.mark.parametrize(("name", "dose"), [("vitamin B 12", "12"), ("Omega 3", "3")])
def test_a_number_in_a_name_is_still_taken_for_its_strength(name, dose):
    result, ask = run([f"Take {name} once a day."], m(name, 1, change="new"))
    assert doses(result.medicines[0]) == (dose,) and ask == [False]


@pytest.mark.parametrize(
    "line",
    [
        "Take it for 2/3 days.",
        "Come back in 2/3 weeks.",
        "1/2 an hour before food.",
        "1/2 tablet.",
        "1.5 tablets.",
    ],
)
def test_a_fraction_is_read(line):
    result, ask = run(["Take Telma forty.", line], m("Telma", 1, 2, dose="forty"))
    assert doses(result.medicines[0]) == ("forty",) and ask == [False]


@pytest.mark.parametrize(
    ("line", "name", "given", "kept"),
    [
        ("Take Telma 40 a day.", "Telma", "40", ("40",)),
        ("Amlodipine five a day after food.", "Amlodipine", "five", ("five",)),
    ],
)
def test_a_strength_a_day_is_kept_and_doubted(line, name, given, kept):
    result, ask = run([line], m(name, 1, dose=given))
    (only,) = result.medicines
    assert (doses(only), only.doses[0].doubt, ask) == (kept, True, [True])


def test_a_given_number_that_is_not_kept_doubts_the_medicine_and_keeps_its_line():
    lines = ["Take Telma forty.", "Then for 10 days."]
    result, _ = run(lines, medicine("Telma", 1, 2, doses=["forty", "10"]))
    (only,) = result.medicines
    assert (doses(only), only.doses[0].doubt, only.sentences) == (("forty",), True, (1, 2))


@pytest.mark.parametrize(
    "lines",
    [
        ["You take Tramadol fifty at night.", "From today stop it."],
        ["You have been on Tramadol fifty for a month, now stop it."],
        ["Tramadol fifty you had for five days, please stop now."],
        ["Hold the Tramadol fifty for now."],
        ["Tramadol fifty at night.", "It makes you sleepy.", "So stop it."],
    ],
)
def test_a_stop_said_near_a_medicine_is_a_stop(lines):
    result, ask = run(lines, m("Tramadol", 1, dose="fifty"))
    (only,) = result.medicines
    assert (only.change, only.claimed, ask) == ("stopped", "continued", [True])
    assert len(lines) in only.sentences


@pytest.mark.parametrize(
    "lines",
    [
        ["Take Tramadol fifty for five days.", "Then stop."],
        ["Tramadol fifty at night.", "Should I stop it?"],
        ["Tramadol fifty at night.", "Do not stop it."],
        ["Tramadol fifty at night.", "Yes.", "Yes.", "Stop it."],
        ["Tramadol fifty at night.", "Start Telma, stop the pickle."],
        ["Tramadol fifty at night.", "Stop smoking."],
        ["Tramadol fifty at night and stop all oily food."],
        ["Tramadol fifty at night.", "Hold on."],
    ],
)
def test_no_stop_for_a_course_a_question_or_another_medicine(lines):
    result, _ = run(lines, m("Tramadol", 1, dose="fifty"), m("Telma", 2, change="new"))
    assert result.medicines[0].change == "continued"


@pytest.mark.parametrize(
    "line",
    ["Stop smoking.", "Stop tomorrow's test.", "Stop tomorrow.", "Avoid it.", "Not to be taken."],
)
def test_a_stop_of_something_else_bears_none_out(line):
    lines = ["Take Tramadol fifty.", line]
    heard, _ = run(lines, m("Tramadol", 1, dose="fifty"))
    assert heard.medicines[0].change == "continued"
    # a stop that only the draft claims is asked, and "stop smoking" is not shown as its reason
    claimed, ask = run(lines, m("Tramadol", 1, dose="fifty", change="stopped"))
    assert (claimed.medicines[0].change, ask) == ("stopped", [True])
    assert claimed.medicines[0].sentences == ((1,) if "smoking" in line else (1, 2))


@pytest.mark.parametrize("line", ["Stop Telma.", "Stop the Telma.", "Tomorrow stop your Telma."])
def test_a_stop_of_another_medicine_named_right_there_asks_nothing(line):
    result, _ = run(
        ["Tramadol fifty at night.", line], m("Tramadol", 1, dose="fifty"), m("Telma", 2)
    )
    assert (result.medicines[0].change, result.medicines[0].doses[0].doubt) == ("continued", False)


@pytest.mark.parametrize(
    "line",
    [
        "Stop that, Telma we go on with.",
        "Stop taking this, Telma we go on with.",
        "Stop taking this and Telma.",
        "Stop taking this. Telma we go on with.",
    ],
)
def test_a_stop_of_that_one_before_another_name_is_a_stop(line):
    lines = ["Tramadol fifty at night.", line]
    result, ask = run(lines, m("Tramadol", 1, dose="fifty"), m("Telma", 2))
    assert (result.medicines[0].change, ask[0]) == ("stopped", True)


@pytest.mark.parametrize(
    "line",
    [
        "Stop taking Telma.",
        "Now stop using the Telma.",
        "Stop that Telma.",
        "Stop taking your Telma.",
    ],
)
def test_a_stop_of_a_medicine_named_a_little_later_stops_only_that_one(line):
    lines = ["Tramadol fifty at night.", line]
    result, ask = run(lines, m("Tramadol", 1, dose="fifty"), m("Telma", 2, change="stopped"))
    assert [x.change for x in result.medicines] == ["continued", "stopped"]
    assert ask == [True, True]


@pytest.mark.parametrize(
    "line",
    [
        # a dose that is missed
        "If you miss a dose, skip it.",
        "You can skip it today.",
        "I skipped it yesterday.",
        "Skip it till Monday.",
        "Now skip the Tramadol for two weeks.",
        # a stop that hangs on something
        "Stop it if you get a rash.",
        "If you feel dizzy, stop it.",
        "If you stop it, the pressure goes up.",
        "Once you stop it, the pressure goes up.",
        "Before you stop it, call me.",
        "Sometimes I stop it.",
    ],
)
def test_a_dose_left_out_or_a_stop_that_hangs_on_something_is_asked_and_stops_nothing(line):
    lines = ["Tramadol fifty at night.", line]
    result, ask = run(lines, m("Tramadol", 1, dose="fifty"))
    (only,) = result.medicines
    assert (only.change, only.doses[0].doubt, ask) == ("continued", True, [True])
    assert only.sentences == (1, 2)


def test_a_stop_at_once_hangs_on_nothing():
    lines = ["Tramadol fifty at night.", "Stop it at once."]
    result, ask = run(lines, m("Tramadol", 1, dose="fifty"))
    assert (result.medicines[0].change, ask) == ("stopped", [True])


@pytest.mark.parametrize(("word", "pan_d"), [("skip", "new"), ("stop", "stopped")])
def test_a_stop_of_a_longer_name_is_not_that_of_the_name_inside_it(word, pan_d):
    line = f"Take Pan D, actually no, {word} Pan D and start with plain Pan forty."
    result, ask = run([line], m("Pan D", 1, change="new"), m("Pan", 1, dose="forty", change="new"))
    changes = {x.name: x.change for x in result.medicines}
    assert changes == {"Pan D": pan_d, "Pan": "new"}
    assert ask[0] is True


@pytest.mark.parametrize(
    "lines",
    [
        ["Now Telma AM eighty in the morning.", "Stop the old one."],
        ["Now Telma AM eighty in the morning.", "Stop both."],
        ["Now Telma AM eighty in the morning.", "Stop that and take only this."],
        ["Now Telma AM eighty in the morning.", "From now one twenty."],
        # too far from "Telma forty" to be near it
        ["Walk daily.", "Drink water.", "Sleep well.", "Stop the old one, take Telma AM eighty."],
        [
            "Walk daily.",
            "Drink water.",
            "Sleep well.",
            "From now one twenty, that Telma AM eighty.",
        ],
    ],
)
def test_what_is_said_beside_a_longer_name_is_asked_for_the_shorter_one_too(lines):
    """Telma is changed to Telma AM: "the old one" is Telma, although Telma AM was named since."""
    at = next(n for n, line in enumerate(lines, 2) if "Telma AM" in line)
    result, ask = run(
        ["You are on Telma forty.", *lines],
        m("Telma", 1, dose="forty"),
        m("Telma AM", at, dose="eighty", change="new"),
    )
    assert [x.name for x in result.medicines] == ["Telma", "Telma AM"]
    assert ask == [True, True]
    if lines[-1] != "Stop both.":
        assert [x.change for x in result.medicines] == ["continued", "new"]


@pytest.mark.parametrize(
    "line",
    [
        "In place of that, Telma AM eighty from tomorrow.",
        "Instead of this Telma AM eighty at night.",
        "You do not need that, Telma AM eighty we start.",
    ],
)
def test_that_one_replaced_by_the_longer_name_is_asked_for_the_shorter_one(line):
    result, ask = run(
        ["You are on Telma forty in the morning.", line],
        m("Telma", 1, dose="forty"),
        m("Telma AM", 2, dose="eighty", change="new"),
    )
    telma = result.medicines[0]
    assert (telma.name, telma.change, telma.sentences) == ("Telma", "continued", (1, 2))
    assert ask == [True, True]


# the medicine of the first line is replaced by the one in this line
IN_ITS_PLACE = [
    "Instead of that take {new}.",
    "Take {new} instead.",
    "Now {new} in place of it.",
    "Change it to {new}.",
    "We will switch over to {new}.",
    "We will change your tablet to {new}.",
    "In the place of that take {new}.",
    "Leave that and take {new}.",
    "{new} will replace it.",
    "We move to {new}.",
    "I will move you to {new}.",
    "Replace it with {new}.",
    "Now {new}, not the old one.",
    "Now {new}, not the current one.",
    "Now {new}. The old one no.",
    "Not that, {new}.",
]


@pytest.mark.parametrize("line", IN_ITS_PLACE)
@pytest.mark.parametrize("between", [[], ["Walk daily.", "Drink water.", "Sleep well."]])
@pytest.mark.parametrize(
    ("old", "dose", "new", "new_dose"),
    [("Telma", "forty", "Telma AM", "eighty"), ("Losar", "fifty", "Telma", "forty")],
)
def test_a_medicine_that_another_takes_the_place_of_is_asked(
    line, between, old, dose, new, new_dose
):
    lines = [f"You are on {old} {dose}.", *between, line.format(new=f"{new} {new_dose}")]
    result, ask = run(lines, m(old, 1, dose=dose), m(new, len(lines), dose=new_dose))
    first = result.medicines[0]
    assert (first.name, first.change, ask[0]) == (old, "continued", True)
    assert first.sentences == (1, len(lines))


@pytest.mark.parametrize(
    "line",
    [
        "Losar fifty we change to Telma forty.",
        "Losar fifty, Telma forty instead.",
        "Losar fifty, instead Telma forty.",
        "Losar fifty is replaced by Telma forty.",
        "Telma forty replaces Losar fifty.",
        "Change Losar fifty to Telma forty.",
        "Shift from the Losar fifty to Telma forty.",
    ],
)
def test_a_medicine_replaced_in_the_line_that_names_it_is_asked(line):
    result, ask = run([line], m("Losar", 1, dose="fifty"), m("Telma", 1, dose="forty"))
    assert {x.name: a for x, a in zip(result.medicines, ask, strict=True)}["Losar"] is True


@pytest.mark.parametrize(
    "line",
    [
        "Take Telma forty instead.",
        "Instead of that take Telma forty.",
        "Instead of Losar fifty take Telma forty.",
        "Do not change to Losar fifty, Telma forty is good.",
    ],
)
def test_the_medicine_that_takes_the_place_is_not_asked(line):
    losar = [m("Losar", 1, dose="fifty")] if "Losar" in line else []
    result, ask = run([line], m("Telma", 1, dose="forty"), *losar)
    assert {x.name: a for x, a in zip(result.medicines, ask, strict=True)}["Telma"] is False


def test_a_replacement_of_a_named_medicine_is_not_of_another():
    lines = ["Tramadol fifty at night.", "Instead of Losar fifty take Telma forty."]
    _, ask = run(lines, m("Tramadol", 1, dose="fifty"), m("Losar", 2), m("Telma", 2))
    assert ask[0] is False


def test_a_replacement_is_of_the_last_medicine_named_before_it():
    lines = ["Tramadol fifty at night.", "Losar fifty in the morning.", "Change it to Telma forty."]
    _, ask = run(lines, m("Tramadol", 1, dose="fifty"), m("Losar", 2, dose="fifty"), m("Telma", 3))
    assert ask[:2] == [False, True]


@pytest.mark.parametrize(
    "line",
    [
        "Stop both.",
        "Stop both of them.",
        "Hold these till Monday.",
        "Both are not needed.",
        "You can leave both.",
        "Leave both out.",
        "Stop the old one.",
        "The first one we stop.",
        "Stop the other tablet.",
        "Stop the blood pressure tablet.",
        "Stop the two.",
        "Stop one of the two.",
        "Stop either one.",
        "No more of the old one.",
        "You do not need both.",
        "Stop that and take only this.",
    ],
)
@pytest.mark.parametrize(
    "named",
    [
        ["Losar fifty in the morning.", "Telma forty at night."],
        ["Losar fifty in the morning.", "Then after food.", "Telma forty at night."],
        ["Losar fifty in the morning. Telma forty at night."],
    ],
)
def test_a_stop_that_can_mean_an_earlier_medicine_is_asked_for_each(named, line):
    result, ask = run(
        [*named, line], m("Losar", 1, dose="fifty"), m("Telma", len(named), dose="forty")
    )
    assert ask == [True, True]
    assert all(len(named) + 1 in x.sentences for x in result.medicines)


def test_a_stop_of_all_reaches_every_medicine_of_the_list_and_no_other():
    lines = [
        "You had Tramadol fifty.",
        "Walk daily.",
        "Drink water.",
        "Sleep well.",
        "Losar fifty in the morning.",
        "Pan forty before food.",
        "Telma forty at night.",
        "Stop all of them.",
    ]
    _, ask = run(
        lines,
        m("Tramadol", 1, dose="fifty"),
        m("Losar", 5, dose="fifty"),
        m("Pan", 6, dose="forty"),
        m("Telma", 7, dose="forty"),
    )
    assert ask == [False, True, True, True]


@pytest.mark.parametrize(
    "line",
    ["Stop it.", "Stop smoking.", "Do not stop both.", "Take both after food.", "Stop all sweets."],
)
def test_a_stop_of_the_last_one_or_of_none_is_not_asked_for_an_earlier_one(line):
    lines = ["Losar fifty in the morning.", "Telma forty at night.", line]
    _, ask = run(lines, m("Losar", 1, dose="fifty"), m("Telma", 2, dose="forty"))
    assert ask[0] is False


@pytest.mark.parametrize(
    "line",
    [
        "No more Losar fifty and Telma forty.",
        "Leave out Losar fifty and Telma forty.",
        "Leave out both Losar fifty and Telma forty.",
        "Leave out both the Losar fifty and the Telma forty.",
        "Leave out the Losar fifty, and the Telma forty.",
        "You do not need Losar fifty or Telma forty.",
        "Losar fifty and Telma forty stop.",
        "Losar fifty and Telma forty, stop from Monday.",
        "Losar fifty and Telma forty are not needed.",
        "Losar fifty in the morning and Telma forty at night we stop.",
        "Stop Losar fifty in the morning and Telma forty at night.",
        "Stop Losar fifty and then Telma forty.",
        "Stop Losar fifty after food and Telma forty before food.",
        "Losar fifty at night, Telma forty in the morning, stop both.",
        "Losar fifty and Telma forty. Stop both.",
    ],
)
def test_one_stop_for_two_medicines_of_a_line_is_asked_for_both(line):
    _, ask = run([line], m("Losar", 1, dose="fifty"), m("Telma", 1, dose="forty"))
    assert ask == [True, True]


@pytest.mark.parametrize(
    "line",
    [
        "Losar fifty and Telma forty at night, stop smoking.",
        "Losar fifty and Telma forty, stop Ecosprin.",
        "Losar fifty at night, Telma forty we stop.",
    ],
)
def test_a_stop_after_two_medicines_that_is_not_theirs_is_not_asked_for_the_first(line):
    others = [m("Ecosprin", 1)] if "Ecosprin" in line else []
    _, ask = run([line], m("Losar", 1, dose="fifty"), m("Telma", 1, dose="forty"), *others)
    assert ask[0] is False


def test_a_stop_of_the_longer_name_does_not_stop_the_shorter_one():
    lines = ["You are on Telma forty.", "Telma AM eighty at night, now stop it."]
    result, ask = run(lines, m("Telma", 1, dose="forty"), m("Telma AM", 2, dose="eighty"))
    assert [x.change for x in result.medicines] == ["continued", "stopped"]
    assert ask == [True, True]


def test_a_name_heard_only_inside_a_longer_one_keeps_its_place():
    """The draft may point at "Pan D" for Pan although Pan is said further on."""
    lines = ["Take Pan D at night.", "Walk daily.", "Drink water.", "And Pan in the morning."]
    result, _ = run(lines, m("Pan D", 1), m("Pan", 1))
    assert {x.name: x.sentences for x in result.medicines} == {"Pan D": (1,), "Pan": (1,)}


@pytest.mark.parametrize(
    "line",
    [
        "On Monday stop and start Telma.",
        # a mark between: it may be said of the one before
        "Stop, Telma we go on with.",
        "Skip, the Telma we go on with.",
    ],
)
def test_a_stop_with_more_before_the_next_name_is_asked(line):
    lines = ["Tramadol fifty at night.", line]
    result, ask = run(lines, m("Tramadol", 1, dose="fifty"), m("Telma", 2, change="new"))
    assert (result.medicines[0].change, ask[0]) == ("continued", True)


@pytest.mark.parametrize(
    "line", ["Stop the oil.", "Stop taking the oil.", "Avoid oil today.", "Stop the salt and oil."]
)
@pytest.mark.parametrize("more", [[], ["Telma forty in the morning."]])
def test_a_word_of_a_medicines_name_is_never_harmless(line, more):
    """Beside Fish Oil, also when another medicine was named since: then that one is asked."""
    lines = ["Take Fish Oil one thousand at night.", *more, line]
    medicines = [m("Fish Oil", 1, dose="one thousand"), m("Telma", 2, dose="forty")]
    result, ask = run(lines, *medicines[: 1 + len(more)])
    last = result.medicines[-1]
    assert (last.change, last.sentences[-1], ask[-1]) == ("continued", len(lines), True)


def test_a_word_of_the_name_is_not_harmless_before_it_either():
    result, ask = run(
        ["Stop the oil, Fish Oil one thousand."], m("Fish Oil", 1, dose="one thousand")
    )
    assert (result.medicines[0].change, ask) == ("continued", [True])


def test_what_is_no_word_of_the_name_stays_harmless_beside_it():
    result, ask = run(
        ["Fish Oil one thousand.", "Stop salt."], m("Fish Oil", 1, dose="one thousand")
    )
    assert (result.medicines[0].sentences, ask) == ((1,), [False])


@pytest.mark.parametrize(
    "line",
    [
        "Stop tomorrow, Tramadol fifty.",
        "Stop it, that Tramadol fifty.",
        "Not to be taken till Monday, the Tramadol fifty.",
        "Hold on, stop it, the Tramadol fifty.",
        "Stop Telma from today, stop on Monday, the Tramadol fifty.",
        # no mark between, and the end of a course
        "After five days you can stop the Tramadol fifty.",
    ],
)
def test_a_stop_before_the_name_in_its_sentence_is_asked(line):
    result, ask = run([line], m("Tramadol", 1, dose="fifty"), m("Telma", 1))
    (only,) = [x for x in result.medicines if x.name == "Tramadol"]
    assert (only.change, only.doses[0].doubt, ask[0]) == ("continued", True, True)


@pytest.mark.parametrize(
    "line",
    ["Should I stop the Tramadol?", "Avoid the Tramadol today.", "Skip the Tramadol tomorrow."],
)
def test_a_stop_before_the_name_that_may_not_be_for_now_is_asked(line):
    result, ask = run(["Tramadol fifty at night.", line], m("Tramadol", 1, 2, dose="fifty"))
    (only,) = result.medicines
    assert (only.change, only.doses[0].doubt, ask) == ("continued", True, [True])


@pytest.mark.parametrize(
    "line",
    [
        "We stop. Tramadol fifty at night.",
        "Stop smoking, Tramadol fifty at night.",
        "Hold on, Tramadol fifty at night.",
        "Stop Telma, Tramadol fifty at night.",
        "Tomorrow we stop Telma and start Tramadol fifty.",
    ],
)
def test_a_stop_before_the_name_that_is_not_its_own_is_not_asked(line):
    result, _ = run([line], m("Tramadol", 1, dose="fifty"), m("Telma", 1))
    (only,) = [x for x in result.medicines if x.name == "Tramadol"]
    assert (only.change, only.doses[0].doubt) == ("continued", False)


def test_a_stop_in_the_medicines_own_clause_leaves_its_strength_sure():
    result, _ = run(["From today, stop the Tramadol fifty."], m("Tramadol", 1, dose="fifty"))
    assert (result.medicines[0].change, result.medicines[0].doses[0].doubt) == ("stopped", False)


def test_a_name_inside_a_longer_listed_one_is_judged_place_by_place():
    lines = said("Take Telma H in the morning.", "Telma forty we stop.")
    result = draft(
        lines, Model(medicines=[m("Telma H", 1, change="new")], names=["Telma H", "Telma"])
    )
    assert [p.sentences for p in result.unplaced] == [(2,)]


def test_a_name_the_model_respells_lists_the_lines_it_named():
    lines = said("Stop the Brufin from today.", "Yes.", "Yes.", "Yes.", "Yes.")
    result = one(lines, m("Brufen", 1, 2, 3, 4, 5, change="stopped"))
    assert result.medicines == []
    assert [p.sentences for p in result.unplaced] == [(1,), (2,), (3,)]


def test_the_names_question_lists_at_most_three_lines_for_a_name():
    lines = said(*["Telma is good."] * 5)
    result = draft(lines, Model(names=["Telma"]))
    assert [p.sentences for p in result.unplaced] == [(1,), (2,), (3,)]


# three rules of the first round that nothing held to
def test_a_strength_three_sentences_after_a_name_is_not_its():
    lines = said("Telma at night.", "Yes.", "Yes.", "Eighty.")
    result = one(lines, m("Telma", 1, 2, 3, 4, dose="eighty"))
    assert doses(result.medicines[0]) == ()
    assert (4,) in [p.sentences for p in result.unplaced]


def test_a_timing_never_holds_a_unit():
    lines = said("Take Telma with 100 ml of water at night.")
    (only,) = one(lines, medicine("Telma", 1, timing="with 100 ml of water at night")).medicines
    assert only.timing is None


def _timing_out_on(field, part, answers):
    """A model that does not answer `field` the `part`th time it is asked it."""
    seen = []

    def ask(system, user, schema):
        if schema["title"] == field:
            seen.append(user)
            if len(seen) == part:
                raise ModelError("the model took too long")
        return {"found": answers.get(schema["title"], [])}

    return ask


def test_in_a_long_visit_the_answers_of_the_parts_that_came_are_kept():
    lines = said("Start Telma forty.", *["And so on and so on." * 20] * 80)
    ask = _timing_out_on("medicines", 2, {"medicines": [m("Telma", 1, dose="forty")]})
    with pytest.raises(Unfinished) as stopped:
        draft(lines, ask)
    assert [x.name for x in stopped.value.draft.medicines] == ["Telma"]
    assert "medicines" in stopped.value.draft.failed


def test_a_draft_that_ends_early_keeps_no_medicine_among_the_findings():
    lines = said("Telma is working well.")
    answers = {
        "medicines": [m("Telma", 1)],
        "findings": [pick("Telma is working well", 1)],
    }

    def ask(system, user, schema):
        if schema["title"] in ("tests", "next_visit"):
            raise ModelError("the model took too long")
        return {"found": answers.get(schema["title"], [])}

    with pytest.raises(Unfinished) as stopped:
        draft(lines, ask)
    assert stopped.value.draft.picks == []


def test_reason_and_findings_are_short_and_few():
    talk = [f"Finding number {n} is here." for n in "abcdefg"]
    long = " ".join(["word"] * 21)
    lines = said(long, *talk)
    every = [pick(long, 1), *(pick(t.rstrip("."), n) for n, t in enumerate(talk, start=2))]
    result = draft(lines, Model(reason=every, findings=every))
    assert [p.words for p in result.picks if p.field == "reason"] == [t[:-1] for t in talk[:2]]
    assert [p.words for p in result.picks if p.field == "findings"] == [t[:-1] for t in talk[:5]]


@pytest.mark.parametrize(("field", "most"), [("reason", 2), ("findings", 5)])
def test_the_model_is_told_how_few_and_how_long(field, most):
    seen = {}

    def ask(system, user, schema):
        seen[schema["title"]] = schema
        return {"found": []}

    draft(said("Hello."), ask)
    assert seen[field]["properties"]["found"]["maxItems"] == most
    assert seen[field]["$defs"]["Words"]["properties"]["words"]["maxLength"] == 140
    assert seen["tests"]["$defs"]["Words"]["properties"]["words"]["maxLength"] == 200


@pytest.mark.parametrize(
    ("line", "words", "kept"),
    [
        ("Come back in eight weeks.", "eight weeks", "in eight weeks"),
        ("See me after ten days.", "ten days", "after ten days"),
        ("Come back, ten days, no more.", "ten days", "ten days"),
    ],
)
def test_the_next_visit_takes_in_the_word_before_it(line, words, kept):
    result = draft(said(line), Model(next_visit=[pick(words, 1)]))
    assert [p.words for p in result.picks] == [kept]


@pytest.mark.parametrize("words", ["stays", "Continue", "stop", "avoid", "not specified"])
def test_a_timing_or_duration_that_says_neither_when_nor_how_long_is_left_empty(words):
    lines = said(f"Telma {words} for me.")
    (only,) = one(lines, medicine("Telma", 1, timing=words, duration=words)).medicines
    assert (only.timing, only.duration) == (None, None)


@pytest.mark.parametrize(
    "words",
    [
        "at night",
        "after breakfast",
        "daily",
        "weekly",
        "as needed",
        "before sleep",
        "for five days",
        "twice a day",
        "every morning",
        "with food",
        "on an empty stomach",
        "when there is pain",
        "at bedtime",
        "SOS",
    ],
)
def test_a_timing_that_says_when_or_how_often_is_kept(words):
    lines = said(f"Telma {words}.")
    (only,) = one(lines, medicine("Telma", 1, timing=words)).medicines
    assert only.timing == words


BOTH = "You take Telma forty and Ecosprin seventy five."
PAIR = [m("Telma", 1, dose="forty"), m("Ecosprin", 1, dose="seventy five")]


@pytest.mark.parametrize(
    "line",
    [
        "The pressure tablet we will increase to eighty.",
        "We will increase the first one to eighty.",
        "From tomorrow eighty for the pressure.",
    ],
)
def test_a_number_after_a_line_of_two_medicines_doubts_both(line):
    result, ask = run([BOTH, line], *PAIR)
    assert ask == [True, True]
    assert [x.sentences for x in result.medicines] == [(1, 2), (1, 2)]


@pytest.mark.parametrize("line", ["Stop them both from today.", "Stop both of these."])
def test_a_stop_for_them_all_stops_every_medicine_of_the_line(line):
    result, ask = run([BOTH, line], *PAIR)
    assert [x.change for x in result.medicines] == ["stopped", "stopped"]
    assert ask == [True, True]


@pytest.mark.parametrize("line", ["The pressure tablet you can stop now.", "Stop the first one."])
def test_a_stop_that_names_none_of_two_doubts_both_and_stops_neither(line):
    result, ask = run([BOTH, line], *PAIR)
    assert [x.change for x in result.medicines] == ["continued", "continued"]
    assert [x.doses[0].doubt for x in result.medicines] == [True, True]
    assert [x.sentences for x in result.medicines] == [(1, 2), (1, 2)]
    assert ask == [True, True]


def test_a_stop_that_names_one_of_two_is_not_the_others():
    result, _ = run(
        [BOTH, "Stop Telma."], m("Telma", 1, 2, dose="forty", change="stopped"), PAIR[1]
    )
    ecosprin = result.medicines[1]
    assert (ecosprin.change, ecosprin.doses[0].doubt) == ("continued", False)


def test_another_name_in_the_same_line_ends_the_rest_of_that_line():
    lines = ["Take Telma forty and Ecosprin, then eighty."]
    result, ask = run(lines, m("Telma", 1, dose="forty"), m("Ecosprin", 1))
    telma = result.medicines[0]
    assert (telma.doses[0].doubt, ask[0]) == (False, False)


@pytest.mark.parametrize(
    "lines",
    [
        ["Take Cilacar ten in place of Amlong five."],
        ["Take Cilacar ten instead of Amlong five."],
        ["We will replace Amlong five with Cilacar ten."],
        ["Leave out the Amlong five from today.", "Cilacar ten."],
        ["No more Amlong five.", "Cilacar ten."],
        ["You do not need the Amlong five.", "Cilacar ten."],
    ],
)
def test_a_medicine_said_to_be_replaced_or_left_out_is_stopped(lines):
    every = range(1, len(lines) + 1)
    result, _ = run(lines, m("Amlong", *every, dose="five"), m("Cilacar", *every, dose="ten"))
    changes = {x.name: x.change for x in result.medicines}
    assert changes == {"Amlong": "stopped", "Cilacar": "continued"}


@pytest.mark.parametrize(
    "line",
    [
        "Do not skip the Amlong five.",
        "Never skip Amlong five.",
        "Take Amlong five instead of Amlong ten.",
    ],
)
def test_a_medicine_not_to_be_skipped_is_not_stopped(line):
    result, _ = run([line], m("Amlong", 1, dose="five"))
    assert result.medicines[0].change == "continued"


@pytest.mark.parametrize(
    "line",
    ["From tomorrow eighty, the Telma forty is not enough.", "Take eighty instead of Telma forty."],
)
def test_a_number_before_the_name_in_its_own_line_is_near(line):
    _, ask = run([line], m("Telma", 1, dose="forty"))
    assert ask == [True]


# what still comes out settled, and is said in ADR 0044
@pytest.mark.parametrize(
    ("lines", "name", "dose"),
    [
        (["You take Telma forty.", "From tomorrow double it."], "Telma", "forty"),
        (["Earlier it was Telma eighty.", "Continue the Telma."], "Telma", "eighty"),
        (["My friend takes Dolo six fifty.", "You can take Dolo also."], "Dolo", "six fifty"),
    ],
)
def test_what_is_still_settled(lines, name, dose):
    result, ask = run(lines, m(name, 1, 2, dose=dose))
    assert doses(result.medicines[0]) == (dose,) and ask == [False]


@pytest.mark.parametrize(
    ("line", "first"),
    [
        ("Stop Telma forty and Ecosprin seventy five.", "stopped"),
        ("Stop the Telma forty mg tablet and also the Ecosprin seventy five.", "stopped"),
        ("From Monday stop Telma forty and the Ecosprin seventy five.", "stopped"),
        ("Stop Telma forty, and Ecosprin seventy five.", "stopped"),
        ("Stop both of these, Telma forty and Ecosprin seventy five.", "continued"),
        ("Skip Telma forty or Ecosprin seventy five.", "continued"),
    ],
)
def test_a_stop_of_two_in_one_breath_is_asked_for_both(line, first):
    result, ask = run([line], *PAIR)
    assert [x.change for x in result.medicines] == [first, "continued"]
    assert ask == [True, True]


@pytest.mark.parametrize("joined", ["with", "plus", "along with", "as well as"])
def test_a_skip_in_the_medicines_own_clause_is_asked(joined):
    result, ask = run([f"Skip Telma forty {joined} Ecosprin seventy five."], *PAIR)
    assert [x.change for x in result.medicines] == ["continued", "continued"]
    assert ask == [True, True]


def test_a_meal_to_skip_in_its_own_clause_is_not_asked():
    _, ask = run(["Tramadol fifty at night skip dinner."], m("Tramadol", 1, dose="fifty"))
    assert ask == [False]


@pytest.mark.parametrize("last", ["and", "or"])
def test_a_stop_of_three_in_one_breath_is_asked_for_all(last):
    line = f"Stop Pan forty and Telma forty {last} Ecosprin seventy five."
    _, ask = run([line], m("Pan", 1, dose="forty"), *PAIR)
    assert ask == [True, True, True]


@pytest.mark.parametrize(
    "line",
    [
        "Stop Telma forty and start Ecosprin seventy five.",
        "Stop Telma forty and take the Ecosprin seventy five.",
        "Stop Telma forty, Ecosprin seventy five at night.",
        "Do not stop Telma forty and Ecosprin seventy five.",
        "Stop smoking, Telma forty and Ecosprin seventy five at night.",
        "We stop. Telma forty and Ecosprin seventy five at night.",
        "We stop Telma forty. And Ecosprin seventy five at night.",
        "Telma forty is over. We stop Telma. And Ecosprin seventy five at night.",
    ],
)
def test_a_stop_of_the_first_of_two_or_of_neither_is_not_asked_for_the_second(line):
    result, ask = run([line], *PAIR)
    assert (result.medicines[1].change, ask[1]) == ("continued", False)


@pytest.mark.parametrize(
    "words",
    [
        "on Sundays",
        "Monday and Thursday",
        "BD",
        "TDS",
        "OD",
        "with milk",
        "lifelong",
        "long term",
        "till the next visit",
        "during the fever",
    ],
)
def test_a_timing_in_any_other_words_is_kept(words):
    lines = said(f"Telma {words}.")
    (only,) = one(lines, medicine("Telma", 1, timing=words)).medicines
    assert only.timing == words


@pytest.mark.parametrize("words", ["stay", "keep the same", "stopped", "continue it"])
def test_words_that_say_no_time_are_no_timing(words):
    lines = said(f"Telma {words}.")
    (only,) = one(lines, medicine("Telma", 1, timing=words)).medicines
    assert only.timing is None


def test_the_line_of_a_strength_that_was_not_kept_goes_with_the_medicine():
    lines = ["Take Telma forty.", "Telma for 10 days."]
    result, _ = run(lines, medicine("Telma", 1, doses=["forty", "10"]))
    assert result.medicines[0].sentences == (1, 2)


@pytest.mark.parametrize(
    ("line", "words"),
    [
        ("Do not come on Friday, I am away.", "come on Friday"),
        ("Come before Friday.", "Friday"),
        ("Come by Friday.", "Friday"),
    ],
)
def test_a_next_visit_with_not_before_or_by_keeps_its_sentence(line, words):
    result = draft(said(line), Model(next_visit=[pick(words, 1)]))
    assert [p.words for p in result.picks] == [line.rstrip(".")]


@pytest.mark.parametrize(
    "words", ["on the fifteenth", "on the twenty first", "Come on the fifteenth"]
)
def test_a_day_said_in_words_is_a_next_visit(words):
    result = draft(
        said("Come on the fifteenth, on the twenty first."), Model(next_visit=[pick(words, 1)])
    )
    assert len(result.picks) == 1


@pytest.mark.parametrize(
    "lines",
    [["Continue Telma forty.", "Stop Ecosprin."], ["Continue Telma forty, stop Ecosprin."]],
)
def test_a_stop_said_of_the_next_name_is_not_this_ones(lines):
    every = range(1, len(lines) + 1)
    result, _ = run(lines, m("Telma", *every, dose="forty"), m("Ecosprin", len(lines)))
    changes = {x.name: x.change for x in result.medicines}
    assert changes == {"Telma": "continued", "Ecosprin": "stopped"}


def test_a_stop_that_ends_its_sentence_before_the_next_name_is_still_a_stop():
    lines = ["Telma forty, now stop. Ecosprin at night."]
    result, _ = run(lines, m("Telma", 1, dose="forty"), m("Ecosprin", 1))
    assert result.medicines[0].change == "stopped"


def test_another_name_in_a_later_line_ends_what_is_near():
    lines = ["Take Telma forty.", "Ecosprin at night.", "Eighty from tomorrow."]
    result, ask = run(lines, m("Telma", 1, dose="forty"), m("Ecosprin", 2))
    telma = result.medicines[0]
    assert (telma.doses[0].doubt, telma.sentences, ask[0]) == (False, (1,), False)


def test_a_stop_that_names_one_of_two_and_says_that_one_doubts_the_other():
    result, ask = run([BOTH, "Stop that one and keep the Ecosprin."], *PAIR)
    telma = result.medicines[0]
    assert (telma.change, telma.doses[0].doubt, telma.sentences) == ("continued", True, (1, 2))
    assert ask[0] is True


@pytest.mark.parametrize(
    ("line", "words"),
    [
        ("Do the blood test before you come and see me in ten days.", "see me in ten days"),
        ("Come back in two weeks, not later.", "Come back in two weeks"),
        ("Do not worry, come back after two weeks.", "come back after two weeks"),
        ("Do not stop the tablets, see me in a month.", "see me in a month"),
        ("Do not eat anything and come on Friday morning.", "come on Friday morning"),
    ],
)
def test_a_not_or_before_said_of_something_else_leaves_the_next_visit_its_day(line, words):
    result = draft(said(line), Model(next_visit=[pick(words, 1)]))
    assert [p.words for p in result.picks] == [words]
    assert day_said(words, date(2026, 12, 28)) is not None


@pytest.mark.parametrize(
    ("line", "words"),
    [
        ("Not on Friday.", "on Friday"),
        ("If the fever stays, then come and see me in ten days.", "see me in ten days"),
    ],
)
def test_a_next_visit_still_keeps_its_sentence_for_a_condition(line, words):
    result = draft(said(line), Model(next_visit=[pick(words, 1)]))
    assert [p.words for p in result.picks] == [line.rstrip(".")]


@pytest.mark.parametrize(
    "text",
    [
        "Losar fifty, no more.",
        "Losar fifty, no need.",
        "The Losar fifty no need now.",
        "No need of Losar fifty.",
        "Losar fifty. No need for it.",
        "You should not take Losar fifty.",
        "Losar fifty, you must not take it.",
    ],
)
def test_more_ways_to_say_not_to_take_a_medicine_are_asked(text):
    result, asked = run([text], m("Losar", 1, dose="fifty"))
    assert asked == [True]
    assert result.medicines[0].change == "continued"  # it asks, and does not stop


@pytest.mark.parametrize(
    "text",
    [
        "Losar fifty and Telma forty, no more.",
        "Losar fifty and Telma forty, no need.",
        "No more Losar fifty with Telma forty.",
        "No need of Losar fifty and Telma forty.",
        "You should not take Losar fifty and Telma forty.",
    ],
)
def test_the_same_is_asked_for_both_medicines_of_a_line(text):
    _, asked = run([text], m("Losar", 1, dose="fifty"), m("Telma", 1, dose="forty"))
    assert asked == [True, True]


@pytest.mark.parametrize("text", ["No need of both.", "You should not take both."])
def test_the_same_is_asked_for_both_medicines_of_two_lines(text):
    lines = ["Losar fifty in the morning.", "Telma forty at night.", text]
    _, asked = run(lines, m("Losar", 1, dose="fifty"), m("Telma", 2, dose="forty"))
    assert asked == [True, True]


@pytest.mark.parametrize(
    "text",
    [
        "Not the old one, continue Telma forty.",  # it is Telma that goes on
        # with a name beside it, "instead" can be of the medicine
        "Walk in the evening instead, Telma forty.",
        "Instead of milk now Telma forty.",
    ],
)
def test_what_is_quiet_alone_is_asked_before_a_name(text):
    losar, telma = m("Losar", 1, dose="fifty"), m("Telma", 2, dose="forty", change="new")
    assert run(["Losar fifty in the morning.", text], losar, telma)[1] == [True, False]


@pytest.mark.parametrize(
    "text",
    ["The old one is over, Telma forty from now.", "Telma forty from now, the old one is over."],
)
def test_the_old_one_beside_a_new_name_is_asked_without_a_stop(text):
    losar, telma = m("Losar", 1, dose="fifty"), m("Telma", 2, dose="forty", change="new")
    lines = ["Losar fifty in the morning.", text]
    assert run(lines, losar, telma)[1][0]
    alone = run(["Losar fifty in the morning.", "The old one is over."], losar)
    assert alone[1] == [False]


def written(text: str) -> list[str]:
    """The same with "isn't", with another apostrophe and with none."""
    short = text.replace("cannot", "can't").replace("will not", "won't").replace(" not", "n't")
    return [text, short, short.replace("'", "\u2019"), short.replace("'", "")]


@pytest.mark.parametrize(
    "text",
    [
        "Losar fifty is not needed.",
        "Losar fifty is not required.",
        "Losar fifty. It is not needed any more.",
        "Losar fifty. These are not needed.",
        "Losar fifty we do not need.",
        "Losar fifty. You do not need it.",
        "You might not need Losar fifty.",
        "Losar fifty. You do not need it now.",
        "Losar fifty. You do not require it.",
        "Losar fifty, she does not need it.",
        "You do not need Losar fifty.",
        "She does not need Losar fifty.",
        "Losar fifty you need not take.",
        "You need not take Losar fifty.",
        "Losar fifty. You need not use it.",
        "You do not need to take Losar fifty.",
        "Losar fifty. You do not have to take it.",
        "Losar fifty. You do not need to continue it.",
        "You should not take Losar fifty.",
        "Losar fifty. You must not use it.",
        "Losar fifty, we will not continue it.",
        "Losar fifty. You cannot continue it.",
        "Losar fifty. Do not take it.",
        "Losar fifty. Do not use it.",
    ],
)
def test_a_medicine_not_needed_is_asked_however_the_not_is_written(text):
    """ "Losar isn't needed" was settled without a question."""
    results = [run([x], m("Losar", 1, dose="fifty")) for x in written(text)]
    assert [asked for _, asked in results] == [[True]] * 4
    assert len({result.medicines[0].change for result, _ in results}) == 1


@pytest.mark.parametrize(
    "text",
    [
        "Losar fifty. You should not stop it.",
        "Losar fifty. You cannot stop it.",
        "Losar fifty. We will not stop it.",
        "Losar fifty. We did not stop it.",
        "Losar fifty. You must not skip it.",
        "Losar fifty. You do not need to worry.",
        "Losar fifty. You do not need all these tests.",
        "Losar fifty. You need not take it with food.",
    ],
)
def test_a_not_that_ends_nothing_is_quiet_however_it_is_written(text):
    """ "You shouldn't stop it" made the medicine stopped."""
    for x in written(text):
        result, asked = run([x], m("Losar", 1, dose="fifty"))
        assert (result.medicines[0].change, asked) == ("continued", [False])


TWO_LINES = ["Losar fifty in the morning.", "Telma forty at night."]
OF_TWO_LINES = [m("Losar", 1, dose="fifty"), m("Telma", 2, dose="forty")]


@pytest.mark.parametrize(
    "text",
    [
        # what goes on
        "Continue your current medicines for a month.",
        "Continue the existing tablets.",
        "Keep taking the old tablets.",
        "The previous medicines continue as they are.",
        "Same as the previous tablets.",
        "Take it along with your existing medicines.",
        "Take this with your old tablets.",
        "These are the old medicines, continue them.",
        # the medicines of today, and nothing of a stop
        "How are the current medicines?",
        "Are you taking the old tablets?",
        "I took the earlier tablets for a year.",
        "My current tablets are over.",
        "Do not stop the current medicines.",
        "Never skip your current medicines.",
        "There is no change in the current medicines.",
        "Do not worry about the old tablets.",
        # tests
        "You do not need all these tests.",
        "You do not need any of those scans.",
        "We do not need the other report.",
        "No more X-rays.",
        # how to take it
        "Do not take them on an empty stomach.",
        "Do not take it without food.",
        "Do not take these with milk.",
        "Don't take it with tea or coffee.",
        "Do not take both these tablets with alcohol.",
        "You should not take it before food.",
        # food, drink and walking
        "Eat roti instead of rice.",
        "Take buttermilk instead of coffee.",
        "Drink water instead of juice.",
        "Drink water instead.",
        "Walk in the evening instead.",
        "Replace the salt with lemon.",
        "Change your diet to millets.",
        # an arm
        "Hold the other arm up.",
        "Please hold your breath.",
    ],
)
def test_ordinary_talk_after_two_medicines_is_not_asked_about(text):
    result, asked = run([*TWO_LINES, text], *OF_TWO_LINES)
    assert asked == [False, False]
    assert [x.change for x in result.medicines] == ["continued", "continued"]


@pytest.mark.parametrize(
    "text",
    [
        "Continue this, not the old one.",
        "Continue this instead of the old one.",
        "Continue this in place of the old one.",
        "Continue this and leave the old one.",
        "Continue this and stop the old one.",
        "Continue this, the old one can go.",
        "Continue the old one till Monday.",
        "Continue the old one for five days, then the new one.",
        "Continue the old one only today.",
        "Do not keep the old one.",
        "Don't keep taking the old tablets.",
        "Never keep the old one.",
        "You cannot keep the old one.",
        "Why keep the old one?",
        "Instead of continuing the old one take this.",
        "Same as the old one but stronger.",
        "Keep the old one aside.",
        "Keep the old tablets away from now.",
        "The old one can go.",
        "The old one no.",
        "The old one is not suiting you.",
        "The old one isn't suiting you.",
        "The old tablets aren't good.",
        "Finish the old one and take this.",
        "Throw the old tablets.",
        "Remove the old one.",
        "The old one we close.",
        "Reduce the old one.",
        "Double the old one.",
        "You do not need all these tablets.",
        "You do not need these tests and these tablets.",
        "No more of these.",
        "Do not take them.",
        "Do not take them after dinner.",
        "Do not take them at night.",
        "Do not take them with food, stop them.",
        "Do not take them with milk from Monday.",
        "Stop them, do not take them with milk.",
        "Do not take them together, leave both.",
        # one of the two ends: "you are on Telma, now Telma AM, do not take them together"
        "Do not take them together.",
        "Do not take these together.",
        "Do not take all of them together.",
        "Do not take both together.",
        "Do not take both of them together.",
        "Do not take both tablets together with food.",
    ],
)
def test_talk_that_can_be_of_a_stop_is_still_asked_for_both(text):
    _, asked = run([*TWO_LINES, text], *OF_TWO_LINES)
    assert asked == [True, True]


@pytest.mark.parametrize(
    "text",
    [
        "Take that instead.",
        "Drink that instead.",
        "Take the small one instead with milk.",
        "Take the new one after breakfast instead.",
        "Take water and the small tablet instead.",
        "Replace the sugar tablet with a stronger one.",
        "Hold the other one.",
        "Hold the other arm up and stop this one.",
    ],
)
def test_talk_that_can_be_of_a_stop_is_still_asked_for_the_last_one(text):
    _, asked = run([*TWO_LINES, text], *OF_TWO_LINES)
    assert asked[1]


@pytest.mark.parametrize(
    "text",
    [
        "Skip the second cup of tea.",
        "Stop at the other counter.",
        "Hold these papers please.",
        "You can stop the other exercises.",
        "Avoid the other oils also.",
        "Do not use the other ear for the phone.",
        "The first report is not needed.",
        "Stop all these exercises.",
        "Stop all of those exercises.",
        "Hold these two papers.",
        "Stop those classes.",
        "You do not need those bandages.",
    ],
)
def test_a_stop_of_the_other_thing_is_not_asked_for_every_medicine(text):
    result, asked = run([*TWO_LINES, text], *OF_TWO_LINES)
    assert asked == [False, True]  # a word that is not known still asks about the last one
    assert result.medicines[0].change == "continued"


@pytest.mark.parametrize(
    "text",
    [
        "No more of these headaches?",
        "No more of the other games.",
    ],
)
def test_no_more_of_another_thing_is_not_asked(text):
    assert run([*TWO_LINES, text], *OF_TWO_LINES)[1] == [False, False]


@pytest.mark.parametrize(
    "text",
    [
        "Stop these.",
        "Stop these now.",
        "Hold these till Monday.",
        "Stop these two.",
        "These two we stop.",
        "These we stop.",
        "Stop these immediately.",
        "Stop those from tomorrow.",
        "Stop all these.",
        "Stop all these, sir.",
        "Stop all of these tablets.",
        "Stop those white tablets.",
        "Stop these pills.",
        "You do not need those injections.",
        "Stop the first.",
        "Stop the other.",
        "Stop the others.",
        "The first is not needed.",
        "The first you can stop.",
        "Stop the first of these.",
        "Stop the second from Monday.",
        "Stop the other one.",
        "The first stop, the second continue.",
        "Stop the first two.",
        "Stop the first and take the second.",
        "The other we stop.",
        "Stop these together.",
        "These cause swelling, so stop.",
        "Stop these ten days before.",
        "Stop these as they are strong.",
        "Stop the other instead.",
        "Stop the other forty mg.",
        "Stop those painkillers.",
        "Stop all these things.",
    ],
)
def test_a_stop_of_these_or_the_other_is_still_asked_for_both(text):
    assert run([*TWO_LINES, text], *OF_TWO_LINES)[1] == [True, True]


def test_a_food_in_the_name_of_a_medicine_is_no_food():
    lines = ["Fish Oil one thousand at night.", "Take water instead of the oil."]
    assert run(lines, m("Fish Oil", 1, dose="one thousand"))[1] == [True]


@pytest.mark.parametrize(
    ("text", "change"),
    [
        ("Losar fifty do not take it on an empty stomach.", "continued"),
        ("Losar fifty do not take it from Monday.", "stopped"),
        ("Losar fifty stop it together with food.", "stopped"),
    ],
)
def test_how_a_medicine_is_not_taken_does_not_stop_it_in_its_own_clause(text, change):
    result, asked = run([text], m("Losar", 1, dose="fifty"))
    assert (result.medicines[0].change, asked) == (change, [change == "stopped"])


@pytest.mark.parametrize(
    "text",
    [
        "Change both Losar fifty and Telma forty to Amlong five.",
        "Shift from both Losar fifty and Telma forty to Amlong five.",
        "Shift from both the Losar fifty and the Telma forty to Amlong five.",
        "Amlong five replaces both Losar fifty and Telma forty.",
    ],
)
def test_both_that_another_takes_the_place_of_are_asked(text):
    new = m("Amlong", 1, dose="five", change="new")
    result, asked = run([text], m("Losar", 1, dose="fifty"), m("Telma", 1, dose="forty"), new)
    names = [x.name for x in result.medicines]
    assert dict(zip(names, asked, strict=True)) == {"Losar": True, "Telma": True, "Amlong": False}


@pytest.mark.parametrize(
    "text",
    [
        "Telma forty from now and stop that one.",
        "Telma forty from now. That one we stop.",
        "Telma forty we give now, that one we stop.",
        "Take Telma forty and stop that tablet.",
    ],
)
def test_that_one_after_a_new_name_can_be_the_one_before(text):
    lines = ["You are on Losar fifty.", text]
    _, asked = run(lines, m("Losar", 1, dose="fifty"), m("Telma", 2, dose="forty", change="new"))
    assert asked == [True, True]


def test_that_one_after_two_names_can_be_the_first():
    text = "From Losar fifty you go to Telma forty and stop that one."
    _, asked = run([text], m("Losar", 1, dose="fifty"), m("Telma", 1, dose="forty"))
    assert asked == [True, True]


@pytest.mark.parametrize(
    "text",
    [
        "Leave the first one out.",
        "Leave out the first one.",
        "Leave both tablets out.",
        "The first one you can leave.",
        "Those tablets you can leave.",
        "Both you can leave.",
        "Drop both.",
        "Drop them.",
    ],
)
def test_other_words_for_leaving_two_medicines_are_asked_for_both(text):
    _, asked = run([*TWO_LINES, text], *OF_TWO_LINES)
    assert asked == [True, True]


@pytest.mark.parametrize(
    "text", ["You can leave now.", "One drop in both eyes.", "Come, move to the chair."]
)
def test_the_same_words_said_of_something_else_are_not_asked(text):
    assert run([*TWO_LINES, text], *OF_TWO_LINES)[1] == [False, False]


BARE = ["No need.", "Not needed.", "No, no need.", "Not needed now.", "No need now, sir."]


@pytest.mark.parametrize("text", BARE)
def test_a_bare_no_need_is_asked_about_the_medicine_of_the_line_before(text):
    losar, telma = m("Losar", 1, 2, dose="fifty"), m("Telma", 1, 2, dose="forty")
    lines = ["Losar fifty and Telma forty.", "And the Losar?"]
    result, asked = run([*lines, text], losar, telma)
    assert asked == [True, False]
    assert result.medicines[0].change == "continued"  # it asks, and does not stop
    assert result.medicines[0].sentences == (1, 2, 3)
    lines = ["Losar fifty and Telma forty.", f"And the Losar? {text}"]
    assert run(lines, losar, telma)[1] == [True, False]
    lines = ["Losar fifty and Telma forty.", "And the Losar and the Telma?"]
    assert run([*lines, text], losar, telma)[1] == [True, True]


@pytest.mark.parametrize("text", BARE)
def test_a_bare_no_need_after_a_line_that_names_no_medicine_is_quiet(text):
    talk = [*TWO_LINES, "Should I take it with food?", text]
    assert run(talk, *OF_TWO_LINES)[1] == [False, False]


@pytest.mark.parametrize("text", ["The Losar, no need.", "Losar no need now."])
def test_no_need_beside_a_name_is_asked_about_it(text):
    losar, telma = m("Losar", 1, 2, dose="fifty"), m("Telma", 1, dose="forty")
    assert run(["Losar fifty and Telma forty.", text], losar, telma)[1] == [True, False]


def test_a_bare_no_need_is_of_the_last_line_alone():
    assert run([*TWO_LINES, "No need."], *OF_TWO_LINES)[1] == [False, True]


@pytest.mark.parametrize(
    "text", ["It is not needed.", "Not needed, both.", "Not needed from Monday."]
)
def test_a_no_need_with_more_words_is_asked_two_lines_on(text):
    talk = [*TWO_LINES, "Should I take it with food?", text]
    assert run(talk, *OF_TWO_LINES)[1][1]


@pytest.mark.parametrize(
    "text",
    [
        "Instead of both take Amlong five.",
        "Replace both with Amlong five.",
        "Change them to Amlong five.",
        "Shift from both to Amlong five.",
        "We move from both to Amlong five.",
        "Amlong five in place of both.",
        "Amlong five instead of these.",
        "Amlong five replaces both.",
        "Replace the first one with Amlong five.",
    ],
)
def test_both_of_two_lines_that_another_takes_the_place_of_are_asked(text):
    new = m("Amlong", 3, dose="five", change="new")
    result, asked = run([*TWO_LINES, text], *OF_TWO_LINES, new)
    assert [x.name for x in result.medicines] == ["Losar", "Telma", "Amlong"]
    assert asked[:2] == [True, True]


@pytest.mark.parametrize(
    "text",
    [
        "If it suits, continue. If it doesn't, stop it.",
        "If you can't, stop it.",
        "If it isn't, stop it.",
        "If it won't, stop this tablet.",
        "If the cough hasn't, stop it.",
        "If it doesn't, leave it out.",
        "If you can't, skip it.",
        "It didn't, stop it.",
    ],
)
def test_a_not_that_ends_its_clause_is_not_of_the_stop_after_it(text):
    assert run(["Telma forty at night.", text], m("Telma", 1, dose="forty"))[1] == [True]


@pytest.mark.parametrize(
    "text",
    ["If it doesn't, stop both.", "If you can't, stop them.", "If they don't, stop both."],
)
def test_a_not_that_ends_its_clause_does_not_hide_a_stop_of_both(text):
    assert run([*TWO_LINES, text], *OF_TWO_LINES)[1] == [True, True]


def test_a_not_before_a_mark_after_a_name_is_not_of_the_stop_after_it():
    assert run(["Telma forty isn't, stop."], m("Telma", 1, dose="forty"))[1] == [True]


GOING_ON = [
    "Should I continue it?",
    "Is it still needed?",
    "Should I still take it?",
    "Do I continue this tablet?",
]


@pytest.mark.parametrize("question", GOING_ON)
@pytest.mark.parametrize(
    "answer", ["Not needed.", "No need.", "Not required.", "No, not needed now."]
)
def test_a_bare_no_need_after_a_question_about_going_on_is_asked(question, answer):
    lines = ["You are on Losar fifty.", question, answer]
    assert run(lines, m("Losar", 1, dose="fifty"))[1] == [True]
    lines = ["You are on Losar fifty.", f"{question} {answer}"]
    assert run(lines, m("Losar", 1, dose="fifty"))[1] == [True]


@pytest.mark.parametrize("question", GOING_ON)
def test_it_is_the_last_medicine_that_such_an_answer_asks_about(question):
    assert run([*TWO_LINES, question, "Not needed."], *OF_TWO_LINES)[1] == [False, True]


@pytest.mark.parametrize("question", ["Should I take it with food?", "Do I come next week?"])
def test_a_bare_no_need_after_another_question_stays_quiet(question):
    lines = ["You are on Losar fifty.", question, "Not needed."]
    assert run(lines, m("Losar", 1, dose="fifty"))[1] == [False]


@pytest.mark.parametrize(
    "text",
    [
        "Drop the old one.",
        "Cancel the old one.",
        "The previous tablet is cancelled.",
        "Discard the old tablets.",
        "Forget the old one.",
        "We are done with the old one.",
        "End the old one today.",
        "Get rid of the old one.",
        "Bin the old ones.",
        "Change the old one.",
        "The existing one we will change.",
        "Halve the current tablet.",
    ],
)
def test_more_ways_to_end_the_old_one_are_asked(text):
    new = m("Telma", 2, dose="forty", change="new")
    lines = ["You are on Losar fifty.", "From today Telma forty.", text]
    assert run(lines, m("Losar", 1, dose="fifty"), new)[1][0]


@pytest.mark.parametrize(
    "things",
    [
        "these drugs",
        "these vitamins",
        "these supplements",
        "these antacids",
        "these steroids",
        "these statins",
        "these creams",
        "these ointments",
        "these sachets",
        "these gels",
        "these powders",
        "these brands",
        "these inhalers",
        "the other blood thinner",
        "the other statin",
        "the other inhaler",
        "the other drug",
    ],
)
def test_a_stop_of_more_kinds_of_medicine_is_asked_for_both(things):
    assert run([*TWO_LINES, f"Stop {things}."], *OF_TWO_LINES)[1] == [True, True]


@pytest.mark.parametrize(
    "text",
    [
        "Change the dose to a higher one.",
        "Change the strength to a higher one.",
        "Change from this to a stronger one.",
        "Switch from it to the new one.",
    ],
)
def test_more_ways_to_say_a_change_without_a_name_are_asked(text):
    assert run(["You are on Losar fifty.", text], m("Losar", 1, dose="fifty"))[1] == [True]


@pytest.mark.parametrize(
    "text",
    [
        "Telma forty at night, isn't it?",
        "Telma forty at night, isnt it, madam?",
        "You take Telma forty, is not it?",
    ],
)
def test_isnt_it_as_a_tag_is_no_not_it(text):
    # the new one's line is a question, so its own strength is asked: the one before is the test
    losar, telma = m("Losar", 1, dose="fifty"), m("Telma", 2, dose="forty")
    result, asked_of = run(["Losar fifty in the morning.", text], losar, telma)
    assert asked_of[0] is False
    assert result.medicines[0].sentences == (1,)


def test_isnt_it_after_a_medicine_of_the_line_before_asks_nothing():
    assert run([*TWO_LINES, "You take it at night, isn't it, sir?"], *OF_TWO_LINES)[1] == [
        False,
        False,
    ]


@pytest.mark.parametrize(
    "text",
    [
        "You don't need an operation now.",
        "We don't need an ECG today.",
        "You don't need a blood test.",
        "You don't need glasses.",
        "You don't need surgery now.",
        "You don't need admission.",
        "You don't need any rest, sir.",
        "You don't need a bandage.",
        "You don't need bandages for this.",
        "She doesn't need a certificate.",
    ],
)
def test_no_need_of_a_thing_that_is_no_medicine_stops_nothing(text):
    result, asked_of = run([*TWO_LINES, text], *OF_TWO_LINES)
    assert asked_of == [False, False]
    assert [x.change for x in result.medicines] == ["continued", "continued"]


@pytest.mark.parametrize(
    "text",
    [
        "You don't need a tablet for that.",
        "You don't need an injection now.",
        "You don't need a blood pressure tablet now.",
        "You don't need a water pill.",
        "You don't need a second one.",
        "You don't need a second.",
        "You don't need a higher dose.",
        "You don't need a full course.",
        "You don't need a Telma now.",
        "You don't need Telma.",
        "You don't need the rest.",
        "You don't need this.",
        "You don't need surgery or this tablet.",
        "You don't need a test or Telma.",
        "You don't need glasses, or these.",
    ],
)
def test_no_need_that_can_be_of_a_medicine_is_still_asked(text):
    assert run([*TWO_LINES, text], *OF_TWO_LINES)[1][1]


@pytest.mark.parametrize(
    "text",
    [
        "Drop it now.",
        "Drop this one.",
        "Drop the tablet.",
        "You can drop that one now.",
        "Drop these tablets, sir.",
    ],
)
def test_more_ways_to_say_drop_are_asked(text):
    assert run(["You are on Losar fifty.", text], m("Losar", 1, dose="fifty"))[1] == [True]


@pytest.mark.parametrize("text", ["Drop it in water.", "Do not drop it now.", "Drop the salt."])
def test_drop_said_of_something_else_is_not_asked(text):
    assert run(["You are on Losar fifty.", text], m("Losar", 1, dose="fifty"))[1] == [False]


def test_a_new_one_after_the_old_tablets_of_this_week_is_asked():
    lines = [
        "You are on Losar fifty.",
        "From today Telma forty.",
        "Continue the old tablets this week, next week the new one.",
    ]
    new = m("Telma", 2, dose="forty", change="new")
    assert run(lines, m("Losar", 1, dose="fifty"), new)[1][0]


@pytest.mark.parametrize(
    "text",
    [
        "Continue your current medicines and the new one too.",
        "Along with your current tablets take the new one.",
    ],
)
def test_the_new_one_beside_the_old_ones_stays_quiet(text):
    assert run([*TWO_LINES, text], *OF_TWO_LINES)[1] == [False, False]
