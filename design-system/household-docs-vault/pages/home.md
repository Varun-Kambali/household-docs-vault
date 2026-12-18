# Home (overrides MASTER.md where they differ)

**One job:** see what needs you today (needs your answer, due soon, expired and missing) and deal with each item in place.

## Kept from the existing Home

- The photo band (`--band-height`, `--band-fade`, `--band-opacity`, `--band-filter`), the day name (`--text-hello`), the heading-row theme switch on phones, and the frosted summary card (one of the three frosted surfaces).
- On a phone the day name and the switch share the first row, and the people's faces always sit on the row under the date, whatever the number of people.
- The status marks in the summary key are 10 px squares in `--radius-mark`. Round still means a person only.

## Groups

- **Needs your answer**, **Due soon**, **Expired**, and **Missing** each sit in a Sheet (`--color-raised`, 1 px `--color-border`, `--radius-panel`, `--shadow`).
- Each sheet's heading row spans the panel edge to edge with a 28 px status icon tile (`--radius-control`, `--color-<status>-soft` fill, `--color-<status>-ink` icon), the title, and the count at the inline end, separated from the rows by 1 px `--color-border`.
- Rows sit inside, divided by 1 px `--color-border` lines, with no box of their own. Never a card inside a card, and never a column heading inset inside its column.

## Tickets

- Each ticket is a native `<details>`/`<summary>`, not exclusive (more than one ticket can stay open at once).
- **Summary (one line):**
  - a chevron directly before the title (pointing to the inline end when closed and rotated down when open);
  - the title in `--weight-title`;
  - what is needed in `--color-answer-ink` (for answer tickets) or the short date in the status ink (for due and expired);
  - the people marks (round).
- **Open content:**
  - a small paper picture (`--row-thumb-width` by `--row-thumb-height`, never a full-width well);
  - the full sentence (the question, or the full date line as a `.tag`);
  - the actions.
  - The open content never repeats the summary.
- **Buttons:** primary button at most one per screen, and on Home only inside an open ticket. Other ticket actions are secondary or quiet danger buttons, never underlined links. Links stay links only where they go to a place (a paper or a person).
- **Motion:** the open content animates through `details::details-content` with `interpolate-size: allow-keywords` only under `prefers-reduced-motion: no-preference`. Browsers without it open at once, and `prefers-reduced-motion: reduce` opens immediately with no motion.

## Layout

- **Mac (`min-width: 64rem` on the main column):** Needs your answer sits on the left at about three fifths of the width, with Due soon, Expired and the Missing line stacked on the right.
- **Phone:** one column.

## Filled buttons
- Each open ticket shows its own one filled button. Tickets open on their own, not one at a time (an exclusive list hides what you just read), so two open tickets show two filled buttons. MASTER's "one primary per screen" is read here as one per task in front of you.
