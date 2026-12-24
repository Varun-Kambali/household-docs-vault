# 0044. A small model points at sentences and code copies the words
Date: 2026-12-24 · Status: accepted

## Context
What was heard of a visit ([ADR 0043](0043-what-was-heard-of-a-visit.md)) is a few hundred lines of talk. A checkup note needs a reason, findings, medicines, tests and a next visit out of it. The model that can run beside everything else on this Mac has four billion parameters. It gets things wrong, and a wrong dose that reads well is the worst thing this app could write.

## Decision
- **One question per field**, eight in all and a ninth for the names of every medicine said, over the numbered sentences. A small model asked for the whole note at once mixes the fields, and one unreadable answer would lose all of them. Each answer is checked and retried on its own, and a field that still does not fit is left empty and named in the draft as failed.
- **The model points, code copies.** An answer is sentence numbers and words. It is kept only when the words are in the sentences it names, compared without case or punctuation, with a number said and a number written counted as the same. What is stored is cut out of the sentence, never out of the model's answer.
- **Code refuses or doubts, and settles nothing.** It refuses a sentence number that does not exist or was never shown, words that are not there, and an answer that cannot be what the field asks for.
- **A strength belongs to what the order of words says.** A number followed by "of", or straight by another medicine's name, is that of what follows; otherwise it is that of the last name before it. Where the model and the order disagree, neither medicine gets it and the sentence is listed. A strength is unmarked only when the model gave it for that medicine, a sentence the model named says it and the order agrees. One that code finds itself ("make it eighty") is kept marked as doubtful, with the sentence where it stands, so that it can be played.
- **The model's claim is kept beside what code makes of it.** A claimed stop stays a stop, because a person is asked about every stop. "New" or "continued" becomes "stopped" when the medicine's own clause says stop, unless the stop ends a course ("for five days and then stop"), and "mentioned" only when every place that names the medicine is a question or not about this patient now. Nothing turns "new" into "continued" or back.
- **Lines are listed as heard and not placed** when they name a refused medicine, hold a number with mg, mcg or ml that no medicine holds, or hold a new number after "sorry", "no", "I mean", "actually" or "increase, reduce, go up or down to" that no medicine holds.
- **A medicine the list leaves out** is found by the ninth question, and its lines are listed. It brought back three of the six that would have been nowhere, on twelve visits, and added no wrong name.
- **A date is worked out only when the words give one.** "After two weeks" does. "Next month", "two or three weeks", "the second week of January", "after the 14th", "seven ten days" and a day more than a year ahead do not. When the next visit hangs on a condition ("only if", "maybe"), the whole sentence is kept and no date is given.
- **What was said is data.** It goes between marks the model is told to treat as speech. No trace, prompt recording or log holds a sentence.
- **Long visits are read in parts** of 12,000 characters that overlap, because Ollama drops the front of a prompt that is too long without saying so. Every list and string in the answer's schema has an end: without one the model copied the visit into one answer until it was cut off.
- **A job of its own** in the worker's queue. While Ollama is off the visit stays `drafting` for as long as it takes; a card upload goes first. A question has three minutes. The first one in a run with no answer is counted as a failed field and the draft goes on; the second ends the run. After eight such runs the visit is `to_check` with those fields named and the reason stored, because the sentences are there to be read. A visit that was removed, or is to be heard again, is not given the old draft.

## What it cannot do
- It cannot tell that the listener misheard a word. A medicine heard as another word is kept as that word, or refused. Only the prescription or a person settles a medicine, whatever the draft says.
- It does not know who is speaking. A relative's strength for a medicine the patient also takes can be offered, and is not marked when the model named that line.
- A number that is no strength ("two or three a day", "your sugar went to sixty") is kept unmarked when the model gives it as one.
- A medicine the model leaves out, said with no unit after its strength ("Ecosprin seventy five") or with no strength, appears nowhere in the draft. The sentences are still there to read.
- A corrected strength said without one of the words above ("Take eighty", "Sixty two point five from tomorrow") can be missed, with only the first one kept.
- A strength said as "five ml of the syrup" is read as the syrup's, so it is listed and not kept.
- "Hold", "leave" and "take off" are not read as a stop; only the model's own "stopped" is.
- A brand name and its generic name are two medicines to it.
- The free text (reason and findings) is the weakest part: it can be thin, long or off the point.
- While a visit is drafted a search waits for the question in progress (up to about 35 seconds here), and a paper waits for the whole draft.

## Measured
`qwen3:4b` on seventeen made-up visits, from their true text: twelve written to try the rules and five I wrote earlier. The rules were changed after reading results on all of them, so these numbers are not held out: they say what the code does on text it was shaped on, and nothing about a real visit.

| | Twelve | Five | All |
|---|---|---|---|
| Medicines right | 39 of 54 | 20 of 22 | 59 of 76 |
| Wrong strength not marked as doubtful | 5 | 0 | 5 |
| Wrong dates | 0 | 0 | 0 |
| Tests found | 11 of 13 | 6 of 8 | 17 of 21 |
| Next visit dated | 8 of 9 | 3 of 4 | 11 of 13 |

A draft took 32 to 140 seconds here.

I chose the model before these changes, on the five visits from both their true text and the listener's: `qwen3:4b` had 38 of 44 medicines right and 4 wrong, `qwen3-vl:4b` 35 and 5, at about half the time. I use `qwen3:4b`, which the app already has for search.

## Alternatives considered
- **One call for the whole note.** Faster, and one bad answer loses everything.
- **Let the model write the note.** It reads better, and nothing in it could be traced to a sentence.
- **A medicine list to correct spellings.** It would turn a mishearing into a real, wrong medicine.

## Consequences
- A draft holds the queue while it runs.
- Every line of the draft carries its sentence numbers, so the check screen can play the sound behind it.
- The draft is stored as JSON with a version, so that older drafts stay readable when the screen changes.
