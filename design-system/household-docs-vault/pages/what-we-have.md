# Person and area pages (overrides MASTER.md where they differ)

**One task:** check one person's papers at a glance (what needs attention, what is on file by area, where each original is) or browse one area's papers, and get to any of them.

## Person page (`/people/<id>`, and `/people/home` for Home papers)

- **Choosing whose page.** The sidebar (and Menu sheet on phones) lists each person under People, with Home papers last under a house glyph. Each person has their own address (`/people/<id>`), so Back works and a page can be bookmarked.
- **Header:** the person's 48 px face (`av-page`), their name (`h1`), the summary counts ("11 papers · 2 need attention"), and two secondary buttons (`.b.s`): "Checklist" and "What we have" (to reveal `<Name> - What we have.pdf` in Finder). Under the header sits the Drive path line for the PDF (or when none exists yet, the note saying when it is written) and any reveal result.
- **Focal point: "Needs attention"**, the first Finder Sheet (`section.group`), with a 28 px status icon tile (`bell` in `--color-answer-soft` when items need action, `check` in `--color-done-soft` when clear), title, and count at the inline end. Inside sit the same native `<details>`/`<summary>` tickets as Home (expired, running out, missing, and insurance with no nominee found). With nothing needing attention, one line inside the sheet reads "Nothing needs attention."
- **One Finder Sheet per area**, in the sidebar's area order, for every area where this person has papers on file. Each sheet's heading row shows the area's 28 px coloured icon tile (`--color-area-<id>` / `--color-area-<id>-ink`), the area name, and the paper count. Inside, papers sit as hairline-divided rows (never cards inside cards), each with its small paper thumbnail and owner pins, title, owner dots and date/status line, and a collapsible `Details` disclosure below it (key details with masked identifiers in Geist Mono, read-only "Where the paper is" and "Where the login is" notes, or "No note yet", and the file's path).
- **Dates and numbers** use tabular figures. Status words follow the Status words table in `coming-up.md`.
- **Notes are read-only here.** Where the paper and the login are kept is edited in the viewer's side panel only.
- **"Checklist"** opens a dialog with the document kinds as checkbox rows, grouped by area, for this person or Home. It also holds the "running out" window (in days) for every page; its label says "(for everyone)", it sits below the checkboxes so focus lands on a checkbox, and the Save row stays stuck to the bottom of the dialog while it scrolls. Saving updates the page at once; the PDF follows at the next filing or the nightly run, and the dialog says so in one line.
- **Keyboard:** `[` and `]` move to the previous and next person (and Home papers last).

## Area page (`/area/<id>`)

- **Header:** the area's 40 px icon tile, area name (`h1`), paper and person counts, and a List / Grid toggle group (44 px buttons on phones).
- **Filters:** `Who`, `When`, and `Sort` chip buttons (`aria-pressed`). On phones (`max-width: 47.5rem`, or coarse-height landscape), each filter group sits in its own row and scrolls horizontally inside itself so the page never scrolls sideways.
- **Papers:** in List view, hairline-separated rows (thumbnail with pins, title, owners, date, and optional `Remind me`); in Grid view, cards in `--radius-panel`. On wide screens (`min-width: 64rem`), List view shows a sticky `DetailsPane` beside the list; on phones, clicking a row opens the viewer directly.
