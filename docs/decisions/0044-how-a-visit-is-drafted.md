# 0044. A small model points at sentences and code copies the words
Date: 2026-12-24 · Status: accepted

## Context
What was heard of a visit ([ADR 0043](0043-what-was-heard-of-a-visit.md)) is a few hundred lines of talk. A checkup note needs a reason, findings, medicines, tests and a next visit out of it. The model that can run beside everything else on this Mac has four billion parameters. It gets things wrong, and a wrong dose that reads well is the worst thing this app could write.

## Decision
- **One question per field**, eight in all, over the numbered sentences. A small model asked for the whole note at once mixes the fields, and one unreadable answer would lose all of them. Each answer is checked and retried on its own, and a field that still does not fit is left empty and named in the draft as failed.
- **The model points, code copies.** An answer is sentence numbers and words. It is kept only when the words are in the sentences it names, compared without case or punctuation, with a number said and a number written counted as the same. What is stored is cut out of the sentence, never out of the model's answer.
- **Code refuses:** a sentence number that does not exist or was never shown; words that are not there; a dose that was not said, or that stands after another medicine's name; a number of days offered as a dose; "stopped" with nobody saying stop; "new" or "continued" about something asked, taken in the past, to avoid, someone else's or only possible later (it becomes "mentioned"); a next visit that is only the time of a test; a line of talk offered as a name.
- **Code adds, never invents:** a second dose said for a medicine ("forty", "make it eighty") and a strength beside its name that the model missed. Both doses are kept, in order, for a person to settle.
- **What is refused about a medicine is listed**, in the sentences' own words, as heard and not placed. So is a sentence with a strength that no listed medicine holds.
- **A date is worked out only when the words give one.** "After two weeks" does; "next month" and "two or three weeks" do not.
- **What was said is data.** It goes between marks the model is told to treat as speech. No trace, prompt recording or log holds a sentence.
- **Long visits are read in parts** of 12,000 characters that overlap, because Ollama drops the front of a prompt that is too long without saying so. Every list and string in the answer's schema has an end: without one the model copied the visit into one answer until it was cut off.
- **A job of its own** in the worker's queue. While Ollama is off or slow the visit stays `drafting` and is tried again; a card upload goes first. A visit that was removed, or is to be heard again, is not given the old draft.

## What it cannot do
- It cannot tell that the listener misheard a word. A medicine heard as another word is kept as that word, or refused. Only the prescription or a person settles a medicine, whatever the draft says.
- It does not know who is speaking. "Mentioned", "new" and "continued" rest on the model and on a short list of words, and both miss cases.
- A medicine the model leaves out, said without a strength, appears nowhere in the draft. The sentences are still there to read.
- A strength of a medicine the model did not list can be offered for the medicine named before it.
- A brand name and its generic name are two medicines to it.
- The free text (reason and findings) is the weakest part: it can be thin, long or off the point.

## Measured
I drafted the five made-up visits on the Mac, once from the text they were written from and once from the listener's own text, with two models. I wrote those visits and then fixed rules after reading earlier results on them, so these numbers are not held out: they say what the code does on sound it was shaped on, and nothing about a real visit. There are 22 medicines, 8 tests and 4 next visits with a date; each is counted twice, once per text.

| | `qwen3:4b` | `qwen3-vl:4b` |
|---|---|---|
| Medicines with the right dose and change, of 44 | 38 | 35 |
| Medicines kept with a wrong change | 4 | 5 |
| Wrong doses kept | 0 | 0 |
| Wrong dates kept | 0 | 0 |
| Tests found, of 16 | 10 | 8 |
| Next visit dated, of 8 | 5 | 5 |
| Seconds for a draft | 68 to 245, mean 113 | 35 to 111, mean 67 |

I use `qwen3:4b`: it found more and was wrong less often, and the app already has it for search. The difference is small on so few visits, and it is the slower of the two.

## Alternatives considered
- **One call for the whole note.** Faster, and one bad answer loses everything.
- **Let the model write the note.** It reads better, and nothing in it could be traced to a sentence.
- **A medicine list to correct spellings.** It would turn a mishearing into a real, wrong medicine.

## Consequences
- A draft took between one and four minutes here, and holds the queue meanwhile.
- Every line of the draft carries its sentence numbers, so the check screen can play the sound behind it.
- The draft is stored as JSON with a version, so that older drafts stay readable when the screen changes.
