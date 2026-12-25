# Checking a visit (overrides MASTER.md where they differ)

**One task:** settle what the recording says against what the prescription prints, one row at a time, and save the note.

- **The page is the note**, in the order it prints: medicines, tests, next visit, why the visit and what was found. One column, at most 48rem wide, on the canvas; each part is a sheet with hairline rows, as on Home. No boxes inside a sheet.
- **Focal point:** the open row. Every other row is one line of at least 44 px: the medicine on the left (`--text-md`, strong), what is settled or asked on the right (`--text-sm`). Open is amber ink with the warning icon and a short question; settled is the done ink with a tick and the fact; a row that needs nothing is muted text with no icon. Icon and words, never the colour alone.
- **One row is open at a time.** An answer closes it and opens the next that is asked. The list stays in sight, so a stop and what replaces it are read together: the second of two rows that belong together has a small tree line before its name.
- **Both sources in the open row:** the strip of the prescription's own page beside a play button with the heard words. On a phone they stand under each other. The strip is cut at the ends of the printed row, because at the page's full width a printed line is 5 px high on a phone; cut like that it is about 14. A printed letter is never smaller than 12 px high: a longer row scrolls sideways from the name. It stays light in dark mode, as the page does.
- **A button says the fact it puts in the note** ("Telma 40 mg", "Stopped"). No row has "Yes", "Correct" or "Confirm", and nothing is chosen beforehand. The facts are strong, the other answers regular; on a phone two in a row, "Not sure, ask the doctor" over the whole width. None is the primary green: the screen has one primary button, "Save the note".
- **Reason and findings are ticked in.** Unticked is left out.
- **The end says what is left** ("3 answers left: Telma, Glycomet, the tests") beside the disabled button. A count in words, no bar and no percentage.
- **Motion:** a row opens as a Home ticket does (`--dur-short`), nothing else moves. None under reduced motion.
- **Keyboard:** Tab goes through the rows; Enter or Space opens one; after an answer the focus is on the next open row's line, and after the last on "Save the note".
