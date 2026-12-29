"""Whether anybody is asked about a line that can end, change or replace a medicine: on a medicine's
row, or as a line of its own under what was heard and not placed. The paper agrees with what was
heard, so nothing else asks. No model: each answer is one it can give."""

import importlib
import pkgutil
import re
from dataclasses import replace
from datetime import date

import pytest

from household_vault import visits
from household_vault.schemas.medical import Medicine
from household_vault.visits import note
from household_vault.visits.draft import Draft, Pick
from household_vault.visits.hear import Sentence
from household_vault.visits.note import Answer, Line, answered, lines, record, take_back
from household_vault.visits.place import places
from tests.draft_answers import medicine, one, said
from tests.ends_unnamed import SENTENCES
from tests.must_ask import VISITS

DAY = date(2026, 11, 18)
LOSAR = "Losar fifty in the morning."
TELMA = "Telma forty at night."
_MEDICINE = re.compile(r"(Losar|Telma AM|Telma|Amlong|Fish Oil) (fifty|forty|eighty|five|hundred)")


def visit(
    *talk: str, unheard=(), stored=None, claimed=None, written=None, last=False
) -> list[Line]:
    """The lines of a visit in which the model finds each medicine that is said with a strength.
    `claimed` holds what it says of one beside "continued", `written` what the paper says of one
    instead of what is said: None for a medicine that is not on it. The last question is there only
    when it is asked for: test_last.py is about that."""
    where: dict[tuple[str, str], int] = {}
    for n, text in enumerate(talk, 1):
        for name, dose in _MEDICINE.findall(text):
            where.setdefault((name, dose), n)
    given = [
        medicine(name, n, doses=[dose], change=(claimed or {}).get(name, "continued"))
        for (name, dose), n in where.items()
    ]
    sentences = said(*talk, unsure=unheard)
    draft = one([s for s in sentences if s.heard], *given)
    on_paper = {name: dose for name, dose in where} | (written or {})
    paper = [Medicine(name=name, dose=dose) for name, dose in on_paper.items() if dose]
    found = lines(draft, paper, sentences=sentences, same_day=True, day=DAY, stored=stored or {})
    return [x for x in answered(found, stored or {}) if last or x.part != "last"]


def who_asks(*talk: str, **more) -> tuple[list[str], list[str]]:
    """Who asks a person something: the medicines, by name, and the words of the other lines."""
    asking = [x for x in visit(*talk, **more) if x.needs and x.answer is None]
    rows = [x.about.name for x in asking if x.part == "medicine"]
    return rows, [x.words for x in asking if x.part in ("unplaced", "doubted")]


def asked_about(text: str) -> bool:
    """Whether anybody is asked about the last line of a visit written with " / "."""
    talk = text.split(" / ")
    return any(
        clip.number == len(talk)
        for x in visit(*talk)
        if x.needs and x.answer is None
        for clip in x.clips
    )


def test_nothing_is_asked_when_only_the_medicines_are_said():
    assert who_asks(LOSAR, TELMA) == ([], [])


@pytest.mark.parametrize("text", VISITS)
def test_a_line_that_can_end_or_change_a_medicine_is_asked(text):
    assert asked_about(text)


def test_such_a_line_is_one_question_with_a_stop_among_its_answers():
    found = visit(LOSAR, TELMA, "We leave it for now.")
    (line,) = [x for x in found if x.part == "unplaced"]
    assert ([c.words for c in line.clips], line.needs) == (["We leave it for now."], True)
    assert [c.choice for c in line.choices] == ["nothing", "stopped", "typed", "ask"]
    assert [x.compared.heard.change for x in found if x.part == "medicine"] == ["continued"] * 2
    assert who_asks(LOSAR, TELMA, "We leave it for now.") == ([], ["We leave it for now."])


@pytest.mark.parametrize(
    "text",
    [
        # food, drink, tests, movement and other things
        "Reduce the salt.",
        "Cut down on the rice at night.",
        "Cut the oil, and reduce the rice too.",
        "Walk for half an hour daily.",
        "Drink half a glass of milk.",
        "You can change the diet now.",
        "Cancel the appointment.",
        "Remove your shoes please.",
        "No need for a scan.",
        "You don't need an operation now.",
        "Drink water instead of juice.",
        # what the body does
        "The pain will reduce.",
        "The swelling has reduced a little.",
        "If the fever is lower, come for the test.",
        "Your sugar is higher than last time.",
        "Your BP has increased.",
        "It was on the higher side.",
        # a dose, a count
        "Take half a tablet at night.",
        "One drop in both eyes.",
        # the opposite of a stop
        "Do not change it.",
        "Never reduce it on your own.",
        "No need to change it.",
        "There is no change in your current medicines.",
        "Do not stop your current medicines.",
        "Continue your current medicines for a month.",
        "Finish the whole course.",
        "No need to worry.",
        "You can leave now.",
    ],
)
def test_a_line_that_cannot_be_of_a_medicine_is_quiet(text):
    assert who_asks(LOSAR, TELMA, text) == ([], [])


@pytest.mark.parametrize(
    "text",
    [
        "Reduce the salt, and the tablet too.",
        "The pain will reduce, then leave it.",
        "Your BP is lower, so reduce it.",
        "Your BP is lower. We leave it for now.",
        "The dose is higher than this.",
        "Take only half a tablet.",
        "From now half a tablet.",
        "No, change it.",
        "Reduce the dose, not the salt.",
        "Cancel the appointment and the tablet.",
    ],
)
def test_a_harmless_thing_does_not_hide_what_else_is_said(text):
    assert asked_about(f"{LOSAR} / {TELMA} / {text}")


def test_a_word_of_a_medicines_name_is_no_food_here_either():
    assert who_asks("Fish Oil five at night.", "Reduce the oil.")[1] == ["Reduce the oil."]


def test_nothing_is_asked_before_the_first_medicine_is_named():
    assert who_asks("I finished it last month.", LOSAR) == ([], [])
    assert who_asks(LOSAR, "I finished it last month.") == ([], ["I finished it last month."])


def test_where_no_medicine_is_named_only_a_word_for_one_is_asked_about():
    assert who_asks("Come in.", "We reduce it.") == ([], [])
    assert who_asks("Come in.", "We reduce the tablet.") == ([], ["We reduce the tablet."])


@pytest.mark.parametrize("text", ["Stop both.", "Stop it.", "Change both to Amlong five."])
def test_a_line_that_a_row_asks_about_is_not_asked_twice(text):
    rows, others = who_asks(LOSAR, TELMA, text)
    assert rows and others == []


def test_what_is_said_of_a_medicine_that_is_stopped_already_goes_with_its_row():
    talk = (LOSAR, "Stop it.", "In its place Telma forty at night.")
    assert who_asks(*talk) == (["Losar"], [])
    (losar,) = [x for x in visit(*talk) if x.needs]
    assert [c.number for c in losar.clips if c.main] == [1, 2, 3]


def _with_the_line(paper="fifty") -> tuple[Draft, list[Medicine], list[Sentence]]:
    """The model takes the line for Losar's own, and no rule asks about it on Losar's row."""
    sentences = said(LOSAR, "We leave it for now.")
    draft = one(sentences, medicine("Losar", 1, 2, doses=["fifty"], change="continued"))
    return draft, [Medicine(name="Losar", dose=paper)], sentences


def _found(draft, paper, sentences, stored):
    found = lines(draft, paper, sentences=sentences, same_day=True, day=DAY, stored=stored)
    return [x for x in answered(found, stored) if x.part != "last"]


def test_a_line_on_a_row_that_does_not_ask_is_asked_until_the_row_is_answered():
    visit_ = _with_the_line()
    row, line = _found(*visit_, {})
    assert (row.needs, line.part, line.needs) == (False, "unplaced", True)
    stored = record([row, line], {}, row, Answer("stopped", None, "fifty"))
    (row,) = _found(*visit_, stored)
    assert row.answer.choice == "stopped"
    stored = take_back([row], stored, row)
    assert [(x.part, x.needs) for x in _found(*visit_, stored)] == [("medicine", True)]


def test_an_answer_to_such_a_line_stays_when_a_row_asks_later():
    draft, paper, sentences = _with_the_line()
    found = _found(draft, paper, sentences, {})
    stored = record(found, {}, found[1], Answer("stopped", "Losar", None))
    other = [Medicine(name="Losar", dose="25 mg")]
    row, line = _found(draft, other, sentences, stored)
    assert (row.needs, line.key) == (True, found[1].key)
    assert line.answer == Answer("stopped", "Losar", None)


def test_a_row_that_asks_shows_such_a_line_among_the_first():
    talk = (LOSAR, "We leave it for now.", "Walk daily.")
    sentences = said(*talk)
    draft = one(sentences, medicine("Losar", 1, 2, 3, doses=["fifty"], change="continued"))
    (row,) = _found(draft, None, sentences, {})
    assert [(c.number, c.main) for c in row.clips] == [(1, True), (2, True), (3, False)]


def test_a_line_whose_next_visit_is_asked_is_asked_about_as_well():
    text = "Leave it for now, come after two weeks."
    sentences = said(LOSAR, text)
    draft = one(sentences, medicine("Losar", 1, doses=["fifty"], change="continued"))
    draft = replace(draft, picks=[Pick("next_visit", (2,), "after two weeks")])
    found = _found(draft, [Medicine(name="Losar", dose="fifty")], sentences, {})
    assert [x.part for x in found if x.needs] == ["unplaced", "next_visit"]


def test_what_was_found_is_dropped_with_the_recording():
    """Everything in this package that keeps what it was called with, also what comes later. Only
    the places on a prescription may stay: they hold nothing that was said."""
    modules = [
        importlib.import_module(f"{visits.__name__}.{module.name}")
        for module in pkgutil.iter_modules(visits.__path__)
    ]
    kept = {
        f"{module.__name__}.{name}": value
        for module in modules
        for name, value in vars(module).items()
        if hasattr(value, "cache_info") and value is not places
    }
    visit(LOSAR, "We leave it for now.", written={"Losar": "50 mg"})
    assert len(kept) >= 6
    assert [name for name, x in kept.items() if not x.cache_info().currsize] == []
    note.forget()
    assert [name for name, x in kept.items() if x.cache_info().currsize] == []


# Of the sixty sentences that no list was made for: the others go by without a question
ASKED_OF_THE_SIXTY = [
    "We will close this tablet now.",
    "Let us get rid of the night one.",
    "We can remove the evening one.",
    "Keep it aside for now.",
    "Put that one away.",
    "Let's cut it out.",
    "You are finished with that one.",
    "Take only half of it.",
    "Cut the dose.",
    "Break it in two and take one piece.",
    "Go down to one at night.",
    "We will double it.",
    "Take two instead of one.",
    "From now one, not two.",
    "This new one does the same job.",
    "You will get a different medicine in its place.",
    "One tablet will now do the work of these two.",
]


def test_how_many_of_the_sixty_are_asked():
    asked = [text for text in SENTENCES if who_asks(LOSAR, TELMA, text) != ([], [])]
    assert asked == ASKED_OF_THE_SIXTY


# They mean one medicine of several and do not say which: one question, not one for each medicine
OF_ONE_OF_THEM = [
    "Did you forget the old tablets?",
    "Did anybody change your current medicines?",
    "Avoid the chilli powder.",
    "Stop the face powder.",
    "Continue your current medicines and from tomorrow the new one.",
    "Continue your current medicines, from Monday the new one also.",
    "Along with your current tablets from tonight the new one.",
    "Continue the old tablets this week, next week the new one.",
    "Continue the old one till Monday.",
    "Continue the old one for five days, then the new one.",
    "Continue the old one only today.",
    "Continue this, not the old one.",
    "Same as the old one but stronger.",
    "Do not keep the old one.",
    "Why keep the old one?",
    "Keep the old one aside.",
    "The old one no.",
    "The old one is not suiting you.",
    "The old one is over.",
    "Change the old one to a stronger one.",
    "Stop the old one.",
    "The first one we stop.",
    "Stop the first.",
    "Stop the other tablet.",
    "Stop the other instead.",
    "Stop the other blood thinner.",
    "Stop the blood pressure tablet.",
    "Leave the first one out.",
    "Replace the sugar tablet with a stronger one.",
    "Continue this instead of the old one.",
    "Continue this in place of the old one.",
    "Continue this and leave the old one.",
    "Continue this and stop the old one.",
    "Continue this, the old one can go.",
    "Don't keep taking the old tablets.",
    "Never keep the old one.",
    "You cannot keep the old one.",
    "Instead of continuing the old one take this.",
    "Keep the old tablets away from now.",
    "The old one can go.",
    "The old one isn't suiting you.",
    "The old tablets aren't good.",
    "Finish the old one and take this.",
    "Throw the old tablets.",
    "Remove the old one.",
    "The old one we close.",
    "Reduce the old one.",
    "Double the old one.",
    "Take the new one after breakfast instead.",
    "Take water and the small tablet instead.",
    "Hold the other one.",
    "Stop the other.",
    "The first is not needed.",
    "The first you can stop.",
    "Stop the second from Monday.",
    "Stop the other one.",
    "The first stop, the second continue.",
    "Stop the first and take the second.",
    "The other we stop.",
    "Stop the other forty mg.",
    "Leave out the first one.",
    "The first one you can leave.",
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
    "Stop the other statin.",
    "Stop the other inhaler.",
    "Stop the other drug.",
    "The pressure tablet you can stop now.",
    "Stop the first one.",
]


@pytest.mark.parametrize("text", OF_ONE_OF_THEM)
def test_a_stop_of_one_of_several_is_one_question(text):
    assert who_asks(LOSAR, TELMA, text) == ([], [text])
    # in the line of the two as well, and when there are more of them
    assert who_asks(f"{LOSAR} {TELMA}", text) == ([], [text])
    assert who_asks("Amlong five after food.", LOSAR, TELMA, text) == ([], [text])


@pytest.mark.parametrize(
    "text",
    [
        "Stop both.",
        "Stop all of them.",
        "Stop them.",
        "Stop these.",
        "Stop those white tablets.",
        "Stop everything.",
        "Stop the others.",
        "Stop the two.",
        "Stop the first two.",
        "Take only this and stop that.",
        "Change both to a stronger one.",
        # two of them in one breath
        "Stop it, and the other tablet too.",
        "Stop this and the other one.",
        "Stop this one, also the first one.",
        "Stop the first and the second.",
        "Stop the pressure tablet and the sugar tablet.",
        "Stop the sugar tablet, the pressure tablet also.",
        "Stop the old one and the new one.",
    ],
)
def test_a_stop_of_all_is_still_asked_for_each(text):
    assert who_asks(LOSAR, TELMA, text) == (["Losar", "Telma"], [])


# One line has room for one name, so a change of them all asks on each row, as a stop does
@pytest.mark.parametrize(
    "text",
    [
        "Change both.",
        "Reduce these.",
        "Shift from both.",
        "Increase all the tablets.",
        "Reduce both.",
        "Change all of them.",
        "Change them.",
        "Change everything.",
        "Change the others.",
        "Change these two.",
        "Double both.",
        "Halve both.",
        "Lower both a little.",
        "Swap both.",
        "Switch both.",
        "Taper both.",
        "Take half of both.",
        "Reduce both the tablets to half.",
        "We need a higher dose of both.",
        "We increase the dose of both.",
        "Reduce the dose of these.",
        "Reduce the pressure tablets, both.",
        "Increase both from Monday.",
        "I am changing both of them.",
        "Both we change.",
        "Both, we change today.",
        "These we reduce.",
        "Both will change.",
        "Both have to be changed.",
        "All the tablets should be reduced.",
        "Can you change both?",
        "Will you not change both?",
        "Change both to the stronger ones.",
        "Shift these to the morning.",
        "Increase the strength of both.",
        "Do not stop them, reduce them.",
        # said with a name, or behind a stop of one of them
        "Telma AM eighty, change both.",
        "Stop Telma. Change both.",
        "Telma AM in place of both.",
    ],
)
def test_a_change_of_all_is_asked_for_each(text):
    rows, others = who_asks(LOSAR, TELMA, text)
    assert ({"Losar", "Telma"} <= set(rows), others) == (True, [])
    # it is asked, and never taken for a change: what was heard stays as it was heard
    changes = {x.compared.heard.change for x in visit(LOSAR, TELMA, "Change both.") if x.compared}
    assert changes == {"continued"}


@pytest.mark.parametrize(
    "text",
    [
        "Take both after food.",
        "These are fine, continue all.",
        "All the tablets are at the pharmacy.",
        "Take both half an hour before food.",
        "Take all of them with half a glass of water.",
        "Keep these tablets away from children.",
        "Both are fine, no change.",
        "There is no change in both.",
        "Do not change them.",
        "Don't reduce these on your own.",
        "No need to change these.",
        "We are not changing these.",
        "Continue both and reduce the salt.",
        "Take both, and change your diet.",
        "Your sugar has increased, so continue both.",
        "Your pressure is lower, continue these.",
        "All of them lower the sugar.",
        "Both will reduce the pain.",
    ],
)
def test_what_is_said_of_all_and_changes_none_is_quiet(text):
    assert who_asks(LOSAR, TELMA, text) == ([], [])


@pytest.mark.parametrize(
    "text",
    [
        # what the medicines do, or that nothing changes
        "Both reduce the pressure.",
        "These tablets reduce the acidity.",
        "All of them will reduce your cholesterol slowly.",
        "Continue both and reduce your weight.",
        "Nothing to change, continue both.",
        "Is there any change in both?",
        # another thing is meant by "all", or is changed
        "Change these glasses.",
        "All your reports have changed for the better.",
        "Both your knees are swollen, reduce the stairs.",
        "These days the weather is changing.",
        "Both help to lower the risk of a stroke.",
        "Take both till we change the plan.",
    ],
)
def test_a_change_of_something_else_asks_on_no_row(text):
    """Some are still asked about, once, in a line of their own."""
    assert who_asks(LOSAR, TELMA, text)[0] == []


@pytest.mark.parametrize("text", ["Stop the old one.", "The first one we stop."])
def test_with_one_medicine_so_far_it_is_that_one(text):
    assert who_asks(LOSAR, text) == (["Losar"], [])
    assert who_asks(LOSAR, text, TELMA) == (["Losar"], [])


def test_a_stop_of_one_of_several_beside_a_name_is_of_the_others():
    rows, others = who_asks(LOSAR, "Now Telma forty at night, not the old one.")
    assert "Losar" in rows and others == []


def test_a_stop_of_one_of_several_is_asked_also_when_one_of_them_asks():
    """The model gives the line to Telma, which is asked for its strength: that says nothing of
    Losar."""
    talk = said(LOSAR, TELMA, "Stop the old one.")
    given = [medicine("Losar", 1, doses=["fifty"]), medicine("Telma", 2, 3, doses=["forty"])]
    paper = [Medicine(name="Losar", dose="fifty"), Medicine(name="Telma", dose="80 mg")]
    found = _found(one(talk, *given), paper, talk, {})
    assert [(x.part, x.needs) for x in found] == [
        ("medicine", False),
        ("medicine", True),
        ("unplaced", True),
    ]


def test_a_stop_of_one_of_several_that_the_model_understood_is_asked_on_its_row_and_in_a_line():
    """The model may have the wrong medicine, so the line asks too."""
    talk = said(LOSAR, TELMA, "Stop the old one.")
    given = [
        medicine("Losar", 1, 3, doses=["fifty"], change="stopped"),
        medicine("Telma", 2, doses=["forty"]),
    ]
    paper = [Medicine(name="Losar", dose="fifty"), Medicine(name="Telma", dose="forty")]
    found = _found(one(talk, *given), paper, talk, {})
    assert [
        (x.part, x.about.name if x.part == "medicine" else x.words, x.needs) for x in found
    ] == [
        ("medicine", "Losar", True),
        ("medicine", "Telma", False),
        ("unplaced", "Stop the old one.", True),
    ]


@pytest.mark.parametrize(
    ("text", "named"),
    [
        ("Stop it. The other tablet is not needed.", "Telma"),
        ("Stop Losar. Stop the other one too.", "Losar"),
        ("We stop Telma. The first one also we stop.", "Telma"),
        ("Stop Telma. The old one is not needed.", "Telma"),
    ],
)
def test_the_second_stop_of_a_line_is_asked_beside_the_row_of_the_first(text, named):
    assert who_asks(LOSAR, TELMA, text) == ([named], [text])


@pytest.mark.parametrize(
    ("old", "new"), [("Telma forty", "Telma AM eighty"), ("Losar fifty", "Telma forty")]
)
def test_the_old_one_after_the_new_one_is_one_question(old, new):
    """Telma and Telma AM ask for another reason: a line that names one can be the other's."""
    talk = (f"You are on {old}.", f"Now {new}. The old one no.")
    assert who_asks(*talk)[1] == [talk[1]]
    talk = (talk[0], "Walk daily.", "Drink water.", "Sleep well.", talk[1])
    assert who_asks(*talk)[1] == [talk[-1]]
    talk = (talk[0], f"Now {new} in the morning.", "Stop the old one.")
    assert who_asks(*talk)[1] == ["Stop the old one."]
    doubted = [x for x in visit(*talk) if x.part == "medicine" and "doubt" in x.compared.why]
    assert doubted == []


# The "not" before a mark is not of the stop after it: for every reader of the words of stopping
NOT_BEFORE_A_MARK = [
    "If it doesn't, stop it.",
    "If it suits, continue. If it doesn't, stop it.",
    "If you can't, stop it.",
    "If it isn't, skip it.",
    "If you do not, stop it.",
    "If they don't, stop both.",
]


@pytest.mark.parametrize("text", NOT_BEFORE_A_MARK)
def test_a_stop_after_a_not_is_asked_in_a_line_not_heard_well(text):
    (line,) = [x for x in visit(LOSAR, TELMA, text, unheard=(3,)) if x.part == "doubted"]
    assert line.needs


@pytest.mark.parametrize("text", NOT_BEFORE_A_MARK)
def test_a_stop_after_a_not_is_among_the_lines_shown_first(text):
    """The row asks for another reason, its strength, and the model gave it the line."""
    sentences = said("Losar fifty.", "Walk daily.", "Drink water.", text)
    draft = one(sentences, medicine("Losar", 1, 2, 3, 4, doses=["fifty"], change="continued"))
    (row,) = _found(draft, [Medicine(name="Losar", dose="25 mg")], sentences, {})
    assert [c.number for c in row.clips if c.main] == [1, 4]


@pytest.mark.parametrize(
    "text",
    [
        "If it doesn't, stop Telmaa.",
        "If it doesn't, stop Telmar.",
        "If you can't, skip the Telmaa.",
    ],
)
def test_a_stop_after_a_not_is_asked_beside_a_name_spelled_otherwise(text):
    rows, _ = who_asks(TELMA, "Walk daily.", "Drink water.", "Sleep well.", text)
    assert rows == ["Telma"]


@pytest.mark.parametrize("text", ["Do not stop it.", "Don't skip it."])
def test_a_not_of_the_stop_itself_still_says_nothing(text):
    (line,) = [x for x in visit(LOSAR, text, unheard=(2,)) if x.part == "doubted"]
    assert not line.needs


# "all", "both", "these" with the old or current ones: one name in a line cannot answer for them all
ALL_OF_THE_OLD_ONES = [
    "Throw all the old tablets.",
    "Throw all your old medicines.",
    "Throw these old tablets.",
    "Throw away all the old ones.",
    "Cancel all your current medicines.",
    "Cancel all the old tablets.",
    "Both the old tablets are cancelled.",
    "All your current medicines will change.",
    "We will change all your current medicines.",
    "I am changing all your current medicines.",
    "Change all the old tablets.",
    "Change both the old tablets.",
    "Finish all the old tablets and then start this.",
    "Finish these old tablets first, then the new one.",
    "Finish both the old ones, then the new one.",
    "Reduce both the old tablets.",
    "Reduce all your current medicines to half.",
    "Half of all your current tablets.",
    "Remove all the old ones.",
    "Remove these old tablets from the box.",
    "Discard all your old medicines.",
    "Discard those old tablets.",
    "Get rid of all the old ones.",
    "Forget all the old tablets.",
    "We are done with all the old tablets.",
    "Not these old ones, only this.",
    "Only this, not all those old tablets.",
    "No old tablets now, not even these old ones.",
    "These old ones are not suiting you.",
    "All the old ones till Sunday, then this.",
    "Continue all the old ones till Sunday, then this.",
    "Continue both the old tablets only this week.",
    "Continue these current medicines till Friday only.",
    "Keep all the old tablets aside.",
    "Keep these old tablets away.",
    "Put all the old ones aside.",
    "Close all the old ones.",
    "Leave all the old tablets.",
    "Leave these old tablets.",
    "Drop all the old ones.",
    "Drop these old tablets.",
    "This one in place of all the old tablets.",
]


@pytest.mark.parametrize("text", ALL_OF_THE_OLD_ONES)
def test_the_end_of_all_the_old_ones_is_asked_for_each(text):
    assert who_asks(LOSAR, TELMA, text) == (["Losar", "Telma"], [])


# "all your current medicines" with no word of ending: nobody's row asks, one line does
@pytest.mark.parametrize(
    "text",
    [
        "How are all your current medicines?",
        "Are you taking all your current medicines?",
        "These are your current tablets.",
        "Take all your current medicines as before.",
        "All your current medicines are fine.",
    ],
)
def test_all_the_old_ones_that_nothing_ends_are_one_line(text):
    assert who_asks(LOSAR, TELMA, text) == ([], [text])


# the old one ends and a new one starts in one line: the question on the new one's row says
# nothing of the old one
THE_OLD_ONE_ENDS = [
    "Finish the old one.",
    "Throw the old one.",
    "Cancel the old one.",
    "Leave the old tablet.",
    "The old one is cancelled.",
    "The old one is not suiting you.",
    "We will change the old one.",
    "I will change your current medicine.",
    "Remove the old one.",
    "We close the old one.",
    "Forget the old tablet.",
    "The old one can go.",
    "Keep the old one aside.",
    "Your current tablet is not good for you.",
    "Change the old tablet.",
    "Finish the old strip first.",
    "Reduce the old one.",
    "Stop the old one.",
    "The old one is not needed.",
    "No more of the old one.",
]


@pytest.mark.parametrize("on_paper", [None, "80 mg"], ids=["new", "other strength"])
@pytest.mark.parametrize("old", THE_OLD_ONE_ENDS)
def test_the_old_one_is_asked_beside_the_row_of_the_new_one(old, on_paper):
    text = f"{old} {TELMA}"
    # a plain stop is put on the old one's row, any other end in a line of its own, and
    # "no more of" on both
    plain_stop = old in ("Stop the old one.", "The old one is not needed.")
    both = old == "No more of the old one."
    rows = ["Losar", "Telma"] if plain_stop or both else ["Telma"]
    found = who_asks(LOSAR, text, written={"Telma": on_paper})
    assert found == (rows, [] if plain_stop else [text])


def test_the_old_one_named_long_ago_is_asked_beside_the_row_of_the_new_one():
    talk = (LOSAR, "Walk daily.", "Drink water.", "Sleep well.", f"Finish the old one. {TELMA}")
    assert who_asks(*talk, written={"Telma": None}) == (["Telma"], [talk[-1]])


# only a known thing can be gone without: "it", "them" and any other word before it are asked
@pytest.mark.parametrize(
    ("first", "text", "found"),
    [
        (TELMA, "You don't need it rest for now.", (["Telma"], [])),
        (TELMA, "You don't need them rest for now.", (["Telma"], [])),
        (LOSAR, "You don't need Telmar rest now.", (["Losar"], [])),
    ],
)
def test_no_need_of_a_word_that_is_no_known_thing_is_asked(first, text, found):
    assert who_asks(first, text) == found


@pytest.mark.parametrize(
    "text",
    [
        "You don't need bed rest now.",
        "You don't need a urine test.",
        "You don't need a chest x ray.",
    ],
)
def test_no_need_of_a_known_thing_is_quiet(text):
    assert who_asks(LOSAR, TELMA, text) == ([], [])
