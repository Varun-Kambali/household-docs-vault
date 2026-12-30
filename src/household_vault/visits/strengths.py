"""The medicines of a visit, from the model's answers and the sentences. Where the two do not
bear each other out, the doubt goes to a person: a strength is listed or marked doubtful, a
change is shown beside what the model claimed, and nothing is settled here.
"""

from __future__ import annotations

import re
from collections.abc import Collection, Sequence
from dataclasses import dataclass
from decimal import Decimal
from typing import TYPE_CHECKING, Literal

from household_vault.visits.evidence import (
    LOOSE_STRENGTH,
    UNIT,
    Pick,
    Span,
    Speech,
    is_question,
    joined,
    piece,
    plain,
    sentence_of,
)
from household_vault.visits.hear import Sentence
from household_vault.visits.words import COUNTED, FRACTIONS, Token, tokens

if TYPE_CHECKING:
    from household_vault.visits.questions import Medicine

Change = Literal["new", "continued", "stopped", "mentioned"]


@dataclass(frozen=True)
class Dose:
    words: str
    sentence: int  # where the number stands, so that it can be played
    doubt: bool  # False only when the model gave it, a named sentence says it, and order agrees


@dataclass(frozen=True)
class SpokenMedicine:
    name: str
    doses: tuple[Dose, ...]  # in the order said; more than one is for a person to settle
    timing: str | None
    duration: str | None
    change: Change
    claimed: Change  # the model's word for it
    sentences: tuple[int, ...]


_TIME = {f"{w}{s}" for w in ("day", "week", "month", "year", "hour", "minute") for s in ("", "s")}
_TIME |= {"times"}
_COUNTED = {f"{w}{s}" for w in COUNTED for s in ("", "s")}
# food and its vessels, said after a number: they count no medicine. A spoon can, so it is not here
_KITCHEN_WORDS = "katori katoris bowl bowls glass glasses roti rotis chapati chapatis slice slices"
_KITCHEN = set(_KITCHEN_WORDS.split())
_PARTS = {"half", "quarter"} | FRACTIONS  # nothing else with a slash is a count
_BETWEEN = {"a", "an", "small", "big", "full", "more", "whole"}  # "one small cup"
_ARTICLES = {"a", "an", "the", "your", "my", "this", "that"}
_NOT_A_STRENGTH = {  # what follows a number that is a count, a day, a time or another measure
    *("litre", "litres", "liter", "liters", "kilo", "kilos", "kg"),
    *("st", "nd", "rd", "th", "am", "pm", "oclock"),
    *("january", "february", "march", "april", "may", "june", "july"),
    *("august", "september", "october", "november", "december"),
    *_COUNTED,
}
# "two different doses" are two strengths
_SEVERAL = {word for word in _TIME | _COUNTED if word.endswith("s")} - {"doses"}
_GENERIC_WORDS = (
    "the a an your my this that these those new old small big one two other same second third "
    "tablet tablets capsule capsules pill pills medicine medicines medication medications syrup "
    "drop drops injection ointment cream antibiotic antibiotics painkiller pain cholesterol "
    "pressure bp sugar diabetes thyroid blood fever cough eye lubricating morning night"
)
_GENERIC = set(_GENERIC_WORDS.split())
_CLAUSE_WORDS = {"and", "but", "then"}
# between two names of one breath: "stop Losar in the morning and Telma at night"
_BREATH = {"and", "or", "also", "then", "in", "at", "after", "before", "food", "with"}
STOP = re.compile(
    r"(?<!not )(?<!never )(?<!not to )\b(stop|stopped|stopping|discontinue|"
    r"discontinued|hold|pause|paused|pausing"
    r"|leave (it|that|this|them|these|those|both) out)\b"
    r"|\bno longer\b|\bnot any ?more\b|\bdo not take\b|\b(not|no need)( to)? continue\b"
)
_THE = r"(the|that|this|these|those|your|his|her|my)"
_ONE = r"(1|ones|tablets?|capsules?|medicines?|syrup|drops|strip)"
# asked about like a stop, but it makes no medicine stopped: "if you miss a dose, skip it".
# "skipping" is no such word: "every day without skipping"
_NOT_TO_TAKE = re.compile(
    r"\bavoid\b|\bnot to be taken\b|\bnot (needed|required)\b"
    r"|\bnot (need|require)\b(?! to\b)|\bno need (of|for)\b|\b(no more|no need( now)?)$"
    r"|\b((do|should|must|shall) not|need not|no need to|not (need|have) to) (take|use|continue)\b"
    r"|(?<!not )(?<!never )(?<!not to )"
    r"\b(skip\b|skipped\b|leave (it|that|this|them|these|those|both)$"
    rf"|drop ((it|that|this|them|these|those|both)( {_ONE})?|the {_ONE})( (now|sir|madam))*$"
    r"|leave( \w+){1,3} out\b)"
    rf"|\b(it|that|this|them|these|those|both|{_ONE}) (you|we) (can|may|will|should) leave\b"
)
_COURSE_END = re.compile(  # a stop after a length of time ends a course
    r"\b((for|after) (\d+|a) (day|week|month|fortnight)s?|until|till)\b.*\bstop\b"
)
# past the name's own clause, a stop is the medicine's only when nothing else is its object:
# "now stop it" is, "stop smoking" is not
_ITS_OBJECT = re.compile(
    r"$| (it|that|this|them|both|now|today|from|for|till|until|since|taking|using|completely"
    r"|all (of )?(them|these|those)"
    r"|the (first|second|third|other|last)"
    r"|the (tablet|tablets|capsule|capsules|medicine|syrup|drops))\b"
)
# what is no medicine when somebody says to stop it. A word that is missing costs a question:
# "fish" (oil), "pan" (Pan) and "thyroid" (the tablet) are missing on purpose
_COMPLAINT = r"(pain|bleeding|vomiting|cough|fever|itching|swelling|headache|burning|giddiness)"
_FOOD = (
    r"((too much|spicy|oily|fried|outside|junk|cold|sweet|heavy) ((and|or) )?){0,2}"
    r"(salt|sugar|sweets?|oil|ghee|butter|rice|bread|rotis?|chapatis?|pickles?|foods?|snacks"
    r"|breakfast|lunch|dinner|tea|coffee|milk|curd|juice|alcohol|beer|water|drinks?)"
)
_NO_MEDICINE = (
    r"((the|a|an|your|his|her|my|this|that|these|those|all|any|extra|having|taking|of|other"
    r"|first|second) )*"
    rf"({_FOOD}|{_COMPLAINT}|smoking|cigarettes|tobacco|drinking|eating|outside|walks?|walking"
    r"|running|exercise|driving|worry|worrying|tension|stress|tests?|scans?|reports?|x ?rays?)"
)
# to the end of the sentence: "stop the sugar tablet" and "stop smoking and this one" are asked
_SOMETHING_ELSE = re.compile(
    rf" {_NO_MEDICINE}( (, )?((and|or) )?{_NO_MEDICINE}"
    r"| (, )?(for|from|till|until|on|now|today|tomorrow|completely|please|too|also)"
    r"| ((a|that|\d+) )?(day|week|month)s?)*$"
)
_COMPLAINT_STOPPED = re.compile(  # "the vomiting has stopped"
    rf"( ,)?( (and|so|now|then|the|your|his|her|my)( ,)?)* {_COMPLAINT}"
    r"( (has|have|had|also|just))* stopped"
)
# "hold on, let me see" is "wait"; "hold on Monday" and "hold on a week" are asked
_WAIT = re.compile(r" on($| ,| (let|please|(a|1) (second|minute|moment|bit))\b)")
_HOLD_STILL = re.compile(  # "hold the other arm up"
    r"( (the|your|his|her|this|that|both|other|left|right|first|second))*"
    r" (arms?|hands?|legs?|fingers?|head|breath)"
    r"( ,)?( (up|out|down|still|straight|here|there|now|please|for|a|1|second|minute|moment))*$"
)
# how a medicine is not to be taken: "do not take them on an empty stomach". "After dinner" is not
# here, because that can be the dose that ends, nor "together", because one of them can end
_WITH_IT = r"(food|milk|tea|coffee|juice|alcohol)"
_A_WAY = (
    r"(on an empty stomach"
    rf"|(before|after|with|without) ((any|the|your) )?{_WITH_IT}(( ,)?( (and|or))? {_WITH_IT})*)"
)
_NOT_THIS_WAY = re.compile(
    r"( (it|them|these|those|this|that|both|all|any|of|the|your|tablets?|capsules?|medicines?))*"
    rf" {_A_WAY}(( ,)?( (and|or))? {_A_WAY})*$"
)
_UP_TO_A_NAME = re.compile(r"( (the|your|his|her|my))*$")
# "stop taking that Losar" may leave out a mark, so it is asked and makes no stop
_TAKING_A_NAME = re.compile(r"( (taking|using|having|the|your|his|her|my|this|that))+$")
# what a stop can hang on: "if you stop it, the pressure goes up"
_HANGS = re.compile(r"\b(if|unless|(?<!at )once|whenever|when|before|sometimes|people)\b")
_EVERY_ONE = re.compile(r"\b(both|all|them)\b")  # a stop for each medicine of a line
# said straight before a name that does not come again in its line: that one is stopped
_PUT_ASIDE = re.compile(
    r"(?<!not )(?<!never )(?<!not to )"
    r"\b(in place of|instead of|replace|leave out|no more|(do|does) not need)"
    r"( both)?( (a|an|the|your|my|this|that))?$"
)
# one medicine takes the place of another, said without the other's name: "instead of that take
# Telma", "Telma, not that one"
_IN_ITS_PLACE = re.compile(
    r"\binstead\b|\bin (its|that|their) place\b"
    r"|\b(in (the )?place of (it|that|this|them|these|those|both)|leave (it|that|this|them) and)\b"
    r"|(?<!is )\bnot it ,|\bnot (that|this)( 1)? ,"
)
# the same, and a name before it is the old one: "Losar we change to Telma"
_CHANGED = r"(?<!not )(?<!never )\b(chang(e|ed|ing)|switch(ed|ing)?|shift(ed|ing)?"
_REPLACED = re.compile(
    r"(?<!not )(?<!never )\breplac(e|es|ed|ing)\b"
    rf"|{_CHANGED})( (it|that|this|them|these|those|both|you|him|her|over|now|from"
    rf"|{_THE}( \w+){{0,2}} ({_ONE}|dose|strength)))* (to|with)\b"
)
# before a name also "move to", and other words between: else that can be of a diet or a chair
_CHANGED_TO = re.compile(rf"{_CHANGED}|mov(e|ed|ing))( \w+){{0,3}} (to|with)\b")
_UP_TO_ANOTHER = re.compile(r"( (a|an|the|your))*$")
# food, drink or walking takes the place of something: "eat roti instead of rice"
_A_TIME = r"( (in|at|every) (the )?(morning|afternoon|evening|night|day)| (daily|today|now|please))"
_WHEN = rf"{_A_TIME}*"
_FOOD_INSTEAD = re.compile(
    rf" instead of {_NO_MEDICINE}{_WHEN}$"
    rf"|^( (you|we|can|should|must|just|please|and|so|then|better|try|to))*"
    rf"( (eat|drink|take|have|do|go for))? {_NO_MEDICINE}{_WHEN} instead{_WHEN}$"
    rf"| replac(e|es|ed|ing) {_NO_MEDICINE}( (with|by)( \w+){{1,2}})?$"
)
_INSTEAD_OF_A_NAME = re.compile(
    r"\b(instead of|replac(e|es|ed|ing))( both)?( (the|your|his|her|my))*$"
)
_REPLACED_NAME = re.compile(  # "change Losar to Telma", "shift from Losar"
    r"(?<!not )(?<!never )\b(replac(e|es|ing)|chang(e|ing)|switch(ing)?|shift(ing)?)"
    r"( you)?( from)?( both)?( (the|your|his|her|my))*$"
)
_THE_OLD_ONE = rf"{_THE} (old|older|previous|earlier|former|current|existing) {_ONE}"
_OLD_ONE = re.compile(rf"\b{_THE_OLD_ONE}\b")
_AND_NO_LONGER = r".* (aside|away|till|until|then|only|but)\b"
_GOES_ON = re.compile(  # "continue your current medicines", "along with the old one"
    r"(?<!not )(?<!never )(?<!why )(?<!instead of )"
    r"\b((continue|continuing|keep|same as|along with)( (on|taking|using|having|with|all|both|of))*"
    rf"|with(?= your)) {_THE_OLD_ONE}\b(?!{_AND_NO_LONGER})"
    rf"|\b{_THE_OLD_ONE}( ,)?( (you|we|can|will|should|to|please|just|also|all))* continues?\b"
    rf"(?!{_AND_NO_LONGER})"
)
_OLD_ONES_END = re.compile(
    r"\b(no|not|never|none|why)\b"
    r"|\b(instead|in place|leave|finish|throw|clos(e|ed|ing)|(replac|remov|reduc)(e|es|ed|ing)"
    r"|increas(e|es|ed|ing)|double|half|halve|cut|aside|away|till|until|then|only|but"
    r"|drop|cancel(led)?|discard|done|end|rid|bin|forget|over|out|chang(e|ed|ing))\b"
    rf"|\b{_ONE}( \w+){{0,2}} (go|goes)\b(?! on\b)"
)
_STAYS = re.compile(  # "no change in your current medicines", "do not stop the old one"
    r"\b(no|not|never)( \w+)? (stop|skip|miss|forget|worry|change|problem)( \w+){0,2}"
    rf" {_THE_OLD_ONE}\b(?!{_AND_NO_LONGER})"
)
_A_MEDICINE = (
    rf"({_ONE}|pills?|tabs?|syrups|strips|injections?|insulin|ointment|cream|medications?"
    r"|antibiotics?|painkillers?|doses?|drugs?|vitamins?|supplements?|antacids?|steroids?|thinners?"
    r"|statins?|inhalers?|creams|ointments|sachets?|gels?|powders?|sprays?|patch(es)?|lotions?"
    r"|brands?)"
)
# "hold these papers" is of the papers. After "these" a thing ends in an s, and little else does
_THESE = (
    rf"(these|those)(?!( (\d+|both|all))? (?!({_A_MEDICINE}|things|days|weeks|months|as|us|his|this"
    r"|is|was|has|does|yes|always|sometimes|perhaps|afterwards|unless|plus)\b)\w+s\b)"
)
# "stop at the other counter" is of the counter. After "the other" a thing may be any word but these
_NO_THING = (
    r"(and|or|but|so|if|when|while|then|than|that|which|who|though|unless|as|of|for|from|with"
    r"|without|till|until|to|in|on|at|by|after|before|since|during|over|within|off|out|away"
    r"|aside|is|are|was|were|has|have|had|does|do|did|could|should|would|must|need|can|may"
    r"|might|will|not|no|never|i|we|you|he|she|it"
    r"|this|these|them|both|the|a|an|my|your|now|today|tomorrow|tonight|\w+day|again|also|too"
    r"|only|just|first|please|instead|together|altogether|completely|immediately|already|alone"
    r"|itself|maybe|here|there|sir|madam|stop|stopped|start|hold|leave|skip|avoid|continue|take"
    r"|keep|go|goes|gives?|gave|makes?|made|causes?|caused|seems?|needs?|suits?|works?|things?"
    r"|mg|mcg|ml)"
)
_THE_OTHER = rf"{_THE} (first|second|other)(?=( \d\S*)?( ,|$| {_NO_THING}\b))"
# what a person can go without or be told to avoid, beside `_NO_MEDICINE`. Nothing else is: a word
# that is not here is asked about, for "you don't need a diuretic" is a stop
_A_THING = (
    r"(operations?|surgery|ecg|echo|x ?rays?|scans?|mri|ct|ultrasound|angiogram|endoscopy|biopsy"
    r"|tests?|stents?|specialist|cardiologist|referral|opinion|appointments?|certificate"
    r"|admission|wheelchair|walker|stick|bandages?|dressing|plaster|stitches|glasses|shoes|sandals"
    r"|shirt|diet)"
)
# "you don't need an operation now", "a blood test": only a plain ending after it. Before the thing
# only a known word: "it", "them" or a name there can be what is gone without
_NO_NEED_OF_IT = re.compile(
    rf"( (a|an|any))?( (blood|urine|sugar|heart|chest|bed|{_A_THING}))? ({_A_THING}|rest)"
    r"( (, )?(for (this|that|it|now)|right now|now|today|tomorrow|at all|any more|yet|please"
    r"|sir|madam))*$"
)
# said with a stop: it is of each medicine named before it, or can be
_EACH = re.compile(
    r"\b(both|all(?!( of)? (these|those)\b)|them|everything|either|1 of|only (this|that|it)"
    rf"|{_THE}( (first|last|other))? (others|2$)|{_THESE})\b"
)
# or of one of them, and not said which: "stop the other one", "stop the blood pressure tablet"
_ONE_OF_THEM = re.compile(rf"\b({_THE} (\w+ ){{1,3}}{_A_MEDICINE}|{_THE_OTHER})\b")
_IT = r"(it|that|this|them|these|those|both)( 1)?"
# two of them in one breath are each: "stop it, and the other one too", "stop the first, the second"
_ONE_SAID = rf"({_THE} (\w+ ){{0,3}}{_A_MEDICINE}|{_THE} (first|second|other|last)|{_IT})"
_TWO_OF_THEM = re.compile(
    rf"\b{_ONE_SAID}( ,)? (and|or)( ,)?( (also|then))? {_ONE_SAID}\b"
    rf"|\b(stop|leave|skip|hold|avoid)( (taking|out))? {_ONE_SAID} ,( (also|then))? {_ONE_SAID}\b"
)
# said with a stop after a new name: "Telma from now and stop that one"
_THAT_ONE = re.compile(rf"\b(that|this {_ONE})\b")
_NOT_ANY_MORE = re.compile(r"\b(leave out|no more)\b")
# an answer, to a question about a medicine or about anything else
_BARE_NO_NEED = re.compile(
    r"^((no|okay|ok|sir|madam) )*(no need|not needed|not required)"
    r"( (now|then|sir|madam|at all))*$"
)
# the question before it that makes "not needed" a stop: "should I continue it?"
_GOING_ON = re.compile(
    r"\b(continue|still|go on|keep (on )?taking)\b|\b(take|need|use) (it|this|them|these|that)$"
)
_UNDER_WAY = re.compile(r"\bnow\b|\b(been|had)\b")  # a course already run: "stop" means now
_RELATIVE = r"(wife|husband|son|daughter|mother|father|brother|sister|mum|mom|dad)"
_NOT_NOW = re.compile(
    # in the past
    r"\bused to\b|\b(years?|months?) ago\b|\blast year\b|\bpreviously\b|\bin the past\b"
    # not to be taken
    r"|\bavoid\b|\bnever take\b|\ballergic\b"
    # someone else's
    rf"|\b(your|his|her|my) {_RELATIVE}\b.*\b(takes|taking|is on|was on)\b"
    # perhaps later
    r"|\bif\b.*\b(will|would|may|might)\b|\b(will|would|may|might)\b.*\bif\b"
)
CHANGED = re.compile(  # after these, a number is a new strength
    r"\b(sorry|no|i mean|actually)\b"
    r"|\b(increase|increasing|increased|reduce|reducing|reduced|go up|goes up|going up|go down|"
    r"goes down)\b.*\bto\b"
)
# straight before two numbers with "over" between them: they are a blood pressure. Any other word
# in between can make them a strength: "for the pressure we go to 100 over 60"
_PRESSURE = r"(pressure|bp|b p|b\. ?p\.?|readings?)"
_SAYS_PRESSURE = re.compile(
    rf"\b{_PRESSURE}( (is|was|be|stays|at|around|about|of|today|now|still))* $"
    r"|\b(below|under|above) $",
    re.I,
)
# what a medicine is for: "for the pressure now 200 over 100". With "is" or "of" it is a reading
_FOR_PRESSURE = re.compile(
    rf"\bfor( [\w'\u2019]+){{0,4}} {_PRESSURE}( (at|around|about|today|now|still))* $", re.I
)

# -- the net --
# A clear line that holds one of these words, or one of `STOP` or `_NOT_TO_TAKE`, and that nobody is
# asked about becomes a question of its own (`note.lines`). The words are broad, because there is
# always one more way to end a medicine. They never say which one, or that it is stopped.
_PART = rf"({'|'.join(sorted(_PARTS))})"
# without the forms in s: "it lowers the sugar" and "the pain stops" end no medicine
# Some words of `STOP` and `_NOT_TO_TAKE` stand here and in `_NO_MORE_OF_IT` again, on purpose.
# Those two drop a "not" before a word or ask for a closer form; here the word is taken wherever it
# stands and `_is_harmless` judges the "not", so "have you not stopped it?" is asked. `_TWO_OF_THEM`
# has a few once more, as only after a stop is a comma between two things a list of two of them.
_ENDS = re.compile(
    r"\b(stop(ped|ping)?|leav(e|ing)|skip(ped|ping)?|avoid(ed|ing)?|hold(ing)?|held"
    r"|quit(ting)?|cancel(l?ed|l?ing)?|discard(ed|ing)?|throw(n|ing)?|finish(ed|ing)?"
    r"|remov(e|ed|ing)|cut(ting)?|taper(ed|ing)?|drop(ped|ping)?|bin|rid of|chang(e|ed|ing)"
    r"|replac(e|ed|es|ing)|switch(ed|ing)?|shift(ed|ing)?|swap(ped|ping)?|mov(e|ed|ing) to"
    r"|reduc(e|ed|ing)|increas(e|ed|ing)"
    rf"|lower(ed|ing)?|higher|stronger|doubl(e|ed|ing)|halv(e|ed|ing)|{_PART}"
    rf"|clos(e|ed|ing) ({_IT}|{_THE} {_ONE})|tak(e|en|ing) ({_IT}|{_THE} {_ONE}) off"
    r"|(put|keep|kept)( \w+){1,3} (aside|away(?! from)))\b"
)
_NO_MORE_OF_IT = re.compile(
    r"\bno (more|need)\b|\bnot\.? (needed|need|required?)\b|\bneither\b|\bnone of\b"
    r"|\b(not|never)\.? (to )?(be )?(tak(e|en|ing)|giv(e|en|ing)|us(e|ed|ing)|continu(e|ed|ing))\b"
    rf"|\b(not|nothing|no {_ONE}) (till|until)\b|\bnot have {_IT}\b|\bnot\b.* any more\b"
    rf"|\binstead\b|\bin ((the )?place of|(its|that|their) place)\b|\b{_THE} new (1|ones)\b"
    rf"|\b{_THE_OLD_ONE}\b.* new {_ONE}\b"  # "the old one this week, from Monday a new one"
)
_DENIED = re.compile(r"(?<! why) (not|never|no|any|without)( (need |have )?to| ever)?$")
_OF_IT = re.compile(rf" {_IT}\b")  # "no, change it" with the mark missing
# what is no medicine
_HARMLESS = rf"({_NO_MEDICINE}|((the|a|an|any|your|his|her|my) )?{_A_THING})"
# said right after such a word, to the end of the sentence: "cut down on the salt at night"
_OF_A_THING = re.compile(
    rf"( (down|out|off|up|on|of|to|from|for))* {_HARMLESS}(( ,)?( (and|or))? {_HARMLESS}|{_A_TIME}"
    r"|( ,)? (for|from|till|until|on|tomorrow|completely|too|also|sir|madam)"
    r"|( (a|that|\d+))? (day|week|month)s?)*$"
)
# said right before it: "the pain has reduced", and of an amount "your sugar is lower"
_BEFORE_IT = (
    r"(^|,)( (and|so|but|now|then|if|when|once|because|since|also|the|your|his|her|my)( ,)?)*"
)
_IS = (
    r"( (has|have|had|is|are|was|were|will|should|may|can|also|just|already|be|get|got|a|little))*$"
)
_OF_A_COMPLAINT = re.compile(rf"{_BEFORE_IT} {_COMPLAINT}{_IS}")
_READING = rf"({_PRESSURE}|sugar|weight|cholesterol|counts?|levels?|pulse)"
_OF_A_READING = re.compile(rf"{_BEFORE_IT} (blood )?{_READING}{_IS}")
_AMOUNT = re.compile(r"reduc|increas|lower|higher|chang|doubl")
_OTHER_USES = re.compile(  # of these words
    rf"(leave|leaving)( now$| {_IT} there\b)"
    r"|(higher|lower) (side|price|cost|back|abdomen|belly|leg|limb)\b"
    rf"|{_PART}( (a|an|the))? ({'|'.join(sorted(_TIME | _KITCHEN))}|past)\b"
    r"|(switch(ed|ing)?|cut(ting)?) o(ff|n) the lights?\b|throw(n|ing)? up\b|double vision\b"
    r"|(reduced|increased|lower) (sensation|power|vision|hearing|movement|appetite)\b"
    r"|finish(ed|ing)? (the|your) (whole|full|entire) course\b"
    r"|mov(e|ed|ing) to (the|that|this) (chair|bed|couch|room)\b"
    r"|(no|not\.?) need to (come|go(?! on)|bring|worry|fear|panic|starve|wait|fast|see|call|check"
    r"|test|change|stop|skip|reduce|increase)\b"
)
# a dose and nothing else: "take half a tablet". "Only half a tablet" and "from now half" are asked
_A_COUNT = re.compile(rf"^(take|give)( \d+)? {_PART}( an?)? ({'|'.join(COUNTED)})s?{_WHEN}$")
_JOINED = re.compile(r"(( ,)?( (and|or|but|also|then|so))?)*$")  # to the next such word
# "one drop", "the cut is healing"
_A_NOUN = re.compile(r" (\d\S*|a|the|each|eye|every|last|small)$")
_THAN = re.compile(rf"\b({_A_MEDICINE}|strength)\b")  # "the dose is higher than this" is of one
# those of `_ENDS` that say another dose or another medicine
_CHANGE = (
    r"(chang|replac|switch|shift|swap|mov|reduc|increas|lower|higher|stronger|doubl|halv|taper|cut)"
)
_CHANGING = re.compile(rf"{_CHANGE}|{_PART}$")
# Said of them all ("change both") it is asked about for each, because one line has room for one
# name. Where a thing follows ("all your reports", "both your knees") it is not said of medicines
_ALL_OF_THEM = re.compile(
    rf"\b(both|all|them|everything|these|those|{_THE} (others|2))"
    r"( (of|both|all|them|these|those|2|the|your|his|her|my))*+"
    rf"(( \w+){{0,2}} {_A_MEDICINE}\b"
    rf"|(?=$| ,| ({_NO_THING}|{_CHANGE}\w*|{_PART}|\d\S*|\w+ly|next|once|twice|little|bit)\b))"
)
# nor is it where the word changes something else, as what they do: "both reduce the pressure"
_OF_ANOTHER_THING = re.compile(
    r"( (down|up|off|out|of|on|in|to|from))*"
    rf"( (the|a|an|your|his|her|my|our) \w+| (blood )?({_READING}|{_COMPLAINT}|acidity)"
    r"| (some|any)thing)\b"
)
_OF_A_MEDICINE = re.compile(
    rf"( \w+){{0,3}} ({_A_MEDICINE}|strengths?|both|all|them|these|those|others|2)\b"
)
_NOTHING = re.compile(r"\b(any|nothing( (to|will|is|has|be|else|more|we|i|you|need|needs))*)$")


def _in_one_go(speech: Speech, first: int, last: int) -> bool:
    """No mark and no line end between the words from `first` to `last`."""
    line = speech.token(first).idx
    rest = [speech.token(n) for n in range(first + 1, last + 1)]
    return all(word.idx == line and not word.stop for word in rest)


def _counts_different(speech: Speech, at: int) -> bool:
    """ "4 different times": a small number of several things. "Eighty, a different tablet" is a
    strength."""
    word = speech.canon(at)
    if speech.canon(at + 1) != "different" or speech.canon(at + 2) not in _SEVERAL:
        return False
    small = speech.token(at).number and "/" not in word and Decimal(word) <= 10
    return small and _in_one_go(speech, at, at + 2)


def _next_word(speech: Speech, at: int) -> str:
    """The word after `at` that says what the number counts."""
    if _counts_different(speech, at):
        return speech.canon(at + 2)
    after = at + 1
    while speech.canon(after) in _BETWEEN:
        after += 1
    return speech.canon(after)


def _in_two_parts(word: str) -> bool:
    """ "80/5" counts nothing, whatever follows it."""
    return "/" in word and word not in FRACTIONS


def _is_rate(speech: Speech, at: int) -> bool:
    """ "40 a day": a strength, or a count of something taken that often. It is doubted."""
    if _in_two_parts(speech.canon(at)):
        return False
    return speech.canon(at + 1) in ("a", "an") and _next_word(speech, at) in _TIME


def _tablet_strength(speech: Speech, at: int) -> bool:
    """ "Eighty tablet" is the 80 mg one, and "80/5 tablets" are of that strength. "Thirty
    tablets" and "one tablet" are counts."""
    word = speech.canon(at)
    if _in_two_parts(word):
        return True
    if speech.canon(at + 1) not in ("tablet", "capsule") or not speech.token(at).number:
        return False
    return "/" not in word and Decimal(word) > 10


def _counts_food(speech: Speech, at: int) -> bool:
    """A small number with a food word beside it, no mark or line end between: "one katori"."""
    word = speech.canon(at)
    part = word in _PARTS
    if not (part or ("/" not in word and Decimal(word) <= 10)):
        return False
    after = at + 1
    # "half a glass" is a part of one; "ten a glass" is never ten glasses
    between = _BETWEEN if part else _BETWEEN - {"a", "an"}
    while speech.canon(after) in between:
        after += 1
    return speech.canon(after) in _KITCHEN and _in_one_go(speech, at, after)


def _strength(speech: Speech, at: int) -> Span | None:
    """The number at `at` with its unit, unless it counts days, tablets or the like."""
    word = speech.canon(at)
    if not (speech.token(at).number or word in ("half", "quarter")) or speech.glued(at):
        return None
    counted = "" if _in_two_parts(word) else _next_word(speech, at)
    small = word in ("1", "0.5") or word in _PARTS
    if _counts_food(speech, at) or (small and counted in _COUNTED):
        return None
    if counted in _TIME and (small or (Decimal(word) < 100 and not _is_rate(speech, at))):
        return None
    unit = speech.canon(at + 1)
    return Span(at, at + 2 if unit in UNIT.values() or unit in _COUNTED else at + 1)


def _goes_to(speech: Speech, span: Span, names: list[tuple[Span, str]]) -> str | None:
    """Whose strength the order of words says this is. "Of" and a name straight after it say
    what follows; otherwise the last name before it, or else the first after."""
    at, idx = span.end, speech.token(span.start).idx
    starts = {hit.start: key for hit, key in sorted(names, key=lambda n: n[0].end)}
    if at < len(speech.stream) and speech.token(at).idx == idx:
        if speech.canon(at) == "of":
            at += 1
            while speech.canon(at) in _ARTICLES:
                at += 1
            return starts.get(at)
        if at in starts and not speech.token(at).stop:
            return starts[at]
    near = [n for n in names if abs(speech.token(n[0].start).idx - idx) <= 2]
    before = [n for n in near if n[0].start <= span.start]
    if before:
        return max(before, key=lambda n: (n[0].start, n[0].end))[1]
    return min(near, key=lambda n: n[0].start)[1] if near else None


def _said_after(speech: Speech, own: list[Span], others: list[Span]) -> list[Span]:
    """Strengths code itself finds after a medicine's name, to the end of the next sentence: one
    straight after the name, one with a unit in the name's own clause or opening the next
    sentence, and one that corrects ("make it eighty")."""
    starts = {hit.start for hit in others}
    found: list[Span] = []
    for hit in own:
        last = speech.token(hit.end - 1).idx + 1
        for at in range(hit.end, len(speech.stream)):
            if speech.token(at).idx > last or at in starts:
                break
            counts = speech.canon(at + 1) in _COUNTED and not _tablet_strength(speech, at)
            if (span := _strength(speech, at)) is None or counts:
                continue
            with_unit = span.end - span.start == 2
            straight = at == hit.end and not speech.token(at).stop
            before = f"{speech.canon(at - 2)} {speech.canon(at - 1)}"
            corrects = before in ("make it", "make that") or speech.canon(at + 1) == "instead"
            beside = with_unit and (
                at == hit.end
                or not any(speech.token(n).stop for n in range(hit.end, at + 1))
                or speech.token(at - 1).idx != speech.token(at).idx
            )
            if beside or corrects or straight:
                found.append(span)
    return found


def _near(speech: Speech, own: list[Span], others: list[Span]) -> set[int]:
    """What is said after a medicine's name: to the end of the second sentence after it, or
    until another medicine is named. Another name in the name's own line ends the rest of that
    line only: which of the two the next sentences speak of is for a person to say."""
    starts = {hit.start for hit in others}
    out: set[int] = set()
    for hit in own:
        line = speech.token(hit.end - 1).idx
        cut = False
        for at in range(hit.end, len(speech.stream)):
            here = speech.token(at).idx
            if here > line + 2 or (at in starts and here != line):
                break
            cut = cut or at in starts
            if not (cut and here == line):
                out.add(at)
    return out


def _before_in_line(speech: Speech, own: list[Span]) -> set[int]:
    """What is said in a medicine's own line before its name."""
    return {
        at
        for hit in own
        for at in range(hit.start)
        if speech.token(at).idx == speech.token(hit.start).idx
    }


def _put_aside(speech: Speech, hit: Span, own: list[Span]) -> bool:
    """ "In place of Amlong": the name is stopped, unless the line says it again."""
    line = speech.token(hit.start).idx
    if any(o != hit and speech.token(o.start).idx == line for o in own):
        return False
    before = [n for n in _before_in_line(speech, [hit]) if n >= hit.start - 5]
    return bool(before) and bool(_PUT_ASIDE.search(plain(speech, Span(min(before), hit.start))))


def _is_pressure(speech: Speech, at: int, held: Collection[str]) -> bool:
    """One of the two numbers of a blood pressure: "below 130 over 80". Something before it must
    say so, and neither may be among `held`, the strengths of the visit's medicines: "one fifty
    over seventy five" can be one strength liked better than another, and "one fifty over sixty
    days" a new one."""
    high = at if speech.canon(at + 1) == "over" else at - 2
    low = high + 2
    if high < 0 or low >= len(speech.stream) or speech.canon(high + 1) != "over":
        return False
    first, last = speech.token(high), speech.token(low)
    if not (first.number and last.number and _in_one_go(speech, high, low)):
        return False
    before = speech.text[first.idx][: first.start]
    if not _SAYS_PRESSURE.search(before) or _FOR_PRESSURE.search(before):
        return False
    numbers = {first.canon, last.canon}
    if numbers & {part for strength in held for part in strength.split("/")}:
        return False
    ranges = speech.canon(low + 1) in ("to", "or") and speech.canon(low + 2)[:1].isdigit()
    end = low + 2 if ranges else low  # "over sixty to ninety days"
    after = {speech.canon(end + 1), _next_word(speech, end)}
    if after & (_TIME | _NOT_A_STRENGTH | set(UNIT.values())) or "/" in "".join(numbers):
        return False
    # the second part of an inhaler's strength is 50 or less: "100 over 50"
    return 90 <= Decimal(first.canon) <= 230 and 50 < Decimal(last.canon) < Decimal(first.canon)


def is_loose(speech: Speech, at: int, held: Collection[str]) -> bool:
    """A number that could be a strength: not a count, a day, a time or a blood pressure. `held`
    are the numbers of the strengths that the medicines of the visit have."""
    span = _strength(speech, at)
    if span is None or (speech.canon(at) == "1" and not _unit_of(speech, span)):
        return False  # a bare "one" is "that one", or one tablet
    if _is_pressure(speech, at, held):
        return False
    after = {speech.canon(at + 1), _next_word(speech, at)}
    return _tablet_strength(speech, at) or not after & _NOT_A_STRENGTH


def _for_now(speech: Speech, at: int) -> bool:
    """Whether the sentence at `at` says something about this patient now."""
    sentence = sentence_of(speech, at)
    return not (is_question(speech, sentence) or _NOT_NOW.search(plain(speech, sentence)))


def _ends_course(said: str) -> bool:
    return bool(_COURSE_END.search(said)) and not _UNDER_WAY.search(said)


def speaks_of_a_stop(said: Sequence[Token]) -> bool:
    words = joined(said)
    return bool(STOP.search(words) or _NOT_TO_TAKE.search(words))


def _with_marks(speech: Speech, span: Span) -> str:
    """The words as `plain` gives them, each after a blank, and a comma where a mark stands."""
    return "".join(
        f"{' ,' if speech.token(n).stop else ''} {speech.canon(n)}"
        for n in range(span.start, span.end)
    )


def _runs_on(speech: Speech, span: Span, stop: re.Match[str]) -> bool:
    """No mark between a stop in the words of `span` and the name that follows `span`."""
    first = span.start + len(plain(speech, span)[: stop.end()].split())
    return not any(speech.token(n).stop for n in range(first, span.end + 1))


def _is_of_how(stop: re.Match[str], after: str) -> bool:
    """Whether "do not take" is of how, with nothing else after it: "them on an empty stomach"."""
    return bool(stop[0].endswith(" take") and _NOT_THIS_WAY.match(after))


def _words_of(speech: Speech, names: Collection[Span]) -> set[str]:
    return {speech.canon(n) for hit in names for n in range(hit.start, hit.end)}


def _of_something_else(
    speech: Speech, span: Span, stop: re.Match[str], named: bool, medicines: Collection[Span]
) -> bool:
    """Whether a stop in the words of `span` is of food, a habit or a complaint, with nothing
    unknown after it there, or of another medicine: `named` when the name of one follows with no
    mark before it. A word of one of the `medicines` is never harmless: the oil of "Fish Oil"."""
    said = plain(speech, span)
    end = span.start + len(said[: stop.end()].split())
    before, after = (
        _with_marks(speech, part) for part in (Span(span.start, end), Span(end, span.end))
    )
    names = _words_of(speech, medicines)
    return bool(
        (stop[0] == "hold" and (_WAIT.match(after) or _HOLD_STILL.match(after)))
        or _is_of_how(stop, after)
        or (
            stop[0] == "not need"
            and _NO_NEED_OF_IT.match(after)
            and names.isdisjoint(after.split())
        )
        or (_SOMETHING_ELSE.match(after) and names.isdisjoint(after.split()))
        or (named and _UP_TO_A_NAME.match(said, stop.end()) and _runs_on(speech, span, stop))
        or _COMPLAINT_STOPPED.fullmatch(before)
    )


def _may_stop(speech: Speech, span: Span, named: bool, medicines: Collection[Span]) -> bool:
    """Whether the words of `span` hold a stop that is not known to be of something else."""
    said = plain(speech, span)
    return not all(
        _of_something_else(speech, span, m, named, medicines)
        for m in (*STOP.finditer(said), *_NOT_TO_TAKE.finditer(said))
    )


def _covers(longer: Span, shorter: Span) -> bool:
    return longer.start <= shorter.start and shorter.end <= longer.end


def _in_one_breath(speech: Speech, first: Span, second: Span) -> bool:
    """Two names with "and" or "or" between them, and else only a strength or a plain word."""
    between = range(first.end, second.start)
    words = {speech.canon(n) for n in between if not speech.token(n).number}
    known = _GENERIC | set(UNIT.values()) | _BREATH
    return bool(words & {"and", "or", "with"}) and words <= known


def _may_stop_before(speech: Speech, hit: Span, others: list[Span]) -> bool:
    """The same for what stands before a name: in its sentence, and after any other name. The
    stop before the first of several in one breath is for each: "stop Losar fifty and Telma",
    "no more Losar and Telma"."""
    start, first = sentence_of(speech, hit.start).start, hit
    while before := [o for o in others if start <= o.start and o.end <= first.start]:
        last = max(before, key=lambda o: (o.end, -o.start))
        if not _in_one_breath(speech, last, first):
            start = last.end
            break
        first = last
    span = Span(start, first.start)
    said = plain(speech, span)
    if _REPLACED_NAME.search(said) or (first != hit and _PUT_ASIDE.search(said)):
        return True
    return _may_stop(speech, span, False, [hit, *others])


def _may_stop_after(speech: Speech, hit: Span, others: list[Span]) -> bool:
    """The same for what stands after the last of several names in one breath: "Losar fifty and
    Telma forty stop"."""
    end, last, named = sentence_of(speech, hit.start).end, hit, False
    while after := [o for o in others if last.end <= o.start < end]:
        first = min(after, key=lambda o: (o.start, -o.end))
        if not _in_one_breath(speech, last, first):
            end, named = first.start, True
            break
        last = first
    return last != hit and _may_stop(speech, Span(last.end, end), named, [hit, *others])


def _speaks_of_the_old_one(said: str) -> bool:
    """Whether "the old one" is said of something that does not just go on."""
    return bool(_OLD_ONE.search(_STAYS.sub("", _GOES_ON.sub("", said))))


def _means(
    speech: Speech, span: Span, named: bool, medicines: Collection[Span]
) -> Literal["each", "one", "last", "old", "that", "goes?", ""]:
    """Which of the medicines named before them the words of `span` can stop: each, one of them
    and not said which, the last one, or the one before a new one ("Telma instead", "Telma, and
    stop that one"). "goes?" is said of the old one with no word of stopping: "the old one is
    over". `named` when a name follows `span`; it starts with a name or with its sentence."""
    said = _with_marks(speech, span)
    stops = _may_stop(speech, span, named, medicines) or any(
        not _of_something_else(speech, span, m, False, medicines)
        for m in _NOT_ANY_MORE.finditer(plain(speech, span))
    )
    beside = any(hit.start == span.start for hit in medicines)
    # beside a name "the old one" and "the first" are of the others
    one = _ONE_OF_THEM.search(said)
    each = _EACH.search(said) or (one and (named or beside or _TWO_OF_THEM.search(said)))
    of_them: Literal["each", "one", ""] = "each" if each else "one" if one else ""
    if stops and of_them:
        return of_them
    # "the old one, continue Telma": there it is Telma that goes on
    old = _GOES_ON.sub("", said.removesuffix(" continue") if named else said)
    if (named or beside) and _OLD_ONE.search(old):
        return "each"
    if named and not speech.token(span.end).stop and _INSTEAD_OF_A_NAME.search(said):
        return ""
    if each and _changes_them_all(speech, span, medicines):
        return "each"
    food = not named and not beside and _FOOD_INSTEAD.search(said)
    if food and _words_of(speech, medicines).isdisjoint(said.split()):
        return ""
    if _REPLACED.search(said) or (
        named and any(_UP_TO_ANOTHER.match(said, m.end()) for m in _CHANGED_TO.finditer(said))
    ):
        return of_them or "last"
    # "not that" says something of a medicine only beside a name
    closed = speech.token(span.end).stop if named else beside
    if _IN_ITS_PLACE.search(f"{said} ," if closed else said):
        return of_them or ("last" if named else "old")  # "in place of both"
    if stops and _THAT_ONE.search(said):
        return "that"
    if not _speaks_of_the_old_one(said):
        return ""
    # "these old ones": one name cannot answer, but "how are all your current medicines?" ends none
    return "each" if _EACH.search(said) and _OLD_ONES_END.search(said) else "goes?"


def _is_harmless(
    speech: Speech, sentence: Span, place: Span, until: int, word: re.Match[str], names: set[str]
) -> bool:
    """Whether a word of the net, at `place` in `sentence`, cannot be about a medicine. The next
    such word stands at `until`; `names` are the words of the medicines' names."""
    after = _with_marks(speech, Span(place.end, sentence.end))
    # with the mark right before the word: "if you don't, reduce it" denies nothing
    before = _with_marks(speech, Span(sentence.start, place.start + 1)).rpartition(" ")[0]
    own = _JOINED.sub("", _with_marks(speech, Span(place.end, until)))
    than = word[0] in ("higher", "lower") and after.startswith(" than")
    # "do not stop it" is none, "you haven't stopped it?" can be one
    denied = word.re is _ENDS and _DENIED.search(before)
    if before.endswith(" no") and _OF_IT.match(after):
        denied = None
    return bool(
        (denied and not is_question(speech, sentence))
        or (word[0] in ("drop", "cut") and _A_NOUN.search(before))
        or _OTHER_USES.match(f"{word[0]}{after}")
        or _A_COUNT.match(word.string)
        or (_OF_A_THING.match(own) and names.isdisjoint(own.split()))
        or _OF_A_COMPLAINT.search(before)
        or (_AMOUNT.match(word[0]) and _OF_A_READING.search(before))
        or (than and not _THAN.search(word.string))
    )


def _places_of(
    speech: Speech, span: Span, *words: re.Pattern[str]
) -> list[tuple[Span, int, re.Match[str]]]:
    """Where such words stand in `span`, each with the start of the next one, or the end."""
    said = plain(speech, span)
    found: list[tuple[Span, re.Match[str]]] = []
    for some in words:
        for word in some.finditer(said):
            start = span.start + len(said[: word.start()].split())
            found.append((Span(start, start + len(word[0].split())), word))
    return [
        (place, min((x.start for x, _ in found if x.start >= place.end), default=span.end), word)
        for place, word in found
    ]


def _changes_them_all(speech: Speech, span: Span, medicines: Collection[Span]) -> bool:
    """Whether the words of `span` can change every medicine named so far: "reduce both"."""
    if not _ALL_OF_THEM.search(_with_marks(speech, span)):
        return False
    names = _words_of(speech, medicines)
    for place, until, word in _places_of(speech, span, _ENDS):
        before = _with_marks(speech, Span(span.start, place.start))
        after = _with_marks(speech, Span(place.end, span.end))
        if not (
            _CHANGING.match(word[0]) is None
            or _NOTHING.search(before)
            or (_OF_ANOTHER_THING.match(after) and not _OF_A_MEDICINE.match(after))
            or _is_harmless(speech, span, place, until, word, names)
        ):
            return True
    return False


def _may_end(speech: Speech, sentence: Span, medicines: Collection[Span]) -> bool:
    """Whether a sentence can end, change or replace a medicine, by the broad words of the net."""
    marked = _with_marks(speech, sentence)
    if _speaks_of_the_old_one(marked):
        return True
    names = _words_of(speech, medicines)
    food = _FOOD_INSTEAD.search(marked) and names.isdisjoint(marked.split())
    return not all(
        (food and word[0].startswith(("instead", "replac")))
        or _of_something_else(speech, sentence, word, False, medicines)
        or _is_harmless(speech, sentence, place, until, word, names)
        for place, until, word in _places_of(
            speech, sentence, STOP, _NOT_TO_TAKE, _ENDS, _NO_MORE_OF_IT
        )
    )


def lines_that_may_end(speech: Speech, names: Collection[str]) -> set[int]:
    """The lines with such a sentence. `names` are those of the visit's medicines: a word of one
    is never harmless, the oil of "Fish Oil"."""
    medicines = [hit for name in names for hit in speech.find(name)]
    out: set[int] = set()
    at = 0
    while at < len(speech.stream):
        sentence = sentence_of(speech, at)
        if _may_end(speech, sentence, medicines):
            out.add(speech.token(at).idx)
        at = sentence.end
    return out


# The words by which a line can be about a medicine without its name, for the last question of a
# visit. A word missing here is a stop that nobody sees, one too many is a line more to look at.
# "one" is none before a time, a number or a spoon ("one month", "one twenty"), nor in "1-0-1".
# "also", "too" and "all" are none: alone they are mostly said of something else ("not at all").
_BEFORE_NO_TIME = r"(?![ -](day|week|month|year|hour|minute|time)s?\b)"
_ONE_OR_1 = (
    rf"(one|(?<!\d[-./])1(?![-./,]?\d)){_BEFORE_NO_TIME}"
    r"(?![ -](ten|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|point"
    r"|tablet|capsule|spoon|puff|drop)\b)"
)
_MORE_THAN_ONE = (
    r"(both|them|these|those|others?|each|everything|the (whole )?lot"
    rf"|the (two|2){_BEFORE_NO_TIME})"
)
_POINTS = re.compile(
    rf"\b(it|its|(this|that|the \w+) one|{_ONE_OR_1}|{_MORE_THAN_ONE}|(?!1\b){_A_MEDICINE}"
    r"|courses?|dosage|strengths?|combination)\b",
    re.IGNORECASE,
)
_POINTS_AT_MORE = re.compile(rf"\b({_MORE_THAN_ONE}|all|also|too)\b", re.IGNORECASE)


def points_at_a_medicine(sentence: Sentence) -> bool:
    """Whether a line can be about a medicine that it does not name."""
    return bool(_POINTS.search(sentence.text))


def may_be_of_several(sentence: Sentence) -> bool:
    """Whether it can be about more than one, so that one question about it is not enough: "the
    sugar tablet also we stop", or two sentences in one line."""
    speech = Speech([sentence])
    return bool(_POINTS_AT_MORE.search(sentence.text)) or (
        len(speech.stream) > 0 and sentence_of(speech, 0).end < len(speech.stream)
    )


def says_replaced(speech: Speech) -> bool:
    """Whether one medicine takes the place of another in these words, neither being named."""
    said = f"{_with_marks(speech, Span(0, len(speech.stream)))} ,"
    return any(words.search(said) for words in (_IN_ITS_PLACE, _REPLACED, _CHANGED_TO, _OLD_ONE))


def _named_before(
    lines: dict[int, set[str]], line: int, new: set[str], each: bool, far: bool
) -> set[str]:
    """The names of the last of `lines` that has another than a `new` one, two lines back at most
    unless `far`. With `each` also those before it, of two medicines at least, and on while the
    names are no more than two lines apart."""
    out: set[str] = set()
    reach = 0 if far else line - 2
    for at in sorted(lines, reverse=True):
        if (at < reach and len(out) != 1) or (out and not each):
            break
        out |= lines[at] if each else lines[at] - new
        reach = at - 2 if each else reach
    return out


def _of_an_earlier_one(
    speech: Speech, names: list[tuple[Span, str]]
) -> tuple[dict[str, set[int]], set[int]]:
    """For each medicine the lines that can stop it although another is named between: "stop both",
    "instead of that take Telma". And where the sentences start that can stop one of several and do
    not say which: "stop the old one". They are asked about once, and on no medicine's row."""
    hits = [hit for hit, _ in names]
    open_: set[int] = set()
    lines: dict[int, set[str]] = {}  # the names of each line before the sentence
    out: dict[str, set[int]] = {}
    end = 0
    while end < len(speech.stream):
        sentence = sentence_of(speech, end)
        end, begin = sentence.end, sentence.start
        line = speech.token(begin).idx
        within = [n for n in names if begin <= n[0].start < end]
        # the "Telma" of "Telma AM": the old one, when Telma AM is the new one
        inner = [n for n in within if any(n[0] != o and _covers(o, n[0]) for o in hits)]
        own = [n for n in within if n not in inner]
        if _BARE_NO_NEED.search(plain(speech, sentence)):
            for key in lines.get(line) or lines.get(line - 1, set()):
                out.setdefault(key, set()).add(line)
        for cut in sorted({hit.start for hit, _ in within if hit.start > begin} | {end}):
            span, begin = Span(begin, cut), cut
            means = _means(speech, span, cut < end, hits)
            if not means:
                continue
            if means in ("one", "goes?"):
                several = len(_named_before(lines, line, set(), each=True, far=False)) > 1
                # the old one gets a line however far back its medicine was named: a new name in
                # the same line asks on a row of its own, and that says nothing of the old one
                if several or (lines and means == "goes?"):
                    open_.add(sentence.start)
                if several or means == "goes?":
                    continue
                means = "each"  # there is one medicine so far
            until = span.start if means in ("old", "that") else span.start + 1
            meant = {key for hit, key in own if hit.start < until}
            new = {key for _, key in own}
            if means == "that":  # only beside a name, and then not the one named beside it
                new |= lines.get(line, set())
                if not new:
                    continue
            # "Telma will replace it" is of an earlier one, "Losar we replace" of its own
            if means == "each" or not meant or (means == "last" and cut == end):
                meant |= _named_before(lines, line, new, means == "each", bool(within))
            for key in meant | {key for _, key in inner}:
                out.setdefault(key, set()).add(line)
        lines.setdefault(line, set()).update(key for _, key in within)
        if not lines[line]:
            del lines[line]
    return out, open_


def lines_of_one_of_several(speech: Speech, names: Collection[str]) -> set[int]:
    """The lines with a sentence that can stop one of the medicines before it and does not say
    which."""
    places = [(hit, name) for name in names for hit in speech.find(name)]
    return {speech.token(at).idx for at in _of_an_earlier_one(speech, places)[1]}


def _stops_near(
    speech: Speech, own: list[Span], others: list[Span], open_: Collection[int]
) -> tuple[set[int], set[int]]:
    """The sentences that stop a medicine after naming it, and those that may. The first kind
    says "stop it" and the like, for now, and leaves no choice between several medicines of the
    line before. Every other stop is of the second kind, unless it is of something else: a word
    this code does not know is a question, not silence. Not here are the sentences that start at
    one of `open_`, which are of one of several."""
    out: set[int] = set()
    unsure: set[int] = set()
    for hit in own:
        line = speech.token(hit.start).idx
        together = [o for o in others if speech.token(o.start).idx == line]
        near = sorted(_near(speech, [hit], others))
        for at in near:
            sentence = sentence_of(speech, at)
            if sentence.start in open_:
                continue
            if _BARE_NO_NEED.search(plain(speech, sentence)):
                asked = sentence.start and sentence_of(speech, sentence.start - 1)
                if not (asked and _GOING_ON.search(plain(speech, asked))):
                    continue  # only of a medicine in the line before: `_of_an_earlier_one`
            here = [n for n in near if sentence.start <= n < sentence.end]
            span = Span(here[0], here[-1] + 1)
            said = plain(speech, span)
            since = plain(speech, Span(hit.start, here[-1] + 1))
            # "stop Ecosprin": a stop word with another name next in its sentence is that one's
            cut_at_name = any(o.start == here[-1] + 1 < sentence.end for o in others)
            its = any(
                _ITS_OBJECT.match(said, m.end())
                and not (cut_at_name and m.end() == len(said))
                and not (
                    cut_at_name
                    and _TAKING_A_NAME.match(said, m.end())
                    and _runs_on(speech, span, m)
                )
                and not _of_something_else(speech, span, m, False, ())
                for m in STOP.finditer(said)
            )
            # "stop that one and keep the Ecosprin" may mean the other
            either = speech.token(at).idx != line and together
            sure = not either or _EVERY_ONE.search(plain(speech, sentence))
            hangs = _HANGS.search(plain(speech, sentence))
            if its and sure and not hangs and _for_now(speech, at) and not _ends_course(since):
                out.add(speech.token(at).idx)
            elif _may_stop(speech, span, cut_at_name, [*own, *others]):
                unsure.add(speech.token(at).idx)
    return out, unsure


def _numbers(given: list[str]) -> list[tuple[str, str]]:
    """The strengths in what the model gave: each number, with its unit or "". Numbers of days,
    and "one tablet", are how long and how often."""
    out: dict[tuple[str, str], None] = {}
    for words in given:
        speech = Speech([Sentence(0, 0, 0, words, True)])
        for at in range(len(speech.stream)):
            if _strength(speech, at) is None:
                continue
            unit = speech.canon(at + 1)
            out[speech.canon(at), unit if unit in UNIT.values() else ""] = None
    return list(out)


def _unit_of(speech: Speech, span: Span) -> str:
    return next(
        (w for n in range(span.start, span.end) if (w := speech.canon(n)) in UNIT.values()), ""
    )


def _each_dose_once(speech: Speech, spans: list[tuple[Span, bool]]) -> tuple[Dose, ...]:
    """In the order first said. The same number said again is the same dose, kept where it is
    not doubted and in its fullest words, unless it is said with another unit."""
    kept: list[tuple[Span, bool]] = []
    for span, doubt in sorted(spans, key=lambda s: (s[0].start, s[0].end)):
        for at, (other, doubted) in enumerate(kept):
            units = {_unit_of(speech, span), _unit_of(speech, other)} - {""}
            if speech.canon(span.start) == speech.canon(other.start) and len(units) < 2:
                better = (not doubt, span.end - span.start)
                if better > (not doubted, other.end - other.start):
                    kept[at] = (span, doubt)
                break
        else:
            kept.append((span, doubt))
    return tuple(
        Dose(speech.copy(span), speech.token(span.start).idx, doubt) for span, doubt in kept
    )


def _owned(speech: Speech, span: Span, own: list[Span], others: list[Span]) -> bool:
    """Whether a timing belongs to the medicine at `own`: the last medicine named before it,
    or, when none was, the first named after."""
    names = [(hit, "own") for hit in own] + [(hit, "other") for hit in others]
    return _goes_to(speech, span, names) == "own"


def _clause(speech: Speech, at: int) -> Span:
    return piece(speech, at, lambda n: speech.token(n).stop or speech.canon(n) in _CLAUSE_WORDS)


def _borne_out(speech: Speech, claimed: Change, own: list[Span], stopped: bool) -> Change:
    """What the words say beside what the model claims. A claimed stop stays: a person is asked
    about every stop. "New" or "continued" becomes "stopped" where the medicine's own clause or
    the words near it say so, and "mentioned" only where no place that names it is about this
    patient now."""
    if claimed in ("stopped", "mentioned"):
        return claimed
    now = False
    for hit in own:
        if not _for_now(speech, hit.start):
            continue
        now = True
        stopped = stopped or _put_aside(speech, hit, own)
        clause = plain(speech, _clause(speech, hit.start))
        if any(not _is_of_how(m, clause[m.end() :]) for m in STOP.finditer(clause)):
            said = plain(speech, sentence_of(speech, hit.start))
            stopped = stopped or not _ends_course(said)
    if stopped:
        return "stopped"
    return claimed if now else "mentioned"


def _name(words: str) -> tuple[str, list[str]]:
    """The model's name without the words around it, and a strength it wrote into the name."""
    parts = tokens(words)
    end = len(parts)
    start = 0
    while end > start:
        last = parts[end - 1]
        glued = "/" not in last.canon and words[: last.start][-1:].isalpha()
        if not (
            last.canon in _GENERIC
            or UNIT.get(last.canon)
            or (last.number and not glued and end - 1 > start)
        ):
            break
        end -= 1
    while start < end and parts[start].canon in _GENERIC:
        start += 1
    if start == end:
        return "", []
    name = words[parts[start].start : parts[end - 1].end]
    rest = words[parts[end - 1].end :].strip()
    return name, [rest] if any(t.number for t in parts[end:]) else []


_MOST_LINES = 3  # listed for one name
_PRECEDENCE: tuple[Change, ...] = ("stopped", "new", "continued", "mentioned")


@dataclass
class _Found:
    """One medicine, gathered from every entry the model gave for its name."""

    own: list[Span]
    within: set[int]
    given: list[str]  # the strengths, as the model wrote them
    claimed: set[Change]
    timing: list[str]
    duration: list[str]


def _strengths(
    speech: Speech, key: str, one: _Found, names: list[tuple[Span, str]], given_to: set[str]
) -> tuple[list[tuple[Span, bool]], list[Span], set[int], set[int] | None]:
    """A medicine's strengths, each with its doubt; every place one of them was said; the
    sentences to list because a strength the model gave is said for no medicine or another; and,
    when one could not be kept, the sentences that say it (None when all were). `given_to` holds
    the numbers the model gave to other medicines."""
    out: list[tuple[Span, bool]] = []
    places: list[Span] = []
    listed: set[int] = set()
    dropped: set[int] | None = None
    named_at = {i for hit in one.own for i in speech.ids(hit)}
    everywhere = [s for at in range(len(speech.stream)) if (s := _strength(speech, at))]
    for number, unit in _numbers(one.given):
        same = [s for s in everywhere if speech.canon(s.start) == number]
        hits = [s for s in same if not unit or _unit_of(speech, s) in ("", unit)]
        mine = [s for s in hits if _goes_to(speech, s, names) == key]
        in_named = [s for s in mine if speech.token(s.start).idx in one.within]
        out += [(s, False) for s in in_named] or [(s, True) for s in mine]
        places += mine
        if not mine:
            dropped = (dropped or set()) | {
                t.idx
                for at, t in enumerate(speech.stream)
                if speech.canon(at) == number and t.idx in named_at | one.within
            }
            listed |= {speech.token(s.start).idx for s in same}
            unsaid = all(speech.canon(at) != number for at in range(len(speech.stream)))
            if unsaid or (same and not hits):  # made up, or said with another unit
                listed |= named_at
    held = {speech.canon(s.start) for s, _ in out}
    for span in _said_after(speech, one.own, [hit for hit, other in names if other != key]):
        number = speech.canon(span.start)
        if _goes_to(speech, span, names) == key and (number in held or number not in given_to):
            out.append((span, True))
            places.append(span)
    for at, (span, doubt) in enumerate(out):
        number = speech.canon(span.start)
        said = [s.start for s in places if speech.canon(s.start) == number]
        for_now = any(_for_now(speech, start) for start in said)
        out[at] = (span, doubt or not for_now or any(_is_rate(speech, start) for start in said))
    return out, places, listed, dropped


# a "timing" or "duration" made of these alone says neither when, how often nor how long
_NO_TIME_WORDS = (
    "stay stays stop stopped stopping continue continued continues continuing avoid same keep "
    "kept on going ongoing carry it that this them the as to is not specified none unchanged"
)
_NO_TIME = set(_NO_TIME_WORDS.split())


def _beside(
    speech: Speech,
    wanted: list[str],
    within: set[int],
    strengths: set[str],
    own: list[Span],
    others: list[Span],
) -> str | None:
    """The model's timing or duration where it was said for this medicine. It never holds a
    strength: a number with a unit, or one that is some medicine's dose."""
    for words in wanted:
        for span in speech.find(words, within):
            parts = range(span.start, span.end)
            said = {speech.canon(n) for n in parts}
            numbers = {speech.canon(n) for n in parts if _strength(speech, n)}
            if said <= _NO_TIME:
                continue
            if said & set(UNIT.values()) or numbers & strengths:
                continue
            if _owned(speech, span, own, others):
                return speech.copy(span)
    return None


def _own_places(
    speech: Speech, hits: list[Span], key: str, named: set[int], names: list[tuple[Span, str]]
) -> list[Span]:
    """Where a name stands by itself: with both listed, the "Pan" of "Pan D" is Pan-D's. All
    places stay when none of the sentences the model named has another one."""
    longer = [name for name, other in names if other != key]
    own = [h for h in hits if not any(n.start <= h.start and h.end <= n.end for n in longer)]
    return own if any(speech.ids(hit) & named for hit in own) else hits


def medicines_from(
    speech: Speech, entries: list[Medicine]
) -> tuple[list[SpokenMedicine], list[Pick]]:
    read = []
    for entry in entries:
        name, extra = _name(entry.name)
        if name:  # a word for any medicine is not one
            key = " ".join(t.canon for t in tokens(name))
            read.append((entry, key, name, entry.doses + extra, speech.find(name)))
    places_of = [(hit, key) for _, key, _, _, hits in read for hit in hits]
    read = [
        (entry, key, name, given, _own_places(speech, hits, key, set(entry.sentences), places_of))
        for entry, key, name, given, hits in read
    ]
    names = [(hit, key) for _, key, _, _, hits in read for hit in hits]
    found: dict[str, _Found] = {}
    refused: set[int] = set()
    for entry, key, name, given, hits in read:
        named = set(entry.sentences)
        if not hits:  # a name nobody said, as the model spells it: where it says it heard it
            refused |= set(sorted(named & speech.text.keys())[:_MOST_LINES])
            continue
        if not (named <= speech.text.keys() and speech.find(name, named)):
            numbers = {number for number, _ in _numbers(given)}
            refused |= {t.idx for t in speech.stream if t.idx in named and t.canon in numbers}
            refused |= {i for hit in hits for i in speech.ids(hit)}
            continue
        one = found.setdefault(key, _Found(hits, set(), [], set(), [], []))
        one.within |= named
        one.given += given
        one.claimed.add(entry.change)
        one.timing += [entry.timing] if entry.timing else []
        one.duration += [entry.duration] if entry.duration else []

    used: set[int] = set()  # positions of the numbers a medicine holds
    spans: dict[str, list[tuple[Span, bool]]] = {}
    unkept: dict[str, set[int] | None] = {}
    for key, one in found.items():
        given_to = {
            number
            for other, its in found.items()
            if other != key
            for number, _ in _numbers(its.given)
        }
        spans[key], places, listed, unkept[key] = _strengths(speech, key, one, names, given_to)
        used |= {at for span in places for at in range(span.start, span.end)}
        refused |= listed
    strengths = {speech.canon(span.start) for some in spans.values() for span, _ in some}
    strengths |= {number for one in found.values() for number, _ in _numbers(one.given)}
    earlier, open_ = _of_an_earlier_one(speech, places_of)
    out: list[tuple[int, SpokenMedicine]] = []
    attributed: set[int] = set()  # numbers no medicine holds that stand near one
    for key, one in found.items():
        within = one.within | {speech.token(span.start).idx for span, _ in spans[key]}
        others = [hit for hit, other in names if other != key]
        claimed = next(c for c in _PRECEDENCE if c in one.claimed)
        first = min((h for h in one.own if speech.ids(h) & within), key=lambda h: h.start)
        # only a place of its own makes a medicine stopped, but for doubt the "Telma" of "Telma AM"
        # counts too: after both, "stop the old one" is said of Telma
        every = [hit for hit, other in places_of if other == key]
        beside = [hit for hit, other in places_of if other != key]
        # doubt goes onto the medicine, and the lines that raise it go with it
        near = _near(speech, every, beside) | _before_in_line(speech, every)
        loose = {at for at in near - used if is_loose(speech, at, strengths)}
        attributed |= {at for at in loose if speech.canon(at + 1) not in LOOSE_STRENGTH}
        stops, _ = _stops_near(speech, one.own, beside, open_)
        may_stop = set[int]().union(*_stops_near(speech, every, beside, open_)) - stops
        change = _borne_out(speech, claimed, one.own, bool(stops))
        if change in ("new", "continued"):  # the others are asked as they are
            may_stop |= {
                speech.token(hit.start).idx
                for hit in every
                if _may_stop_before(speech, hit, beside)
                or _put_aside(speech, hit, every)
                or _may_stop_after(speech, hit, beside)
                or _may_stop(speech, _clause(speech, hit.start), False, [hit, *beside])
            }
            may_stop |= earlier.get(key, set())
        elif change == "stopped":  # said again: the line goes with the stop, and asks nothing more
            stops |= earlier.get(key, set())
        doubted = bool(loose or may_stop) or unkept[key] is not None
        kept = [(span, doubt or doubted) for span, doubt in spans[key]]
        raised = {speech.token(at).idx for at in loose} | stops | may_stop
        raised |= unkept[key] or set()
        medicine = SpokenMedicine(
            speech.copy(first),
            _each_dose_once(speech, kept),
            _beside(speech, one.timing, within, strengths, one.own, others),
            _beside(speech, one.duration, within, strengths, one.own, others),
            change,
            claimed,
            tuple(sorted(within | raised)),
        )
        out.append((first.start, medicine))
    medicines = [m for _, m in sorted(out, key=lambda pair: pair[0])]
    # a strength that no medicine holds is not lost: one with a unit, or one that corrects
    for at, token in enumerate(speech.stream):
        if at in used | attributed or _strength(speech, at) is None:
            continue
        if _is_pressure(speech, at, strengths):
            continue
        before = " ".join(speech.canon(n) for n in range(at) if speech.token(n).idx == token.idx)
        if speech.canon(at + 1) in LOOSE_STRENGTH or CHANGED.search(before):
            refused.add(token.idx)
    return medicines, [Pick("medicines", (i,), speech.text[i]) for i in sorted(refused)]


def left_out(speech: Speech, names: list[str], medicines: list[SpokenMedicine]) -> set[int]:
    """The sentences that name a medicine the list does not have. Each place is judged by
    itself: "Telma" is listed where it stands in "Telma H", and nowhere else by that."""
    listed = [hit for m in medicines for hit in speech.find(m.name)]
    out: set[int] = set()
    for given in names:
        name, _ = _name(given)
        missing = {
            i
            for hit in (speech.find(name) if name else [])
            if not any(hit.overlaps(mine) for mine in listed)
            for i in speech.ids(hit)
        }
        out |= set(sorted(missing)[:_MOST_LINES])
    return out
