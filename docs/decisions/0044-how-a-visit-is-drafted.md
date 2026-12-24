# 0044. A small model points at sentences and code copies the words
Date: 2026-12-24 · Status: accepted

## Context
What was heard of a visit ([ADR 0043](0043-what-was-heard-of-a-visit.md)) is a few hundred lines of talk. A checkup note needs a reason, findings, medicines, tests and a next visit out of it. The model that can run beside everything else on this Mac has four billion parameters. It gets things wrong, and a wrong dose that reads well is the worst thing this app could write.

## Decision
- **One question per field**, eight in all, over the numbered sentences. A small model asked for the whole note at once mixes the fields, and one unreadable answer would lose all of them. Each answer is checked and retried on its own, and a field that still does not fit is left empty and named in the draft as failed.
- **The model points, code copies.** An answer is sentence numbers and words. It is kept only when the words are in the sentences it names, compared without case or punctuation, with a number said and a number written counted as the same. What is stored is cut out of the sentence, never out of the model's answer.
- **Code refuses or doubts, and settles nothing.** It refuses a sentence number that does not exist or was never shown, words that are not there, and an answer that cannot be what the field asks for.
- **A strength belongs to what the order of words says.** A number followed by "of", or straight by another medicine's name, is that of what follows; otherwise it is that of the last name before it. Where the model and the order disagree, neither medicine gets it and the sentence is listed. A strength is unmarked only when the model gave it for that medicine, a sentence the model named says it and the order agrees. One that code finds itself ("make it eighty") is kept marked as doubtful, with the sentence where it stands, so that it can be played.
- **The model's claim is kept beside what code makes of it.** A claimed stop stays a stop, because a person is asked about every stop. "New" or "continued" becomes "stopped" when the medicine's own clause says stop, unless the stop ends a course ("for five days and then stop"), and "mentioned" only when every place that names the medicine is a question or not about this patient now. Nothing turns "new" into "continued" or back.
- **Lines are listed as heard and not placed** when they name a refused medicine, hold a number with mg, mcg or ml that no medicine holds, or hold a new number after "sorry", "no", "I mean", "actually" or "increase, reduce, go up or down to" that no medicine holds.
- **A date is worked out only when the words give one.** "After two weeks" does. "Next month", "two or three weeks", "the second week of January", "after the 14th", "seven ten days" and a day more than a year ahead do not. When the next visit hangs on a condition ("only if", "maybe"), the whole sentence is kept and no date is given.
- **What was said is data.** It goes between marks the model is told to treat as speech. No trace, prompt recording or log holds a sentence.
- **Long visits are read in parts** of 12,000 characters that overlap, because Ollama drops the front of a prompt that is too long without saying so. Every list and string in the answer's schema has an end: without one the model copied the visit into one answer until it was cut off.
- **A job of its own** in the worker's queue. While Ollama is off the visit stays `drafting` for as long as it takes; a card upload goes first. A question has three minutes. The first one in a run with no answer is counted as a failed field and the draft goes on; the second ends the run. After eight such runs the visit is `to_check` with those fields named and the reason stored, because the sentences are there to be read. A visit that was removed, or is to be heard again, is not given the old draft.

## What it cannot do
- It cannot tell that the listener misheard a word. A medicine heard as another word is kept as that word, or refused. Only the prescription or a person settles a medicine, whatever the draft says.
- It does not know who is speaking. A relative's strength for a medicine the patient also takes can be offered, marked as doubtful.
- A medicine the model leaves out, said with no unit after its strength ("Ecosprin seventy five") or with no strength, appears nowhere in the draft. The sentences are still there to read.
- A corrected strength said without one of the words above ("Take eighty", "Sixty two point five from tomorrow") can be missed, with only the first one kept.
- A strength said as "five ml of the syrup" is read as the syrup's, so it is listed and not kept.
- "Hold", "leave" and "take off" are not read as a stop; only the model's own "stopped" is.
- A brand name and its generic name are two medicines to it.
- The free text (reason and findings) is the weakest part: it can be thin, long or off the point.
- While a visit is drafted a search waits for the question in progress (up to about 35 seconds here), and a paper waits for the whole draft.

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
