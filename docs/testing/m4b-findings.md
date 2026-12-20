# M4b findings: exploratory testers

Task 81, Step 3 (ProjectWork rule 19). Four testers, one at a time, on a fresh copy of the synthetic sample vault served as a phone behind `tailscale serve` would see it (Galaxy S24 on Chromium, iPhone 15 on WebKit) and as the Mac at 1440 px:

| Tester | Knows |
|---|---|
| Claude, with context | the requirements, the case study and the design system |
| Claude, blind | only why the app was built: a family's papers are scattered; one app to find, ask and add them, from the Mac and two phones |
| Antigravity, with context | the same documents, judging the Claude testers' recordings and screenshots |
| Antigravity, blind | only the why, judging the same recordings |

Antigravity cannot drive a browser in a headless run, so it judges recordings instead (Step 2).

Each finding: who found it, the phone, steps, and what was done: fixed (with the commit and test) or kept, with the reason.

## Claude, with context (17 findings)

Full report and recordings stay in the local SDD folder (`explore/report-ctx.md`, `explore/out/ctx-*`). Kinds: broke, confusing, felt wrong.

| Id | Kind | Finding | Cause | Action |
|---|---|---|---|---|
| ctx-1 | broke | Every iPhone upload refused with "Only PDF, JPEG, PNG, or HEIC files can be added"; the file part arrived empty | The test setup, not the app: the harness resent every API request through Playwright's `route.fetch()`, and WebKit drops a multipart body resent that way. With only the sign-in request routed, the same upload answers 201 on both phones; the e2e suite (WebKit) and the iPhone simulator walk add papers too | Not an app fault; harness fixed. A refused paper leaving the phone with one line is by design (scenario 7): a file the Mac refuses can never be sent |
| ctx-2 | confusing | Home with the Mac away: no reach line, five boxes saying "The vault is not answering. Check that it is running." | The reach check runs only when the app opens, on a network change, or every 30 s while away. A Mac that sleeps while the app is open is not noticed; each section shows the API client's own message, written for the Mac | Fix: a failed request asks the reach check at once; the section message on a phone points to the Mac |
| ctx-3 | confusing | "Arca stopped" shows the Mac-asleep wording; the banner takes 12 to 27 s to clear after the Mac is back | Same cause as ctx-2: no new check until the 30 s timer | Fix with ctx-2; re-check sooner while away |
| ctx-4 | confusing | Sign out has no confirmation; with the Mac away it does nothing visible; rows read "Android phone" and "iPhone" | The no-feedback case is real. Signing out needs only the password to undo, and papers waiting already get Send first or Discard (scenario 10). The household has one Android phone and one iPhone, and rows can be renamed; the 48 rows were the tester's own sign-ins | Fix the silent failure; keep the rest |
| ctx-5 | confusing | Zoom buttons sit under the page; Show in folder prints the path instead of copying it; What we have on a phone says it works only on the Mac | Double-tap and pinch are the phone's zoom (viewer tests). Show in folder waits for the Mac's answer before copying, and Safari drops a copy that is not part of the tap | Keep the zoom buttons; fix the copy on phones (copy in the tap, named for what it does); What we have: the Mac-only "Show the PDF" button is hidden on phones, which keep the path |
| ctx-6 | confusing | A question took 12 to 15 s | The run overlapped the full Python suite and Playwright on the same Mac | To be timed again on a quiet Mac |
| ctx-7 | confusing | The card dialog on a phone says "read on this Mac" and asks for the master password with no reason | Copy written for the Mac | Fix the copy |
| ctx-8 | confusing | Inbox says "4 need a look" and shows one question card | Under check | |
| ctx-9 | confusing | Session ended while a paper waited: "Mac asleep" stayed, no sign-in until a reload | Same cause as ctx-2 (the tester waited 25 s, under the 30 s timer) | Fix with ctx-2 |
| ctx-10 | felt wrong | Two photos picked: the second thumbnail is cut off and its remove button is hidden | The strip shares the row with the count and Send at phone width | Fix |
| ctx-11 | felt wrong | Names and questions cut off in rows on the Galaxy S24 | Single-line rows at 360 px | Under check: the question is the action and should not be cut |
| ctx-12 | felt wrong | Area filter rows: a label scrolls away with its chips ("n" for When) | The label sits inside the sideways scroller | Fix: the label stays put |
| ctx-13 | felt wrong | WebKit logs a style-src CSP refusal on every page | The test setup: Playwright injects a style for each screenshot, which the app's `style-src 'self'` refuses. Without a screenshot, no refusal | Not an app fault |
| ctx-14 | felt wrong | Landscape on the Galaxy S24 leaves little room | Nothing breaks or overflows; the app is used upright | Kept |
| ctx-15 | felt wrong | Refusal lines run the file name into the message | Under check | |
| ctx-16 | felt wrong | Reminder times dialog: number boxes without a visible label; Remove is a small link | Under check | |
| ctx-17 | felt wrong | "Needs your answer" uses a clock icon like "Reading" | Under check | |

## Claude, blind (13 findings)

Report and recordings: `explore/report-blind.md`, `explore/out/blind-*` (local). This tester knew only why Arca was built.

| Id | Kind | Finding | Cause | Action |
|---|---|---|---|---|
| blind-1 | confusing | Three different photos picked together became one paper of three pages, with nothing asked | By design, photos picked together are the pages of one paper; nothing on the picker says so before picking, and the tray hides all but the first page (ctx-10) | Fix: the picker row says it adds the pages of one paper, and every page in the tray shows with its remove button. Splitting one pick into several papers is new scope: kept |
| blind-2 | confusing | Search says "No direct answer" above the right paper; the answer for "passport" does not say whose; a date on a card has no label | Search answers come from M2 and M3, not this milestone | Under check: which of these are cheap and safe to fix now |
| blind-3 | confusing | Home and Menu count 13 questions, the Inbox says "Read 1 of 1. 1 needs a look"; Skip gives no sign; an old "Filed in" line stays | Same root as ctx-8: the Inbox line counts today's reading, the badges count every open question | Fix: the Inbox says how many questions are open; Skip says it skipped; the old line clears |
| blind-4 | confusing | Papers stayed on "Reading" for 25 s; a new browser showed an empty Recent | Reading a photo on the Mac's own model takes that long. Recent lists what this phone added, and each test browser is a new phone | Under check: a line on how long reading takes |
| blind-5 | felt wrong | Search kept two identical "vault is not answering" boxes after the Mac came back | Same cause as ctx-2: nothing refetches when the reach check turns good | Fix with ctx-2 |
| blind-6 | felt wrong | Warranty parts shows raw JSON | A list field drawn as text | Fix |
| blind-7 | felt wrong | The tray cuts off the second thumbnail | Same as ctx-10 | Fix with ctx-10 |
| blind-8 | confusing | Card sheet: an old error stays after choosing photos; "There is no secrets file yet" says nothing about where to make one | | Fix: the error clears on a new choice; the message says where the secrets file is set up |
| blind-9 | felt wrong | Coming up on the Galaxy S24: an empty band under Change | Under check | |
| blind-10 | felt wrong | Home rows cut off; the person circles have no names and two read "K" | Same as ctx-11 | Under check |
| blind-11 | confusing | On a paper, the pin icons and the two note boxes give no hint of what they do or whether they save | Under check | |
| blind-12 | felt wrong | In an answer, "I found the file but not that detail on it." runs into "Showing" | Missing gap | Fix |
| blind-13 | felt wrong | Refusal lines run the file name into the message; a second refusal replaces the first | Same as ctx-15 | Fix |
