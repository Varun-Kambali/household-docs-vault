# What we have (overrides MASTER.md where they differ)

**One task:** check one person's papers at a glance (what is missing, what is running out, where each original is) and get to any of them.

- **Choosing whose page.** The sidebar has one entry, "What we have". The page opens on the first person, with a row of names plus "Home" under the title, and the current name in weight 600 with `aria-current`. The row is a list of links, not tabs, so each page has its own address (`/what-we-have/<person>`), Back works, and a page can be bookmarked. Under 60rem the names wrap; each one is `--hit-target` tall.
- **Focal point: "Needs attention"**, the first section, with expired items first, then running out, then not on file, then insurance with no nominee found. With nothing in it, one sentence takes its place: "Nothing needs attention for Ravi."
- **Then one section per area**, in the sidebar's area order, with a heading in `--text-heading`. An area with nothing on file and nothing expected is not shown.
- **Dates and numbers** use tabular figures. The status "On file" is muted, not green.
- **A row** has these columns:
  - the kind of document (`--list-type-width`);
  - the status, with its icon and words from the Status words table in `coming-up.md`;
  - the key details: each one is a label and a value, identifiers in the mono stack and masked to the last four ("•••• 234F");
  - where the paper is;
  - where the login is.

  "Edit checklist" and the person's name stay when a page could not be read. The kind of document opens it in the viewer. The folder path sits under the kind in `--text-caption`. A missing row ("Not on file") has no link and no details.
- **"No nominee found"** is a reason, not a status. It is shown in ordinary text with the `user-round-x` icon. "Found" is the honest word: the app read the policy and saw no nominee, which can also mean it missed one.
- **Notes are read-only here.** Where the paper and the login are kept is edited in the viewer's side panel only, so a note has one place to change it. A row with one note shows only that one. A row with no paper note and no login note shows one muted "No note yet" under its details, and the row's link leads to where it can be added. No empty value is drawn as a dash.
- **"Edit checklist"** is a quiet text link beside the title. It opens a panel with the document kinds as checkbox rows, grouped by area, for this person or Home. It also holds the "running out" window (in days) for every page; its label says "(for everyone)", it sits below the checkboxes so the focus lands on a checkbox, and the Save row stays in view while the dialog scrolls. Saving updates the page at once; the PDF follows at the next filing or the nightly run, and the panel says so in one line.
- **"Show the PDF"** is a quiet text link on the title line beside "Edit checklist", with its path and what happened under the title. It reveals `<Name> - What we have.pdf` in Finder, through the same route the viewer's "Show in folder" uses. There is no primary button: the page is for reading.
- **Keyboard:** `[` and `]` move to the previous and next person. Arrow keys move through rows, and Enter opens the document. A document listed under Needs attention and again in its area is one stop.
