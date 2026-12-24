"""The draft's tests without a model: the sentences and the answers are written here."""

from household_vault.visits.draft import draft
from household_vault.visits.hear import Sentence


def said(*texts: str, unsure: tuple[int, ...] = ()) -> list[Sentence]:
    return [Sentence(n, n, n + 1, text, n not in unsure) for n, text in enumerate(texts, start=1)]


def medicine(name, *sentences, doses=(), timing=None, duration=None, change="new"):
    return {
        "name": name,
        "doses": list(doses),
        "timing": timing,
        "duration": duration,
        "change": change,
        "sentences": list(sentences),
    }


def pick(words, *sentences):
    return {"words": words, "sentences": list(sentences)}


class Model:
    """Answers each field's question with what it was given, whatever the sentences are."""

    def __init__(self, **answers):
        self.answers = answers
        self.asked: list[tuple[str, str, str]] = []  # field, system, user

    def __call__(self, system, user, schema):
        field = schema["title"]
        self.asked.append((field, system, user))
        given = self.answers.get(field, [])
        return {"found": given(user) if callable(given) else given}


def one(sentences, *medicines):
    return draft(sentences, Model(medicines=list(medicines)))


def doses(medicine_):
    return tuple(d.words for d in medicine_.doses)


def names(result):
    return [(m.name, doses(m), m.change) for m in result.medicines]
