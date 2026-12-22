# 0035. Push reminders: one note a day that never says what
Date: 2026-12-22 · Status: accepted

## Context
The calendar feed (ADR 0034) rings for a date, but only for someone who subscribed. A person who has the app on the Home Screen should get a nudge without setting up a calendar. Both Android and iPhone deliver web push to an installed web app, but the message passes through Google's or Apple's servers and lands on a lock screen, and this app's rule is that no paper's content leaves the Mac.

## Decision
- **One digest a day, a count and nothing else.** From 08:30, or when the Mac next wakes that day, the worker sends one note such as "3 things are due soon." The count is the reminders on the Coming up list that are overdue or due within 7 days. No paper, person or date is named. A day with nothing due sends nothing. Tapping the note opens Coming up, where the detail is, behind the sign-in.
- **Every message is the same size.** The payload is padded to 1,024 bytes before it is encrypted, so the push service cannot tell a busy week from a quiet one by its length. It uses the Declarative Web Push format, which newer iPhones show without running the app's code, and the service worker shows the same note elsewhere.
- **A person turns it on, on their own phone.** The switch sits on Coming up, only in the installed app, because a permission question before a person asks for it gets refused for good. The Mac has no switch: it is where the notes come from.
- **The Mac holds the key.** A P-256 key pair is made on the Mac in a file only its user can read. The Mac sends to the push services of Apple, Google, Mozilla and Microsoft and refuses any other address, so a phone cannot make the Mac call an address of its choice. Redirects are not followed.
- **Never twice a day.** The day is stored before the send. A crash while sending costs that day's note, where the other order could repeat it every few seconds.
- **It stops when the phone is signed out.** Only live sessions get the digest. Signing a device out removes its subscription on the Mac (if that phone signs in again, the app registers it again), and a subscription the push service reports as gone is deleted.

## Evidence
- Tests: the digest never names a paper, skips an empty day and never resends on the same day even when a send crashes; every other address is refused; signing out removes the row.
- **Android (Galaxy S24, 2026-12-22):** installed from Chrome, reminders on, a test note arrived with sound, and a tap opened the installed app on Coming up. Two things were fixed on the way. The first registration with Google's push service took 6 to 31 seconds in Chrome on the Mac, longer than the app waited, so it now waits up to a minute. And a tap brought back a browser tab left open instead of the app. In Brave the notifications were blocked for the site, so there the app says to install from Chrome. The timed morning note has not been seen on the phone; the test note takes the same path.
- **iPhone:** in the iOS 27.3 simulator the subscribe call never settles, so the app stops waiting and says it could not turn reminders on. Delivery on a real iPhone is not verified.

## Alternatives considered
- **Say what is due in the note.** More useful at a glance, but the lock screen would show it to anyone near the phone.
- **One note per reminder.** A family with ten renewals would mute the app in a month.
- **Email or a messaging bot.** Ruled out in ADR 0005: the titles would sit on someone else's server.
- **A native app.** Two store accounts and two builds for one notification.

## Consequences
- The Mac must be awake at some point in the day. With the Mac away all day, no note comes that day; the calendar alarms still ring because they live on the phone.
- The push service learns that this phone gets one message on the days something is due, and when.
- Replacing the key ends every subscription. A phone notices when the app is next opened and turns its switch off; the person turns it on again.
