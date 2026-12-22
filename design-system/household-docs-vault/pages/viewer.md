# Viewer screen (overrides MASTER.md where they differ)

**One task:** check an answer against the highlighted line on the document itself.

- Like Preview: the page image is centred on `--color-canvas`, using the full width of the main area. Pages stack vertically. There is no radius and no shadow on the page; a 1 px `--color-border` edge only.
- **Focal point:** the cited line. A box in `--color-cite`, 2 px, with `--color-cite-fill` inside. On open the page scrolls the box into view, with no animation under reduced motion.
- A right inspector panel (320 px, `--color-raised`) lists the stored fields as label and value rows. Values use tabular figures; identifiers use the mono stack. The panel is headed by the kind of document and the file name sits under it as a caption. The field the answer came from is marked with the selected-row style (weight as well as colour), passed in the address as `field=`. A field whose value is printed on a line of the page is a quiet button row (hover tint, the selected-row style when chosen, a small locate icon with the field's own name as its label). Choosing it moves the citation box to that page and line, scrolls it into view (no animation under reduced motion), and writes `page=`, `lines=` and `field=` into the address with replace, so Back still leaves the viewer. A field that no line prints stays a plain row. Card documents and secret fields never get a line. The panel is at most the screen's height and scrolls inside itself.
- **Order in the panel:** the heading, the buttons, the fields, then the notes. The chosen field is scrolled into view inside the panel by the least movement, so it is never hidden below the fold. Notes are for later, so they come last. The notes labels are muted captions, like the field labels.
- **Notes:** "Where the paper is" and "Where the login is" save on blur or Enter. Under the login box one muted line says: "Say where it is kept, such as your password manager. Never type the password."
- Doubt on a field: the amber "Not sure:" line under that field's value.
- "Show in folder" is a secondary button in the inspector.
- Keyboard: arrow keys or J and K move between pages; Tab moves through the field buttons in order, and Enter or Space chooses one; Escape returns to the results.
- Under 60rem the inspector moves below the page. "Show card details" then leaves the panel and sits above the pages, right under the title.
