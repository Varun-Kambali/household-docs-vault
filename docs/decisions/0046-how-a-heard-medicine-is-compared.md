# 0046. A medicine goes unasked only when everything around it is known to be harmless
Date: 2026-12-25 · Status: accepted

## Context
The draft of a visit ([ADR 0044](0044-how-a-visit-is-drafted.md)) is compared with the prescription filed for that day. A row that matches the paper asks nothing, and every other row asks one question. A wrong strength that nobody is asked about is the worst outcome here; a needless question costs one tap.

## Decision
Code compares, and the list it keeps is of what is harmless, not of what is not. A word that follows a name or its strength with no mark between, and is not a number, a unit, a form or a plain word on the list, may be the rest of another medicine's name ("MV", "Gold", "Advance"), so the row is asked. A word missing from the list costs one question. A stop or a word of change beside a name spelled another way is asked too.

## What it cannot do
- A suffix that is also a plain word stays quiet: "Amlong AT five" matches a printed Amlong of 5 mg, because "at" is in ordinary speech after a name.
- It compares words. It cannot tell that the listener misheard one as another that is just as likely.
