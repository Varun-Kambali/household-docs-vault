"""What became of each spoken medicine in a transcript, and which names a word list invented.

A name is compared without its dose, form or company. For a name that was not written exactly, the
closest stretch of the transcript is found and compared with every known name, as the app would:
it may only be matched when one known name is clearly the closest.
"""

import random
import re
from collections.abc import Iterable, Sequence
from difflib import SequenceMatcher
from pathlib import Path
from typing import Literal

Outcome = Literal["exact", "matchable", "unsure", "swapped", "lost"]

NEAR = 0.75  # how alike a stretch must be to a name to count as that name misheard
LEAD = 0.08  # how far the closest name must be ahead of the next one

_UNITS = (
    r"mg|mcg|mls?|gm|g|iu|percent|(micro|milli)?grams?|millilit\w+|units?"
    r"|by|per|weight|volume|and|of"
)
_FORMS = frozenset(
    [
        "tablet",
        "tablets",
        "tab",
        "capsule",
        "capsules",
        "cap",
        "syrup",
        "injection",
        "drops",
        "drop",
        "cream",
        "gel",
        "ointment",
        "suspension",
        "strip",
        "strips",
        "spray",
        "inhaler",
        "solution",
        "lotion",
        "powder",
        "sachet",
        "eye",
        "ear",
        "slash",
    ]
)
_NOT_NAMES = frozenset(
    [
        "antibiotic",
        "antibiotics",
        "antihistamine",
        "antihistamines",
        "antifungal",
        "antifungals",
        "steroid",
        "steroids",
        "statin",
        "statins",
        "alcohol",
        "painkiller",
        "painkillers",
        "medicine",
        "medicines",
        "medication",
        "medications",
        "antidepressant",
        "antidepressants",
        "antipsychotic",
        "antipsychotics",
        "benzodiazepines",
        "sulfonylureas",
        "ssri",
        "vitamins",
        "vitamin",
        "antacid",
        "antacids",
        "probiotic",
        "probiotics",
        "vaccine",
        "insulin",
    ]
)
# What the clips' labels call a drug and is not one: illnesses, advice, companies, kinds.
_NOT_MEDICINES = frozenset((Path(__file__).parent / "not_medicines.txt").read_text().splitlines())
# Medicines the labels misspell: without this, a model that spells them right is marked wrong.
_SPELLINGS = {
    "amlodopine": "amlodipine",
    "amlowas": "amlovas",
    "cetrizine": "cetirizine",
    "femotidine": "famotidine",
    "neurobion fort": "neurobion forte",
    "temisartan": "telmisartan",
}
_MISSPELT = re.compile(rf"\b({'|'.join(_SPELLINGS)})\b", re.IGNORECASE)
# Any of these in the words makes them a kind of medicine or a sentence, not a name.
_KINDS = re.compile(
    r"\b(drugs?|medicines?|prescriptions?|inhibitors?|agonists?|antagonists?|blockers?|agents?"
    r"|diuretics?|supplements?|therapy|diet|hours?|days?|daily|every|acids?|hormones?|class"
    r"|tablets? of|anti)\b"
)
_COMPANY = re.compile(r"\b(limited|ltd|pharma\w*|laborator\w+|industries|healthcare)\b")


def words(text: str) -> list[str]:
    text = re.sub(r"['\u2019]", "", text.lower())
    text = re.sub(r"(?<=\d)(?=[a-z])", " ", text)
    return re.sub(r"[^\w\s]|_", " ", text).split()


def correct_text(text: str) -> str:
    """The text with the labels' misspelt medicines spelled right."""
    return _MISSPELT.sub(lambda m: _SPELLINGS[m.group().lower()], text)


def base_name(spoken: str) -> str:
    """The name alone, or "" when the words are a dose, a company or a kind of medicine."""
    if _COMPANY.search(spoken.lower()):
        return ""
    keep = [
        w
        for w in words(correct_text(spoken))
        if not w[0].isdigit() and w not in _FORMS and not re.fullmatch(_UNITS, w)
    ]
    name = " ".join(keep)
    if (
        name in _NOT_NAMES
        or name in _NOT_MEDICINES
        or len(name) < 3
        or len(keep) > 3
        or _KINDS.search(name)
    ):
        return ""
    return name


def _alike(a: str, b: str) -> float:
    return SequenceMatcher(None, a, b, autojunk=False).ratio()


def _joined(name: str) -> str:
    return "".join(words(name))


def _stretches(heard: Sequence[str], longest: int) -> Iterable[str]:
    for size in range(1, longest + 1):
        for i in range(len(heard) - size + 1):
            yield "".join(heard[i : i + size])


def _written(name: str, heard: Sequence[str]) -> bool:
    return f" {' '.join(words(name))} " in f" {' '.join(heard)} "


def spoken_names(labels: Iterable[str], text: str) -> list[str]:
    """The medicines among a clip's labels, each once. A name is kept only if the clip's own text
    holds it as it stands: "T-98 Paediatric Drops" without its number is no longer what was said."""
    said = words(correct_text(text))
    names = dict.fromkeys(n for n in map(base_name, labels) if n)
    return [n for n in names if _written(n, said)]


def judge(name: str, transcript: str, known: Sequence[str]) -> Outcome:
    heard = words(transcript)
    if _written(name, heard):
        return "exact"
    target = _joined(name)
    longest = len(words(name)) + 2
    best = max(_stretches(heard, longest), key=lambda s: _alike(target, s), default="")
    others = {_joined(k): k for k in known if _joined(k) != target}
    score = _alike(target, best)
    if best == target:
        return "matchable"
    if score < NEAR:
        return "lost"
    if best in others:
        return "swapped"
    rival = max((_alike(o, best) for o in others), default=0.0)
    if rival >= score + LEAD:
        return "swapped"
    return "matchable" if score >= rival + LEAD else "unsure"


def invented(truth: str, transcript: str, given: Sequence[str]) -> list[str]:
    """Names on the list that the transcript has and nobody said."""
    said, heard = words(truth), words(transcript)
    names = dict.fromkeys(" ".join(words(g)) for g in given)
    return [n for n in names if _written(n, heard) and not _written(n, said)]


def short_list(
    right: Sequence[str], known: Sequence[str], *, size: int, seed: str, with_right: bool = True
) -> list[str]:
    """`size` names: the right ones (or none of them) and fillers, the same for the same seed."""
    wanted = {_joined(r) for r in right}
    mine = [k for k in known if _joined(k) in wanted] if with_right else []
    fillers = [k for k in known if _joined(k) not in wanted]
    rng = random.Random(seed)
    out = mine + rng.sample(fillers, max(0, min(size - len(mine), len(fillers))))
    rng.shuffle(out)
    return out
