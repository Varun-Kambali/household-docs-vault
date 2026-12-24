# 0045. A line's key is a hash of what it shows
Date: 2026-12-24 · Status: accepted

## Context
A drafted visit ([ADR 0044](0044-how-a-visit-is-drafted.md)) is compared with the prescription, and most medicines still have to be asked about. A person answers line by line, perhaps on two phones, perhaps over two days. Meanwhile the lines can change under them: another prescription arrives, one is moved to another person, the day is corrected. What I must not allow is an answer that moves to something the person did not see.

## Decision
- **Lines are made when they are asked for**, from the draft, the prescription in use and the sentences. They are not stored, so they cannot go stale. Comparing can take three seconds on two hours of talk, so the last few results are kept in memory, keyed by everything that went into them.
- **A key is a hash of what the line shows:** its part, the words, the heard and printed medicine with timing and duration, why it is asked, the sentence numbers and their words. An answer is stored under the key. A row that comes to show something else has a new key and is open again; a row that shows the same keeps its answer. A key holds no word of the visit, because it travels in the address.
- **Each line says what may be answered**, and anything else is refused. Each choice carries the name and strength it would put in the note, so two strengths heard are two answers. Nothing is marked as the likely one.
- **Silence is an answer only where it cannot hide a medicine.** A row that agrees with the paper of that day takes the paper's. A medicine only on the paper has no question. A reason or a finding that nobody keeps is left out. Every other line must be answered, "ask the doctor" included.
- **The row of a printed medicine that a line seems to name is asked**, although no medicine was heard for it: the line may say to stop it.
- **The prescription of the day is used by itself only when there is exactly one and its day was read from the paper.** With two of that day, or a day that is only when the paper arrived, all are offered and none is used. A confirmed visit keeps the one it was confirmed with.
- **Confirm is bound to what was seen.** The page gets a hash of all it shows with the answers, and sends it back. If anything differs, the confirm is refused. No column holds it.
- **The day of a visit is the recording's day**, so changing it files the recording again under the new day. It can be changed only when the file did not carry a day.

## Limits
- The length of a recording is not stored, so a stretch after the last sentence with nothing written for it is not shown.
- The kept comparisons hold words of a visit in the app's memory until newer ones push them out or the app stops.
- Taking an earlier prescription back brings back the answers that were given while it was in use. They show the same lines, so I accept that.

## Alternatives considered
- **Number the lines.** A new prescription would move an answer to another row.
- **Store the lines and answer them in place.** Two copies of one truth, and every change to a paper would have to find and rewrite them.
- **A version column for confirm.** It misses a prescription that arrives without touching the visit.

## Consequences
- Changing how a line is shown gives open visits new keys, and their answers have to be given again.
