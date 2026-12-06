# Coming up (overrides MASTER.md where they differ)

**One task:** see what has to be renewed or checked soon, and deal with each one: mark it done, put it off, or put it in the calendar.

- **Order and groups.** Rows run soonest first under plain headings: "Overdue", "This week", then one heading per month ("December", "January 2027") up to the horizon. The year appears only for a month in another year. A group with no rows is not shown. This follows Things 3's Upcoming: the nearest things get the most room.
- **Focal point:** the first row. With anything overdue, the "Overdue" heading and its rows come first, and nothing else on the screen is larger than the screen title.
- **The line under the title** says what the list covers, in `--text-caption`: "6 in the next 60 days, 5 need you now". The first number counts the reminders on screen, not due dates: a renewal due in 61 days whose 60-day reminder starts tomorrow is in it, so it never reads as a contradiction beside "Runs out in 61 days". The second counts those whose reminder date has come (it follows Done and Snooze at once), says "needs" for one, and is left out when it equals the first or is nothing. The sidebar keeps only the second number. The 60 is the horizon setting, and "Change" beside it is a quiet text link that opens the reminder settings: the horizon, and the leads for each kind of reminder.
- **A row** has the due date in a fixed column (`--list-date-width`, tabular figures), then the title ("Renew vehicle insurance policy, Tata AIG"), then the people in `--text-caption`. The status comes with an icon and words (see Status words). Its actions are the ticket's buttons (Done in the brand colour, the others outlined), 32 px tall on a desktop. Above 60rem they sit in three slots, each with its own minimum width (`--action-slot-done`, `--action-slot-snooze`, `--action-slot-calendar`): "Done", "Snooze" and "Add to calendar". A row with no calendar link leaves its slot empty, so Done stays under Done. Under 60rem the actions wrap in a line. The title opens the document in the viewer.
- **Snooze** opens a small menu: "1 week", "1 month" and "Choose a date". The date input accepts tomorrow to the API's furthest date, and a muted caption under it says "Tomorrow to <date>", with "Choose a date in that range." when the chosen date is outside it. A snoozed row leaves the list.
- **Done and Snooze** each leave one line in one reserved slot under the "N to deal with" line (the slot keeps its height when empty, so nothing moves), for 10 seconds: "Marked done: Renew vehicle insurance policy. Undo". Undo clears the row's state. A row never vanishes without that line, the same as filing in the Inbox. A second action replaces the line; its Undo returns when the later one is undone or runs out, and Cmd+Z undoes the latest. The line is a live region, and the focus moves to the next row's title (the previous row's from the last row, the page heading when none is left).
- **"Add to calendar"** is a link to Google Calendar's event page, with the reminder's short title and date and no number in it. It opens in a new tab, and its accessible name says so.
- **A reminder you added yourself** ("Remind me" on a list row) shows the same way, with "Remove" in place of "Done" and "Added by you" in the muted line after the people. Remove is a done mark on the reminder's own key, so Undo clears it and brings back the same row, even after its date has passed.
- **Empty:** one centred sentence with a next step, "Nothing to deal with in the next 60 days. Add your own from the Remind me link on a list."
- **A failed read** keeps the "Change" link, with the sentence the API gave (or "This could not be read.") and Try again.
- **The sidebar entry** reads "Coming up", with a plain-text count beside it when something needs acting on today ("Coming up 2"; its accessible name is "Coming up 2 due now"). It is read again when the tab comes back to the front and just after midnight. The count is the reminders whose reminder date has come (`count_due_now`), not every row in the horizon. With none, there is no number.
- **Keyboard:** arrow keys move through rows; Enter opens the document; D marks the row done; S opens Snooze; Cmd+Z undoes the last Done or Snooze.

## Status words

| Status | Icon (Lucide) | Colour | Words |
|---|---|---|---|
| Expired | `circle-x` | `--color-danger` | What we have: "Expired on 1 Oct 2026". Coming up has the date in its own column, so it says "Expired 9 days ago" ("Was due 9 days ago" for a reminder that falls due or that you added) |
| Running out | `clock` | `--color-text` | "Runs out in 25 days", "Runs out today"; "Due in 5 days" for premium, card payment, checkup and your own reminders |
| Not on file | `circle-dashed` | `--color-text-muted` | "Not on file" |
| Renewed | `refresh-ccw` | `--color-text-muted` | "Renewed": a newer document of the same kind replaces it, so it leaves Needs attention and its reminder stops (D-022) |
| On file | `circle-check` | `--color-text-muted` | "On file" |

On file is a muted tick, not green (Varun, D-021): colour stays only for what needs action, so a healthy row never competes with "Needs attention". Amber is not used here: it keeps meaning doubt only (MASTER, Status). Running out is ordinary information with a date, so it takes ordinary text and the clock carries it. The same table serves What we have.
