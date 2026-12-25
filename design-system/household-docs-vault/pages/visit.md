# Checking a visit (overrides MASTER.md where they differ)

**One task:** settle what the recording says against what the prescription prints, one row at a time, and save the note.

- **The page is the note**, in the order it prints: medicines, tests, next visit, why the visit and what was found. One column, at most 48rem wide, on the canvas; each part is a sheet with hairline rows, as on Home. No boxes inside a sheet.
- **Focal point:** the open row. Every other row is one line of at least 44 px: the medicine on the left (`--text-md`, strong), what is settled or asked on the right (`--text-sm`). Open is amber ink with the warning icon and a short question; settled is the done ink with a tick and the fact; a row that needs nothing is muted text with no icon. Icon and words, never the colour alone.
- **One row is open at a time.** An answer closes it and opens the next that is asked. The list stays in sight, so a stop and what replaces it are read together: the second of two rows that belong together has a small tree line before its name.
- **Both sources in the open row:** the strip of the prescription's own page beside a play button with the heard words. On a phone they stand under each other. The strip is cut at the ends of the printed row, because at the page's full width a printed line is 5 px high on a phone; cut like that it is about 14. A printed letter is never smaller than 12 px high: a longer row scrolls sideways from the name. It stays light in dark mode, as the page does.
- **A row never says more than is known.** Open with a stop, it is named with the strength as heard, or the name alone; open with two strengths, both ("Telma, 40 mg or 80?"); answered "stopped", "mentioned", "ask" or "not a medicine", it shows no strength that was not answered.
- **Where two strengths are offered,** "printed" or "heard" stands under each in small muted text, and is part of the button's name.
- **A stop on a row with two names asks which.** "The name is wrong" shows only beside a stop, and its form is headed "Which one was stopped?".
- **A button says the fact it puts in the note** ("Telma 40 mg", "Stopped"). No row has "Yes", "Correct" or "Confirm", and nothing is chosen beforehand. The facts are strong, the other answers regular; on a phone two in a row, "Not sure, ask the doctor" over the whole width. None is the primary green: the screen has one primary button, "Save the note".
- **Reason and findings are ticked in.** Unticked is left out.
- **The end says what is left** ("4 answers left: Telma (2), Glycomet, the tests") beside the disabled button. A count in words that adds up, no bar and no percentage. A day nobody confirmed reads "Arrived 20 November 2026".
- **A slip is not taken.** For half a second after the page has moved something by itself (a row opened or closed, a form opened, a message brought into view), nothing that answers, ticks, saves or opens takes a tap; a row the person opened is free at once, and playing is always free. The second click of a double click does nothing. Enter sends nothing from a form with two answers.
- **Nothing is taken while the note is saved** or heard again, or while the prescription or the day changes.
- **A form keeps what is in it.** A second tap on its button changes nothing, emptying a field does not close it, and only what differs from what it filled in counts as typed. The button whose form is open looks chosen.
- **A sentence is said only when it is true of the row.** "Two names" needs two names ("The name may be longer than what Arca wrote." otherwise), "different strengths" needs two that differ.
- **Nothing disappears without a word.** An answer or a typed name whose row is gone is said at the top of the medicines, with "Look again"; Save waits for it. Save opens a form that still holds text, brings it into view, puts the focus in its field and says under it that it was not used. An answer that was not saved is brought into view and read out, and beside Save it says to look at it first. Signing out clears drafts. While the prescription or the day changes, the head says "Saving." and the rows take no answer.
- **Sound follows its row.** Opening another row, shutting a list or leaving the page stops it.
- **A refused save** carries the caution sign. A printed name that could not be read says so on the closed row, with the caution sign and no question.
- **Motion:** a row opens as a Home ticket does (`--dur-short`), nothing else moves. None under reduced motion.
- **Keyboard:** Tab goes through the rows; Enter or Space opens one; after an answer the focus is on the next open row's line, and after the last on "Save the note".
- **The saved note is a note.** A saved row shows its name, its fact and its timing; what was heard stands behind "In the recording" with the number of lines, folded.
- **After Save, or another prescription, the page is at its top** with the focus on the heading.
- **A strip shows its own row only.** The link round it is a thumb high; the space above and below is empty.
- **A line kept for an answer is called by its medicine.** The earlier answer is said as "Your earlier answer: Stopped.", with "for <name>" only where neither the row nor the answer names that medicine.
- **A second printed strength is said as such:** "The prescription also prints another strength of this medicine.", and only where the paper has a row with it.
