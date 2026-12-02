# 0023. Reminders are worked out from the stored dates, and only their state is stored
Date: 2026-12-01 · Status: accepted

## Context
A policy, a passport or a warranty has a date on it, and I want to hear about it before it passes. The easy build is a table of reminder rows made when a document is filed. But a document can be corrected, undone, refiled or replaced by a renewal, and I can change how early I want to be told. Every one of those would leave stored rows that disagree with the documents.

## Decision
**Worked out when read.** `reminders/rules.py` holds ten rules (policy renewal, premium due, warranty end, extended warranty and AMC end, passport, licence and RC and PUC, rent agreement, card expiry, card payment due, next checkup). `compute` walks the filed documents, reads each rule's date from the stored fields and returns the reminders that are due to show now. Nothing about a reminder is written when a document is filed.

**What is stored is only what I did.** A table holds a reminder's state (done, or snoozed until a day) and the custom reminders I made with Remind me. Lead times and the horizon are settings. Everything else comes from the documents, so a corrected date, an undone filing or a changed lead moves the list on the next read.

**The key.** A reminder is identified by `<document id>:<rule>:<part>:<due date>`, so one document gets one reminder per rule, per part (a warranty has one per part) and per due date. A renewal brings a new due date and so a new reminder, and a done mark on last year's does not hide it. A custom reminder is `<document id>:custom::<due date>:c<id>`.

**Fire dates come from leads.** Each rule has default leads (for example 60, 30 and 7 days before a policy renews, 9 months for a passport). A lead in months is counted back from the due date and clamped to the end of the month. A reminder is listed when one of its leads has been reached, or when its next lead falls inside the horizon: a window, 60 days by default and between 7 and 365, that I can change on Coming up. It is dated by the latest lead already reached, else by the next one. A reminder whose due date is more than 30 days past is dropped, except one I snoozed, which comes back after its snooze whatever its due date.

**Bills are due dates, not expiry dates (D-022).** Only types whose date means "stops being valid" can run out or expire. A utility bill's date is a detail on an "On file" row, so ten paid bills do not give ten Expired rows.

**Calendar links.** A link goes only to Google Calendar's create-event address and carries a short title: the verb, the type and the place field ("Renew vehicle insurance policy, Tata AIG"), clipped to 60 characters at a word. It carries no identifier, amount or date of birth, and any run of four or more digits is dropped, including one split by spaces or dashes. I open the link myself; the app calls nothing.

**Remind me is idempotent.** Asking twice for the same document and date makes one reminder, decided inside one database transaction, so a double click or two tabs cannot make two.

## Alternatives considered
- **Stored reminder rows made at filing.** Faster to read, but a second copy of the dates that I would have to keep in step through every correction, undo and renewal.
- **Push notifications now.** They need the phone app and the sign-in, which are M4b. Coming up and the calendar link work with nothing leaving the Mac.
- **Writing the event into my calendar through Google's API.** It would need a Google sign-in and send titles to a third party. A link I open myself needs neither.

## Consequences
Reading the list does a pass over the filed documents with a reminder rule, which is cheap at household size. A reminder cannot outlive its document. A snoozed reminder with no end day stays hidden until I clear it.
