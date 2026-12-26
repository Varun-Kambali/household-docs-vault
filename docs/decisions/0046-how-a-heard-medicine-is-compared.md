# 0046. A medicine goes unasked only when everything around it is known to be harmless
Date: 2026-12-25 · Status: accepted

## Context
The draft of a visit ([ADR 0044](0044-how-a-visit-is-drafted.md)) is compared with the prescription filed for that day. A row that matches the paper asks nothing, and every other row asks one question. A wrong strength that nobody is asked about is the worst outcome here; a needless question costs one tap.

## Decision
Code compares, and the list it keeps is of what is harmless, not of what is not. A word that follows a name or its strength with no mark between, and is not a number, a unit, a form or a plain word on the list, may be the rest of another medicine's name ("MV", "Gold", "Advance"), so the row is asked. A word missing from the list costs one question. A stop or a word of change beside a name spelled another way is asked too.

A word written with a capital in the middle of a line is asked, whatever it is. "At" and "a" are quiet only before what they usually lead to, and "per" before a number is asked, or a second "by": "40 by 5 by 12.5" is one strength. "20 by 10" is read as one (ADR 0044).

## What it cannot do
- A suffix that is also a plain word, written small, stays quiet: "Pezover on" and "Supradyn daily" match the printed name without the suffix.
- A time said as a bare number ("at 9") is asked, because a bare number there may be the strength. "At 9 pm" is quiet.
- It compares words. It cannot tell that the listener misheard one as another that is just as likely.
