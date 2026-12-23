# 0034. Calendar feed: a private link per device, with the alarms in the feed
Date: 2026-12-19 · Status: accepted for the iPhone (alarm checked in the simulator); since 2026-12-23 an Android phone is offered no link, see [ADR 0036](0036-reminders-in-a-google-calendar.md)

## Context
M4a gave each reminder an "Add to Google Calendar" button (D-035), which needs a tap per paper and leaves a copy in Google; email was ruled out in ADR 0005. A phone's own calendar app can subscribe to an `.ics` address and refresh it by itself, but a calendar app fetches that address with no browser cookie, so the app's sign-in cannot protect it. The feed also lands on a lock screen, so what it says has to be as careful as a notification.

## Decision
- **A private link per device, bound to its Tailscale login.** The phone that wants the feed makes the link on Signed-in devices. The token is 256 random bits; the Mac stores only its SHA-256. `/cal/{token}.ics` lives outside `/v1` and answers only requests that arrive over the tailnet with the Tailscale login the link was made under. Every failure (unknown token, cancelled link, another login, the Mac itself) is the same 404 for GET and HEAD, so the address gives nothing away. The full address is shown once, on the phone that made it. The Mac makes no links (409): it is where reminders come from.
- **Links outlive the 30-day sign-in.** A calendar subscription should keep working after the phone signs in again, so links stay live and are listed under "Calendar links from earlier sign-ins", where they can be cancelled. Signing a device out is different: it cancels that device's links at once.
- **What the feed carries.** One all-day event per renewal or expiry due in the next year, from the calendar rules and custom reminders; overdue, done and snoozed reminders are left out. Titles go through the calendar title rule: short, no identifiers, no amounts, no run of four or more digits (commas between digits count). A reminder a person typed keeps their own words, minus such runs. UIDs are hashed from the reminder key, so an event keeps its identity across refreshes. A 12-hour refresh hint.
- **The alarms are in the feed.** One `VALARM` at 09:00 on each lead day still ahead, or on the due day once the leads have passed, so a policy with 60, 30 and 7-day leads rings three times, not once.
- **An alarm test link.** A one-event feed (calendar "Arca alarm test", event 30 minutes after it is made, alarm 15 minutes before) tells a person within 15 minutes whether their phone keeps the feed's alarm.
- **Subscribing.** The address box has an "Add to Calendar" button on Apple devices (`webcal:`, which opens Calendar's own subscribe screen with the address filled in). Other browsers keep only Copy. On Apple devices the box also says to turn off Remove Alerts. An Android phone is offered no link, because no calendar there follows one without another app. A link it made before can still be cancelled.

## Evidence
- **iPhone (iOS 27.3 simulator, synthetic feed, 2026-12-19):** iOS subscribes with Remove Alerts on, hidden under Subscription Details. With it on, the alarm was stored as a default alarm with no time and nothing rang; turning it off on an existing subscription did not bring the alarm back. Subscribed again with it off, the feed's own 15-minute alarm was stored, fired at 12:03:31 and showed the banner "Arca alarm test, Today at 12:18 PM, in 15m".
- **Android (Galaxy S24): not checked.** I made an alarm test link on my phone without ICSx⁵ installed and nothing rang, as expected: Samsung Calendar has no option to follow a link, and Google Calendar follows only public ones. I chose not to add another app to the phone, so whether ICSx⁵ keeps the feed's own alarm time is not known.
- **Live feed on the sample copy over the tailnet (2026-12-18):** 10 events, 23 alarms, every line folded and CRLF, a cancelled link 404.

## Alternatives considered
- **A feed password** (D-035 as first written): works in ICSx⁵, but the iPhone's subscribed calendars may keep asking for it.
- **A password on Android and a link on the iPhone:** two ways to build and test for one feature.
- **The Google Calendar button only:** nothing to build, but a tap per paper and the titles live in Google.
- **No alarms in the feed, relying on the phone's default alert:** iOS applies a default alert only if the person set one, and a renewal with three leads needs three alarms at set times.

## Consequences
- On an iPhone the reminders ring only if Remove Alerts is off; the app says so in the address box, and the setup notes give the taps.
- Anyone with both the address and that Tailscale login can read the reminders' short titles and dates. The box says so, and the link can be cancelled from any signed-in device.
- A cancelled link stops at the phone's next refresh (up to 12 hours), and the calendar keeps showing the last events until then.
- On Android the feed needs one more app. I decided against adding it, so on Android the reminders come from the daily note ([ADR 0035](0035-push-reminders.md)) and the "Add to Google Calendar" button. Since then the Mac can also keep a separate Google calendar up to date, which needs no extra app ([ADR 0036](0036-reminders-in-a-google-calendar.md)).
