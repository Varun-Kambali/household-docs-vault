# 0045. A line's key is a hash of what it shows
Date: 2026-12-24 · Status: accepted

## Context
A drafted visit ([ADR 0044](0044-how-a-visit-is-drafted.md)) is compared with the prescription, and most medicines still have to be asked about. A person answers line by line, perhaps on two phones, perhaps over two days. Meanwhile the lines can change under them: another prescription arrives, one is moved to another person, the day is corrected. What I must not allow is an answer that moves to something the person did not see.

## Decision
- **Until a visit is confirmed, its lines are made when they are asked for**, from the draft, the prescription in use and the sentences. They are not stored, so they cannot go stale. Comparing two hours of talk takes several seconds, so the last few results are kept in memory, keyed by everything that went into them.
- **A key is a hash of what the line shows:** its part, the words, the heard and printed medicine with timing and duration, why it is asked, the sentence numbers and their words. An answer is stored under the key. A row that comes to show something else has a new key and is open again; a row that shows the same keeps its answer.
- **Nothing a person answered is out of sight.** An old answer is never matched to a new row because the two are alike: that can lose a stop. For every stored answer about a medicine, after any change of papers, exactly one of these holds:
  1. it is the answer of the line with its own key;
  2. it is shown, never applied, as the earlier answer of the one open row with the same medicine and strength, when there is exactly one and it shows no other;
  3. it has a line of its own, with its sentences and the usual choices, that must be answered. The line's key holds the medicine, so two medicines of one sentence are two lines, and each says which one it is about, also once it is answered and settled.

  The first holds unless a later answer about the same medicine was given, or taken back, on a row that is not there any more. Then the earlier one may be out of date, and is asked again. Where 2 and 3 are both arguable it takes 3, since a line too many costs one tap. The strength is part of which medicine it is, also for one that is only printed. "Later" is the order in which the answers were given, which is stored. The earlier answer always carries the medicine's name. An answer goes only when the person takes it back, answers that line again, or has the recording heard again. A key holds no word of the visit, because it travels in the address.
- **A visit can always be finished.** Lines that are on the screen together never reopen each other, whatever is answered and in which order: a paper may print one medicine twice. A line that is there only for an earlier answer ends when it is answered. So answering whatever is open ends with nothing open, after a few answers more than there were open lines. A test gives a few hundred made-up visits random answers, takes some back, changes the papers in between, and checks both this and the rule above.
- **A row that a person has answered is never settled by itself again.** A row that agrees with the paper takes the paper's answer only when no one has answered about that medicine. Taking an answer back leaves the line where it was, open. When its row goes with the papers, it is asked on a line of its own, unless an open row asks about that medicine or it was answered since. A clear line, a doubted one, and a printed medicine that a line named can all depend on which papers there are, so an answered one keeps its sentence numbers and stays.
- **Each line says what may be answered**, and anything else is refused. Each choice carries the name and strength it would put in the note, so two strengths heard are two answers. Nothing is marked as the likely one.
- **Silence is an answer only where it cannot hide a medicine.** A row that agrees with the paper of that day takes the paper's. A medicine only on the paper that no line names has no question, and is settled as not heard. A reason or a finding that nobody keeps is left out. Every other line must be answered, "ask the doctor" included.
- **The row of a printed medicine that a line seems to name is asked**, although no medicine was heard for it: the line may say to stop it.
- **A heard medicine stands beside the printed row of its own strength** when the paper prints that name in several, whatever their order on the paper. The rows are asked all the same, because the strengths heard and printed are not the same ones.
- **The model can miss a stop, so code looks too.** A clear line is asked when it names one of the person's medicines that has no row in this visit, neither as heard nor as printed, and is on no unplaced line, whatever else it says: there are too many ways to say a stop for a list of words. A medicine with a row has its stops and changes looked for by the comparison.
  - Only a row of that very name counts as its row: Telma H is another medicine than Telma, and Pantodac than Pantocid, and a person who goes from one to the other must not be left taking both. A strength is no part of a name, so "Foracort 200" is Foracort; the number of "Vitamin B12" is.
  - A name that stands in the line as it is is asked, unless it stands there only as a part of a longer name that has a row: "Continue Telma H forty" asks nothing about the Telma of an older paper.
  - A name that only comes near is not asked when it can be a misheard spelling: of a name with a row in that very line, or of one that goes on from it or stops before it.
  - A name of four letters or fewer must stand in the line exactly, here and in a doubted line, so that "Pan" is not found in "pain".

  A doubted line that says to stop is asked too, although it names nothing. "Stopped" can be answered on those lines with the medicine's name, and on a row with the right name when it was heard wrong. On a row whose heard and printed names differ it needs one.
- **When the medicines could not be read, one line says so and must be answered:** nothing is missing, or ask the doctor. A person can also add a medicine that is on no line, up to 30 of them.
- **The prescription of the day is used by itself only when there is exactly one and its day was read from the paper.** With two of that day, or a day that is only when the paper arrived, all are offered and none is used. A person can say that none of them is this visit's, and then none is used until they pick one or hand the choice back.
- **A printed medicine comes with its place on the page**, the row that the screen cuts from the prescription's own image. The line that prints the name is used, and where a strength is printed it must be on that line or beside it, or its number alone right after the name. After such a number nothing may come but a timing ("1-0-1", "once daily") or a duration ("x 30 days"), with a mark before it or none: "Telma 2 tablets", "Azee 5 days", "Telma 40-AM", "Telma 40 + 12.5" and "Telma 40, 80" are no strip for that number. A strength that was read without its unit is also found where the unit is printed. The strip runs from the name to before the next medicine's name; a box to the left is taken only when it holds no number and no name. Where two places are still possible there is none, because a wrong band shows another medicine's row. The place is no part of the key.
- **Confirm is bound to what was seen.** The page gets a hash of all it shows with the answers, and sends it back. If anything differs, the confirm is refused. No column holds it.
- **A confirmed visit keeps the settled lines themselves**, as they were shown: the choice, name, strength, words and day; the medicine that a line kept for an earlier answer was about; the heard and the printed medicine whole, as far as there are both; whether a person gave the answer; why the row was asked; and the sentences. Timing and duration stand beside the answer only when it chooses one of the two records. It is read back from these alone, whatever happens to the prescription, its owner or the app afterwards. The stored form has a version.
- **What was said goes with the recording.** When it is removed, the draft is emptied, since the settled lines hold what the note needs. The words of the settled sentences are emptied, and so are those of a line answered "nothing", with the medicine it was about, of a dropped one and of a row answered "not a medicine", with what was heard of it. Times and numbers stay, and so does what a person kept or typed.
- **An open visit drafted in an older form reads as failed** and asks to be heard again.
- **The list of open visits reads nothing that was said**, so the screens that ask for it on every load stay quick however long a recording is. A recording found to be no visit is not in it.
- **Comparing and searching the sentences for names are done before the database is locked**, for an answer and a confirm too. Under the lock the visit is looked up again and the kept results are found.
- **The day of a visit is the recording's day**, so changing it files the recording again under the new day. It can be changed only when the file did not carry a day, and not to one before 2000.

## Limits
- The length of a recording is not stored, so a stretch after the last sentence with nothing written for it is not shown.
- The kept comparisons and searches hold words of a visit in the app's memory until newer ones push them out, a recording is removed or heard again, or the app stops.
- A name that is misheard in a line, and is near one with a row there or begins or continues any name with a row, is not asked on its own: "Stop the Pantocit and start Pantodac forty." The comparison may still ask the row.
- Two medicines that differ only by a number written apart ("Mixtard 30" and "Mixtard 50", "Vitamin B 6" and "Vitamin B 12") are one name here. The comparison asks when another number follows the name.
- A strip is missing where a harmless word follows the number, such as "Telma 40 tab" or the generic name in brackets. The page then offers the whole prescription.
- The line's own words stay when the recording is removed where it was answered "ask", "stopped" or with a typed name (its clips are emptied).
- A stop that names no medicine, in a line that was heard clearly and that the model missed, is not asked.
- Taking an earlier prescription back brings back an answer given while it was in use, unless a later answer about that medicine was given on a row that has gone. It shows the same line, so I accept that.
- Two lines about one medicine that are there together keep their answers, also when one says "stopped" and the other does not. Both are settled, and the note has to show both.

## Alternatives considered
- **Number the lines.** A new prescription would move an answer to another row.
- **Store the lines and answer them in place.** Two copies of one truth, and every change to a paper would have to find and rewrite them.
- **A version column for confirm.** It misses a prescription that arrives without touching the visit.

## Consequences
- Changing how a line is shown gives open visits new keys, and their answers have to be given again.
