# 0036. Reminders in a separate Google calendar, kept by a small script
Date: 2026-12-22 · Status: accepted

## Context
My phone is a Galaxy S24, and on Android nothing I had built rings on the right day by itself. The private feed ([ADR 0034](0034-calendar-feed.md)) needs one more app, which I did not want. The daily note ([ADR 0035](0035-push-reminders.md)) gives a count, and only while the Mac is awake. The phone already has one thing that notifies on time with the Mac off: its own calendar, which follows my Google account.

## Decision
- **One calendar that holds nothing else.** The Mac keeps a calendar called Arca in my Google account equal to the reminders on Coming up. It is separate from my own calendar, so I can hide it or delete it whole.
- **A script in my account, not a Google sign-in on the Mac.** A small Apps Script makes the calendar and changes it. Its only permission covers calendars it made itself, so neither it nor the Mac can read or change anything else in the account.
- **The whole list every time.** The Mac sends every event, and the script adds, changes and removes until the calendar matches. A send that is cut off or repeated needs no repair. It goes within a minute of a change (later while the Mac is filing papers), and once a night to put back what was moved, edited or deleted on a phone. After a failure it waits 5 minutes, 30 minutes, 2 hours, then 6 hours. It waits 6 hours at once when only I can fix the cause. If the list itself cannot be built, nothing is sent and the app says so.
- **One event for each alarm day, at 09:00, with its own alert at that minute.** Google allows an alert at most four weeks before an event, so one event cannot carry 60 and 30-day alerts. The event never relies on the calendar's default alert.
- **Enough words to act on, and no numbers that identify.** The title says what to do and how many days are left. The details say whose paper it is, what kind, from which company, the due date, what to do, where the original is kept and a link that opens the paper in Arca. No other field is read.
- **My typed note loses its numbers.** The place where a paper is kept is free text, so it is the one way a number could get out. The paper's own number, dates, amounts, card codes and any word with four or more digits are taken out before it leaves; "Shelf 2, box 3" stays. The summary page shows a number's last four characters, but here nothing of it is left.
- **Health stays vague.** A check-up says "Health check-up due", the date and the link: no person, hospital, kind of paper or note.
- **A secret guards the script's address.** Apps Script can only be called from the Mac without a Google sign-in if its address is open to anyone, so every request carries a 256-bit secret. The script keeps its hash. The Mac keeps the address and the secret in a file only my user can read, and writes neither to a log. It sends only to `script.google.com` and follows one redirect, to the host where Apps Script leaves its replies.
- **Done stays in Arca.** Marking a reminder done or snoozed there removes its events at the next send. The iPhone keeps the private feed.
- **No button to add one by hand (2026-12-23).** While the calendar is connected, Coming up does not offer "Add to calendar": the event is there already, and a tap would make a second copy that stays after the paper is renewed. The button is also gone while a send fails, because the Mac tries again by itself. It comes back when I disconnect.

## Evidence
- Galaxy S24, 2026-12-22: the script ran in my account with that one permission and made the calendar. A test event with an alert at its own time notified at that minute, with sound.
- A test fills every field of every kind of paper, and the typed note, with an ID number, a card number, an amount and a birth date, and checks that none of them appears in an event.
- A fresh code review found that amounts, birth dates and short ID numbers in the typed note did get through, because I had reused the summary page's mask. That is why the note has a rule of its own.
- The script is tested against stand-ins for Google's services: adding, changing, removing, bringing back a deleted event, putting back one edited on a phone, one event Google refuses, a wrong secret, and a list it should refuse whole.

## Alternatives considered
- **ICSx⁵ and the private feed:** one more app on the phone, which I had already turned down.
- **Google's Calendar API from the Mac:** needs a cloud project and a sign-in token that lasts, for the same result.
- **The Add to Google Calendar button only:** a tap for each paper, and a renewed paper leaves its old event behind.
- **Text messages or a chat bot:** a paid service, or one more company that reads the reminders.

## Consequences
- Google now holds short facts from my papers: names, companies, kinds of paper and dates. My files are already in Drive ([ADR 0002](0002-files-live-in-google-drive.md)), so it could read these there already. The one new thing is the Mac's private network name in each link, which opens nothing outside my own devices. It is off until I connect it.
- Taking numbers out of the typed note works on shapes. Something private written in words, such as a password, would still go, so it does not belong in that note.
- With the Mac off, the events already sent still notify, but nothing new arrives. The alert on the due day itself is sent only after the last early alert has passed, so it needs the Mac to have been on in between.
- Ticking something off in the calendar does nothing in Arca, and an event deleted on the phone comes back the next night.
- The calendar is in my Google account, so someone else at home can no longer add a single reminder to theirs with a tap. An iPhone has the private feed for that.
- Someone with both the address and the secret could rewrite this one calendar. Running `newSecret` in the script shuts them out.
- If the phone also follows the private feed, each reminder shows twice.
