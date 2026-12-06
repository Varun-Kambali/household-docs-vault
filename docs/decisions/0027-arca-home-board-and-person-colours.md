# 0027. Arca: a home board and a colour for each person
Date: 2026-12-05 · Status: accepted

## Context
The first UI, built over M3 to M4a, worked but looked crude:
- it opened on search, with nothing telling me what needed doing;
- the sidebar was a flat list of sixteen links;
- "Needs you" was a list that was hard to follow;
- the area page was a sentence made of menus, not a set of filters.

Nothing on screen said what the app is for. I wanted it as familiar as Finder and Google Drive, re-engineered rather than copied, and I did not want it to look like a template.

## Decision
**One sentence decides every screen.** A private safe for a family's papers, kept on the Mac, that files each paper under the right person, finds any of them when asked, and warns before something lapses.

**A window like Finder's.** Under the brand line, the sidebar has four groups:
- Home, Inbox and Coming up;
- Pinned;
- People, each with their areas under a chevron;
- Areas with counts, the empty ones folded.

The search box sits top right on every screen, and Cmd+K opens a command palette from it. The palette jumps to a person, an area or a paper.

**Home is a board.** Four columns of tickets sit above the recently filed papers: needs your answer, due soon, expired, missing. I answer a ticket with a button or a swipe: Done goes right, Snooze and Not needed go left. It leaves a DONE or SNOOZED stamp with Undo, and a paper I have handled does not come back.

**A person page replaces What we have.** Each person's papers, what needs attention and their checklist sit on one page at `/people/<id>`. Household-wide papers, such as a rent agreement, have their own page under a house glyph.

**Each person gets a colour, chosen by measurement.** A face, a pin on each of their papers and a dot beside their name tell people apart at a glance.
- I searched colour sets by computer and kept the one with the largest smallest difference between any two people. The measure is CIEDE2000 in normal vision and in simulated protan, deutan and tritan vision.
- For my four people that difference is 14. The set I first picked by eye scored 4.3, and its green person was 5.2 from the "done" green.
- Round marks mean a person and square marks a status. A colour never appears without a name beside it.

**A name and a mark.** The name is Arca (Latin for a strongbox), on a safe-door mark. The brand is forest green, and the one serif in the app is the wordmark's.

**Calm by rule.** Every style value is a token:
- radii are 6 and 10 only;
- there is one shadow;
- motion uses transform and opacity only, and reduced motion turns it off.

## Alternatives considered
- **Keep opening on search.** Fast for a question, but it hid what needed doing.
- **A "Needs you" list.** One list mixed answers, renewals and gaps. The board sorts them by the kind of action each one needs.
- **A bold palette** (an indigo sidebar and five festival colours). It was too much, and a coloured sidebar is a common sign of a template. Colour stays in small places that carry meaning: a status chip, a count, a person's mark.
- **Person colours picked by eye.** The first set had a pair that merged for colour-blind eyes, and a person who looked like a status.

## Consequences
- The addresses changed: Home is at `/` and a person's page at `/people/<id>`. Old addresses redirect: `/?q=` and the list parameters go to `/search`, and `/what-we-have` goes to Home or the person's page.
- Pins are kept in the browser, so they belong to this Mac, not to the vault.
- A seventh person reuses the first colour. Choosing a person's colour waits for household editing in M4b.
- The measurements, contrast pairs and accessibility results are in `docs/design-rationale.md`.
