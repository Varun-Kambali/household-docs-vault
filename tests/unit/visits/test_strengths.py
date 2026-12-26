"""Which medicine a strength belongs to. Where the model and the order of words disagree it goes
to neither, and no strength is dropped without a sign. No model: the answers are written here."""

import pytest

from household_vault.visits.words import tokens
from tests.draft_answers import doses, medicine, one, said


def case(lines, *medicines):
    return (tuple(lines), medicines)


BEFORE_THE_NAME = {
    "mg of the second": case(
        ["Continue Telma at night and start 75 mg of Ecosprin after lunch."],
        medicine("Telma", 1, change="continued"),
        medicine("Ecosprin", 1, doses=["75 mg"]),
    ),
    "ml of the second": case(
        ["Give Augmentin Duo twice a day and five ml of Calpol when there is fever."],
        medicine("Augmentin Duo", 1, doses=["five ml"]),
        medicine("Calpol", 1, doses=["five ml"]),
    ),
    "the next line opens with it": case(
        ["Take Telma every morning.", "Five milligrams of Amlodipine at night."],
        medicine("Telma", 1),
        medicine("Amlodipine", 2, doses=["Five milligrams"]),
    ),
    "the second is not listed": case(
        ["Take Telma every morning.", "Five milligrams of Amlodipine at night."],
        medicine("Telma", 1),
    ),
    "the model gives it to the first": case(
        ["Take Shelcal after dinner and 500 mg of paracetamol when it hurts."],
        medicine("Shelcal", 1, doses=["500 mg"]),
    ),
    "in place of": case(
        ["Cilacar in place of Amlong.", "Ten milligrams once a day."],
        medicine("Cilacar", 1, 2, doses=["ten milligrams"]),
        medicine("Amlong", 1, change="stopped"),
    ),
    "a child's syrups": case(
        [
            "Give Augmentin Duo twice a day after food, and five ml of Calpol when he has fever.",
            "Then two point five ml of Cetzine at bedtime.",
        ],
        medicine("Augmentin Duo", 1),
        medicine("Calpol", 1, doses=["5 ml"]),
        medicine("Cetzine", 2, doses=["2.5 ml"]),
    ),
    "add and after": case(
        [
            "Continue Telma and add 5 mg of Amlodipine at night.",
            "And 75 mg of Ecosprin after lunch, for the heart.",
        ],
        medicine("Telma", 1, change="continued"),
        medicine("Amlodipine", 1, doses=["5 mg"]),
        medicine("Ecosprin", 2, doses=["75 mg"]),
    ),
    "straight before another name": case(
        ["Start Telma and 75 Ecosprin."],
        medicine("Telma", 1, doses=["75"]),
        medicine("Ecosprin", 1),
    ),
}
EXPECTED = {  # each medicine's strengths, and the sentences listed
    "mg of the second": ([(), ("75 mg",)], []),
    "ml of the second": ([(), ("five ml",)], [1]),
    "the next line opens with it": ([(), ("Five milligrams",)], []),
    "the second is not listed": ([()], [2]),
    "the model gives it to the first": ([()], [1]),
    "in place of": ([(), ()], [2]),
    "a child's syrups": ([(), ("five ml",), ("two point five ml",)], []),
    "add and after": ([(), ("5 mg",), ("75 mg",)], []),
    "straight before another name": ([(), ()], [1]),
}


@pytest.mark.parametrize("name", BEFORE_THE_NAME)
def test_a_strength_said_before_a_name_is_not_the_earlier_medicines(name):
    lines, medicines = BEFORE_THE_NAME[name]
    result = one(said(*lines), *medicines)
    kept = [doses(m) for m in result.medicines]
    assert (kept, [p.sentences[0] for p in result.unplaced]) == EXPECTED[name]


NOT_DROPPED = {
    "zero point five": (
        ["Take Alprazolam zero point five at night."],
        "Alprazolam",
        ["zero point five"],
        ("zero point five",),
    ),
    "0.5": (["Restyl 0.5 at bedtime."], "Restyl", ["0.5"], ("0.5",)),
    "1": (["Amaryl 1 before breakfast."], "Amaryl", ["1"], ("1",)),
    "a long answer": (
        ["Then Taxim O two hundred, twice a day."],
        "Taxim",
        ["two hundred, twice a day"],
        ("two hundred",),
    ),
    "two numbers in one": (
        ["Glycomet five hundred, but we increase it to thousand from Monday."],
        "Glycomet",
        ["five hundred, but we increase it to thousand"],
        ("five hundred", "thousand"),
    ),
    "hundred alone": (["Take Niftran hundred, twice a day."], "Niftran", ["hundred"], ("hundred",)),
}


@pytest.mark.parametrize("name", NOT_DROPPED)
def test_a_right_strength_is_kept(name):
    lines, medicine_name, given, kept = NOT_DROPPED[name]
    result = one(said(*lines), medicine(medicine_name, 1, doses=given))
    assert [(doses(m), [d.doubt for d in m.doses]) for m in result.medicines] == [
        (kept, [False] * len(kept))
    ]


@pytest.mark.parametrize(
    ("line", "given"),
    [
        ("ORS, one small cup after every vomit.", "one small cup"),
        ("ORS, half a tablet in water.", "half a tablet"),
        ("ORS, half an hour before food.", "half"),
    ],
)
def test_a_count_or_a_time_is_no_strength_and_is_not_listed(line, given):
    result = one(said(line), medicine("ORS", 1, doses=[given]))
    assert ([doses(m) for m in result.medicines], result.unplaced) == ([()], [])


def test_a_number_the_model_made_up_lists_where_the_name_stands():
    lines = said("Take Telma at night.", "Telma is good.")
    result = one(lines, medicine("Telma", 1, doses=["80 mg"]))
    assert doses(result.medicines[0]) == ()
    assert [p.sentences for p in result.unplaced] == [(1,), (2,)]


def test_a_strength_in_a_line_the_model_did_not_name_is_doubted():
    lines = said(
        "Since you added that Amlong, two months.", "Yes.", "Yes.", "Stop the Amlong five today."
    )
    result = one(lines, medicine("Amlong", 1, doses=["five"], change="stopped"))
    (only,) = result.medicines
    assert [(d.words, d.sentence, d.doubt) for d in only.doses] == [("five", 4, True)]
    assert only.sentences == (1, 4)


def test_a_refused_medicine_lists_every_line_that_names_it():
    lines = said("Since that Amlong.", "Yes.", "Stop the Amlong five from today.")
    result = one(lines, medicine("Amlong", 9, doses=["five"]))
    assert result.medicines == []
    assert [p.sentences for p in result.unplaced] == [(1,), (3,)]


def test_a_strength_code_finds_itself_is_doubted():
    lines = said("Start Medrol eight, once in the morning.")
    (only,) = one(lines, medicine("Medrol", 1)).medicines
    assert [(d.words, d.sentence, d.doubt) for d in only.doses] == [("eight", 1, True)]


CHANGED = [
    ["Take Telma forty, sorry, eighty."],
    ["Take Telma forty.", "No, eighty."],
    ["Telma forty at night.", "We will increase it to eighty."],
    ["You take Telma forty, no?", "Yes doctor.", "We go up to eighty."],
    ["Take Telma forty.", "Reduce that to twenty."],
    ["Telma forty.", "Actually eighty."],
    ["Take Telma 40 mg, I mean 80 mg."],
    ["Telma forty is not enough.", "We go down to twenty."],
]


@pytest.mark.parametrize("lines", CHANGED)
def test_a_corrected_or_changed_strength_is_never_left_out(lines):
    given = "40 mg" if "40 mg" in lines[0] else "forty"
    result = one(said(*lines), medicine("Telma", *range(1, len(lines) + 1), doses=[given]))
    new = lines[-1].rstrip(".").split()[-1 if "mg" not in lines[-1] else -2]
    held = [d for d in doses(result.medicines[0]) if new in d]
    (only,) = result.medicines
    doubted = len(lines) in only.sentences and all(d.doubt for d in only.doses)
    assert held or doubted or len(lines) in [p.sentences[0] for p in result.unplaced]


def test_a_timing_never_holds_a_strength():
    lines = said("Pantocid twenty before breakfast.", "No wait, make that Pantocid forty.")
    given = medicine("Pantocid", 1, 2, doses=["40"], timing="twenty before breakfast")
    assert one(lines, given).medicines[0].timing is None


ALL = [*BEFORE_THE_NAME.values()] + [
    case(lines, medicine(name, 1, doses=given)) for lines, name, given, _ in NOT_DROPPED.values()
]


@pytest.mark.parametrize(("lines", "medicines"), ALL)
def test_nothing_settled_is_before_of_or_another_name_and_nothing_given_is_lost(lines, medicines):
    result = one(said(*lines), *medicines)
    listed = {p.sentences[0] for p in result.unplaced}
    everyone = [m["name"].lower() for m in medicines] + ["paracetamol", "amlodipine"]
    for m in result.medicines:
        for dose in m.doses:
            after = lines[dose.sentence - 1].partition(dose.words)[2].lower().split()
            if dose.doubt or not after:
                continue
            following = after[1] if after[0] == "of" else after[0]
            if after[0] == "of" or following.strip(".,") in everyone:
                assert following.strip(".,") == m.name.split()[0].lower()
    for given in medicines:
        kept = [d for m in result.medicines if m.name == given["name"] for d in m.doses]
        for words in given["doses"]:
            number = tokens(words)[0].canon
            held = any(number in [t.canon for t in tokens(d.words)] for d in kept)
            said_in = [
                n for n, text in enumerate(lines, 1) if number in [t.canon for t in tokens(text)]
            ]
            assert held or listed & set(said_in)


@pytest.mark.parametrize(
    "line",
    [
        "No need to starve, just stick to one small katori of rice at lunch.",
        "No, one bowl of curd is fine.",
        "No sweets, but one roti more is all right.",
        "Actually, drink two glasses of water with it.",
        "No, two chapatis and one slice of papaya.",
    ],
)
def test_a_measure_of_food_is_no_strength(line):
    result = one(said("Take ORS at night.", "Walk daily.", "Sleep well.", line), medicine("ORS", 1))
    assert result.unplaced == []


@pytest.mark.parametrize(
    "line",
    ["No, actually make it one.", "Actually make it two teaspoons.", "No, half a teaspoon."],
)
def test_a_new_count_or_spoon_of_medicine_is_still_listed_or_doubted(line):
    result = one(said("Take Calpol five ml.", line), medicine("Calpol", 1, doses=["five ml"]))
    (calpol,) = result.medicines
    assert result.unplaced or any(d.doubt for d in calpol.doses)


@pytest.mark.parametrize(
    "lines",
    [
        ("No, make it eighty.", "A glass of warm milk at night is fine."),
        ("Sorry, eighty, a full glass of water with it.",),
        ("Make it eighty. A bowl of curd with lunch.",),
        ("Make it eighty a glass of warm milk at night is fine.",),
    ],
)
def test_food_said_after_a_strength_does_not_take_it_away(lines):
    result = one(
        said("Take Telma forty once a day.", *lines), medicine("Telma", 1, doses=["forty"])
    )
    (telma,) = result.medicines
    # somebody is asked: the eighty is listed or kept, or the forty is doubted
    assert result.unplaced or "eighty" in doses(telma) or any(d.doubt for d in telma.doses)


def test_a_strength_before_food_in_the_next_sentence_is_still_one():
    result = one(
        said("Take Telma forty. A glass of milk at night."), medicine("Telma", 1, doses=["forty"])
    )
    assert doses(result.medicines[0]) == ("forty",)


def test_a_whole_number_a_glass_is_no_count_of_glasses():
    result = one(
        said("Take Amlong five once a day.", "No, make it ten a glass of water with it."),
        medicine("Amlong", 1, doses=["five"]),
    )
    (amlong,) = result.medicines
    assert result.unplaced or "ten" in doses(amlong) or any(d.doubt for d in amlong.doses)


@pytest.mark.parametrize("food", ["half a glass of water", "quarter of a roti", "1/2 a katori"])
def test_a_fraction_of_a_food_is_still_a_count(food):
    result = one(said(f"Take Telma forty with {food}."), medicine("Telma", 1, doses=["forty"]))
    assert doses(result.medicines[0]) == ("forty",)


@pytest.mark.parametrize("number", ["zero point five", "80/5", "80/12.5"])
def test_a_decimal_or_a_slashed_strength_before_a_glass_is_kept(number):
    result = one(
        said("Take Telma forty once a day.", f"Make it {number} a glass of warm milk helps too."),
        medicine("Telma", 1, doses=["forty"]),
    )
    (telma,) = result.medicines
    assert result.unplaced or len(doses(telma)) > 1 or any(d.doubt for d in telma.doses)


@pytest.mark.parametrize(
    "food", ["1/4 a glass of water", "3/4 a bowl of curd", "1/3 a glass of milk", "2/3 a katori"]
)
def test_the_usual_fractions_of_a_food_are_counts(food):
    result = one(said(f"Take Telma forty with {food}."), medicine("Telma", 1, doses=["forty"]))
    assert doses(result.medicines[0]) == ("forty",)


def telma_forty(*lines):
    """What becomes of "Telma forty" when these lines follow it."""
    result = one(
        said("Take Telma forty in the morning.", *lines), medicine("Telma", 1, doses=["forty"])
    )
    (telma,) = result.medicines
    return result, telma


@pytest.mark.parametrize(
    "line",
    [
        "Four tablets at four different times.",
        "Yes, 4 tablets at 4 different times. I will keep the box ready.",
        "So that is three different tablets.",
        "Aim for below 130 over 80.",
        "The reading is around one fifty over ninety four on most days.",
        "Your BP is 150 over 90.",
        "Your bp was 148 over 92.",
        "The pressure now stays at about 150 over 90.",
        "Let the pressure be 130 over 80.",
        "The pressure is 90 over 51.",
        "The B P is 150 over 90 today.",
        "Your B.P. is 150 over 90.",
        "The b. p. 150 over 90 is high.",
        "Readings of 150 over 90 are too high.",
        "The target for your BP is 130 over 80.",
        "We aim for a pressure of 130 over 80.",
        "Aim for a pressure below 130 over 80.",
        "Keep it under one thirty over eighty.",
        "Above 150 over 90 you call me.",
        "No headache? Good. The pressure is 130 over 80.",  # after a word of change
        "No, take them at four different times.",
    ],
)
def test_a_count_and_a_blood_pressure_put_no_doubt_on_a_strength(line):
    result, telma = telma_forty(line)
    assert [(d.words, d.doubt) for d in telma.doses] == [("forty", False)]
    assert (telma.sentences, result.unplaced) == ((1,), [])


@pytest.mark.parametrize(
    "lines",
    [
        ("Eighty by five from tomorrow.",),  # two parts of one strength
        # "different" only after the number itself, and before what is counted
        ("Eighty, a different tablet.",),
        ("Eighty a different tablet now.",),
        ("Eighty different tablet now.",),
        ("Eighty different tablets this time.",),
        ("Eighty. Different times do not matter.",),
        ("Eighty, different days.",),
        ("Then eighty", "different times are fine."),
        # one strength rather than another, or two parts of one, and no blood pressure
        ("The pressure is eighty over sixty.",),
        ("No, I like eighty over forty.",),
        ("The pressure is one sixty over two hundred.",),
        ("The pressure is eight seventy five over one twenty five.",),
        ("The pressure is one sixty over twelve point five.",),
        # a unit, a time or something counted after it
        ("The pressure is one fifty over seventy five mg.",),
        ("The pressure is one fifty over sixty days.",),
        ("The pressure is one fifty over sixty full days.",),
        ("The pressure is one fifty over sixty to ninety days.",),
        ("The pressure is one fifty over sixty or seventy tablets.",),
        ("The pressure is one fifty over ninety tablets.",),
        # and not two numbers with only "over" between them
        ("The pressure course of one is over, eighty from now.",),
        ("The pressure is one sixty over. Eighty at night.",),
        ("The pressure is ninety over", "eighty at night."),
        # nothing says straight before it that it is a pressure
        ("It was 160 over 100 at home.",),
        ("I like one sixty over ninety.",),
        ("One sixty over ninety is the pressure.",),
        ("Your bp was 148 over 92 and then 160 over 100.",),
        ("The pressure is, one sixty over ninety from now.",),
        ("Now the BP. One sixty over ninety from now.",),
        ("Because of your pressure", "one sixty over ninety from now."),
        # and what stands between them is more than "is still around"
        ("The pressure to one sixty over ninety.",),
        ("With this pressure I want one sixty over ninety.",),
        ("Your pressure is high so one sixty over ninety.",),
        ("Below that one sixty over ninety.",),
        ("Under, one sixty over ninety.",),
        ("The depression one sixty over ninety.",),
        # what a medicine is for
        ("For the pressure now hundred over seventy five at night.",),
        ("For pressure hundred over seventy five.",),
        ("For your BP one fifty over hundred from Monday.",),
        ("For his B.P. two hundred over hundred.",),
        ("For your high blood pressure 200 over 100 twice a day.",),
        ("For my father's pressure 200 over 100.",),
        ("For my father\u2019s pressure 200 over 100.",),
        ("For his very high blood pressure 200 over 100.",),
        ("For the pressure one fifty over sixty or so days.",),
        # two strengths
        ("Morning and night are two different doses.",),
    ],
)
def test_what_only_looks_like_one_still_leaves_a_question(lines):
    result, telma = telma_forty(*lines)
    assert result.unplaced or len(telma.doses) > 1 or any(d.doubt for d in telma.doses)


@pytest.mark.parametrize(
    "lines",
    [
        ("Ten, different days do not matter.",),
        ("Ten. Different times are fine.",),
        ("Then ten", "different times are fine."),
        ("Ten different tablet now.",),
    ],
)
def test_a_small_strength_before_the_word_different_still_leaves_a_question(lines):
    result = one(said("Take Amlong five.", *lines), medicine("Amlong", 1, doses=["five"]))
    (amlong,) = result.medicines
    assert result.unplaced or len(amlong.doses) > 1 or any(d.doubt for d in amlong.doses)


def test_a_strength_that_the_name_stands_before_is_kept_although_it_reads_as_a_pressure():
    line = "With Telma the pressure is 120 over 80."
    result = one(said(line), medicine("Telma", 1, doses=["120"]))
    assert "120" in doses(result.medicines[0])


@pytest.mark.parametrize("strength", ["eighty", "one thirty", "80/5", "80/12.5"])
def test_a_pressure_with_a_number_that_a_medicine_holds_leaves_a_question(strength):
    talk = said(f"Take Telma {strength}.", "And Amlong five.", "Aim for below 130 over 80.")
    result = one(
        talk, medicine("Telma", 1, doses=[strength]), medicine("Amlong", 2, doses=["five"])
    )
    amlong = result.medicines[1]
    assert (amlong.sentences, amlong.doses[0].doubt) == ((2, 3), True)
