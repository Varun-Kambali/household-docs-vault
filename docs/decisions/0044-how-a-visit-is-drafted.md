# 0044. A small model points at sentences and code copies the words
Date: 2026-12-24 · Status: accepted

## Context
What was heard of a visit ([ADR 0043](0043-what-was-heard-of-a-visit.md)) is a few hundred lines of talk. A checkup note needs a reason, findings, medicines, tests and a next visit out of it. The model that can run beside everything else on this Mac has four billion parameters. It gets things wrong, and a wrong dose that reads well is the worst thing this app could write.

## Decision
- **One question per field**, eight in all and a ninth for the names of every medicine said, over the numbered sentences. A small model asked for the whole note at once mixes the fields, and one unreadable answer would lose all of them. Each answer is checked and retried on its own, and a field that still does not fit is left empty and named in the draft as failed.
- **The model points, code copies.** An answer is sentence numbers and words. It is kept only when the words are in the sentences it names, compared without case or punctuation, with a number said and a number written counted as the same. What is stored is cut out of the sentence, never out of the model's answer.
- **Code refuses or doubts, and settles nothing.** It refuses a sentence number that does not exist or was never shown, words that are not there, and an answer that cannot be what the field asks for.
- **A strength belongs to what the order of words says.** A number followed by "of", or straight by another medicine's name, is that of what follows; otherwise it is that of the last name before it. Where the model and the order disagree, neither medicine gets it and the sentence is listed. A strength is unmarked only when the model gave it for that medicine, a sentence the model named says it and the order agrees. One that code finds itself ("make it eighty") is kept marked as doubtful, with the sentence where it stands, so that it can be played.
- **The model's claim is kept beside what code makes of it.** A claimed stop stays a stop, because a person is asked about every stop. "New" or "continued" becomes "stopped" when the medicine's own clause, or what is said near it, says stop, unless the stop ends a course ("for five days and then stop"), and "mentioned" only when every place that names the medicine is a question or not about this patient now. Nothing turns "new" into "continued" or back.
- **Doubt goes onto the medicine, and the line goes with it.** "Near" is after the medicine's name, to the end of the second sentence after it, or until another medicine is named, and for a number also the medicine's own line before its name. Another medicine in the same line ends only the rest of that line: which of the two the next sentences mean is for a person to say, so doubt goes to each. A number there that no medicine holds, and that is no count, time, day, weight, volume or blood pressure, marks the medicine's strengths as doubtful; a stop there makes it stopped. The line joins the medicine's sentences, so it can be read and played. A stop past the name's own clause counts only when nothing else is its object ("now stop it" does, "stop smoking" does not), and a stop word that stands straight before another medicine's name in the same sentence is that medicine's. A later line's stop after a line of two medicines stops neither unless it says "both", "all" or "them"; each one it may mean is doubted, also when it names the other ("stop that one and keep the Ecosprin"). A medicine with "in place of", "instead of", "replace", "leave out", "skip", "no more" or "do not need" straight before its name, and not named again in that line, is stopped. A strength is also doubted when every place it stands is a question or not about this patient now, when it is said as "forty a day", and when another number the model gave for that medicine could not be kept.
- **Two harmless phrases are known as such**, after a first run with real sound in which no medicine was settled because of them. In "4 tablets at 4 different times" the second number is a count: ten at most, then "different" and several of something, with no mark between. "Eighty, a different tablet" stays a strength, and "two different doses" are two of them. "130 over 80" is a blood pressure only when something says so, because "we go up to one fifty over sixty days" and "I prefer one fifty over seventy five" are new strengths in the same words. "Pressure", "BP" or "reading" stands before it with nothing between but words such as "is", "today" or "still around", so "for the pressure we go to 100 over 60" is a strength, or "below", "under" or "above" stands straight before it; "for the pressure 200 over 100" says what a medicine is for, and is no reading unless "is" or "of" follows, as in "the target for your BP is 130 over 80"; it is 90 to 230 over a smaller number above 50, because the second part of an inhaler's strength is 50 or less ("100 over 50"); no unit, time or counted thing follows; and neither number is a strength that a medicine of the visit holds. Then it is no new strength after a "no" in its line either. Everything else raises doubt: "it was 160 over 100 at home" costs a tap. "40 by 5" is a strength in two parts. On the 27 visits I keep, against a paper that agrees with what was heard, 41 of 105 medicines are settled without a question instead of 37. The four more are right, and nothing else became quiet.
- **A number with a slash is a strength in two parts.** Taken for a part of a tablet, "from now the 80/5 tablet" went by without a question. Only 1/2, 1/4, 3/4, 1/3 and 2/3 count something, so "for 5/7 days" costs a tap. "12/5" is a day and a month only straight after "till", "until" or "since", with no unit, time or counted thing behind it, and only when no medicine of the visit has a strength in two parts or one of these two numbers: "we go up till 10/5" can be its new strength. After "on" or "by" it is asked, because "you are on 10/5" and "you go up by 10/5" are said of a new strength, so "come back on 12/5" costs a tap too.
- **Lines are listed as heard and not placed** for what belongs to no medicine in the list: they name a refused medicine, hold a number with mg, mcg or ml that no medicine holds, or hold a new number after "sorry", "no", "I mean", "actually" or "increase, reduce, go up or down to" that is near no medicine's name. A medicine whose name the model spells its own way lists the sentences the model named, three at most.
- **A medicine the list leaves out** is found by the ninth question, which looks at each place a name stands and lists three lines of one name at most. On twelve visits it brought back three of the six that would have been nowhere, and added no wrong name.
- **A date is worked out only from a phrase with nothing unknown in it**: one form that gives a day ("after two weeks", "on Friday", "14 January"), a time of day, a few words that change nothing before it, and after it what the visit is for, as long as that says no other time and nothing that makes this one unsure. Anything else gives no date and a person is asked. I first allowed only a dozen words around the form, which dated 5 of 13 visits and missed "Come and see me in ten days"; with the purpose allowed it dates 9 of 13. A next visit that hangs on a condition or a doubt anywhere in its sentence keeps the whole sentence, and so does one with "not", "before" or "by" just before its words, with at most two words between and no comma. Further off, these are usually about something else ("do not stop the tablets, see me in a month"). The day of a report, of an illness that "will come back", of the patient's own "can I come" or "shall I come" wherever it stands in the phrase, a count such as "the second visit" or "the third review", and any length over a hundred days, weeks or months give none.
- **Short notes only.** Two reasons and five findings at most, of twenty words (140 characters in the schema). A timing or a duration made only of words such as "stays", "stop", "continue", "avoid" or "same" is left empty. Any other words are kept, because a list of what to keep lost "on Sundays" without a sign.
- **What was said is data.** It goes between marks the model is told to treat as speech. No trace, prompt recording or log holds a sentence.
- **Long visits are read in parts** of 12,000 characters that overlap, because Ollama drops the front of a prompt that is too long without saying so. Every list and string in the answer's schema has an end: without one the model copied the visit into one answer until it was cut off.
- **A job of its own** in the worker's queue. While Ollama is off the visit stays `drafting` for as long as it takes; a card upload goes first. A question has three minutes. One with no answer is counted as a failed field and the draft goes on; a second one, or no answer about the medicines, ends the run, and the parts of a long visit that did answer are kept. Runs that ended so and runs that failed otherwise are counted apart. After eight of either the visit is `to_check` with what there is, the fields not answered named and the reason stored, because the sentences are there to be read. A visit that was removed, or is to be heard again, is not given the old draft.

## What it cannot do
- It cannot tell that the listener misheard a word. A medicine heard as another word is kept as that word, or refused. Only the prescription or a person settles a medicine, whatever the draft says.
- It does not know who is speaking. A relative's strength for a medicine the patient also takes can be offered, and is not marked when the model named that line.
- A number that is no strength is kept unmarked when the model gives it as the medicine's: a pulse, a sugar value, an age, "B 12" or "Omega 3" in a name, a dose another person takes, one the hospital gave, or one in "do not increase to". Only the prescription stops these.
- A medicine the model leaves out, said with no unit after its strength ("Ecosprin seventy five") or with no strength, appears nowhere in the draft when the ninth question misses it too. The sentences are still there to read.
- A new strength said three sentences or more after the name is listed only when a correcting word stands before it or it has a unit, and it puts no doubt on the old one.
- "Stop Telma and Ecosprin" stops only the first, and "Stop both of these, Telma and Ecosprin" neither: a stop is read in the name's own clause or after it.
- "We go up till 10/5" is taken for a date when every medicine of the visit has a strength in one part and none is 5 or 10. It puts no doubt on them.
- "Double it" after a strength changes nothing: the old strength stays unmarked.
- "Earlier it was Telma eighty" or "my friend takes Dolo six fifty", and then the name again, can leave the old or the friend's strength unmarked.
- With two medicines named in two different lines, a new strength said after the second ("make the first one eighty") doubts only the second, and one said in the line before a name puts no doubt on it.
- A weight, a temperature or a time of night said near a medicine can put a needless doubt on it.
- A strength said as "five ml of the syrup" is read as the syrup's, so it is listed and not kept.
- "Leave" and "take off" are not read as a stop; only the model's own "stopped" is.
- A brand name and its generic name are two medicines to it.
- The free text (reason and findings) is the weakest part: it can be thin, long or off the point.
- While Ollama is away the log gets a warning every two minutes.
- While a visit is drafted a search waits for the question in progress (up to about 35 seconds here), and a paper waits for the whole draft.

## Measured
`qwen3:4b` on seventeen made-up visits, from their true text: twelve written to try the rules and five I wrote earlier. The model's answers were kept and replayed through the code as it is now. The rules were changed after reading results on all of them, so these numbers are not held out: they say what the code does on text it was shaped on, and nothing about a real visit.

| | All seventeen |
|---|---|
| Medicines right | 59 of 76 |
| Medicines that could pass without a question, if the paper agreed | 32 of 70 kept, none of them wrong |
| Wrong strength not marked as doubtful (all asked for another reason) | 2 |
| Wrong dates | 0 |
| Tests found | 17 of 21 |
| Next visit dated | 9 of 13 |

Ten more visits by another author were run after that, and three of the rules above (short notes, the "in" or "after" before a length of time, and what a timing must say) come from reading them, so they are a seen set too.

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
