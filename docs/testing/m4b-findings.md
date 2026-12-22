# M4b findings: exploratory testers

Task 81, Step 3. Four testers, one at a time, on a fresh copy of the synthetic sample vault served as a phone behind `tailscale serve` would see it (Galaxy S24 on Chromium, iPhone 15 on WebKit) and as the Mac at 1440 px:

| Who | Knows |
|---|---|
| Tester 1 (`ctx`) | the requirements, the case study and the design system |
| Tester 2, blind (`blind`) | only why the app was built: a family's papers are scattered; one app to find, ask and add them, from the Mac and two phones |
| Judge 1 (`agy-ctx`) | the same documents as tester 1 |
| Judge 2, blind (`agy-blind`) | the same as tester 2 |

All four are automated. The testers drove the app themselves; the judges watched the testers' recordings and screenshots.

Kinds: broke, confusing, felt wrong. A fix names its commit and, in brackets, its test. Reports and recordings stay in the local SDD folder.

## Tester 1, with context (17 findings)

| Id | Kind | Finding | Outcome |
|---|---|---|---|
| ctx-1 | broke | Every iPhone upload refused | Not an app fault: the test harness resent uploads in a way WebKit empties. Harness fixed; the same upload answers 201 on both phones, and the WebKit e2e suite and the iPhone simulator walk add papers too |
| ctx-2 | confusing | Home with the Mac away: no reach line, five boxes about the vault | Fixed (066eca1): a request with no answer asks the reach check at once, and the message on a phone points to the Mac (`client.test.ts`, `useReach.test.tsx`) |
| ctx-3 | confusing | "Arca stopped" shows the Mac-asleep words; the line is slow to clear | Fixed (066eca1): the check runs every 10 s while the Mac is away, was 30 s |
| ctx-4 | confusing | Sign out asks nothing, does nothing with the Mac away; rows share a name | Fixed (ee5ecdd): a failed sign-out says so beside its button (`Devices.test.tsx`). Kept: no confirmation, since only the password is needed to undo it and waiting papers already get Send first or Discard; rows can be renamed |
| ctx-5 | confusing | Show in folder prints the path; What we have on a phone works only on the Mac; zoom buttons sit under the page | Fixed (2288738): on a phone the button is Copy Drive path and copies inside the tap (`useReveal.test.ts`), and the Mac-only button is hidden. Kept: the zoom buttons, because pinch and double tap are the phone's zoom |
| ctx-6 | confusing | A question took 12 to 15 s | Not an app fault: the Mac was running two test suites at once. Timed again on 22 December: 2.1 to 2.6 s for four questions |
| ctx-7 | confusing | The card sheet says "this Mac" on a phone and asks for the master password with no reason | Fixed (ee5ecdd): it says which Mac and what the password opens (`CardUpload.test.tsx`) |
| ctx-8 | confusing | Inbox says "4 need a look" and shows one question | Fixed (223ea44): "Paper 2 of 13" over the question (`NeedsALook.test.tsx`) |
| ctx-9 | confusing | The session ended while a paper waited; no sign-in until a reload | Fixed (066eca1): same cause as ctx-2 |
| ctx-10 | felt wrong | Two photos picked: the second page is cut off | Fixed (ee5ecdd): the pages wrap, each with its remove button, and Send is brought into view (113524a, `AddPage.test.tsx`) |
| ctx-11 | felt wrong | Names and questions cut off on the Galaxy S24 | Fixed (223ea44): a ticket's title and its question take two lines before they are cut |
| ctx-12 | felt wrong | A filter's label scrolls away with its chips | Fixed (223ea44): the label stays and only the chips move (`area.css.test.ts`) |
| ctx-13 | felt wrong | WebKit logs a style refusal on every page | Not an app fault: Playwright injects a style for each screenshot, which the app's policy refuses. Without a screenshot there is none |
| ctx-14 | felt wrong | Landscape on the Galaxy S24 leaves little room | Kept: nothing breaks or overflows, and the app is used upright |
| ctx-15 | felt wrong | Refusal lines run the file name into the message | Fixed (ee5ecdd): "notes.txt: Arca can add photos and PDFs." (`AddPage.test.tsx`) |
| ctx-16 | felt wrong | Reminder times: number boxes with no visible label; Remove is a small link | Fixed (223ea44): Remove and Add a reminder are buttons. Kept: the boxes, which read as a sentence under their heading ("60 days before") and are named for a screen reader |
| ctx-17 | felt wrong | "Needs your answer" has the clock icon of "Reading" | Fixed (223ea44): it has the question icon |

## Tester 2, blind (13 findings)

| Id | Kind | Finding | Outcome |
|---|---|---|---|
| blind-1 | confusing | Three photos picked together became one paper, with nothing asked | Fixed (ee5ecdd): the row says "Every page of one paper" and the tray shows every page. Kept: splitting one pick into several papers, which is new scope |
| blind-2 | confusing | "No direct answer" above the right paper; an answer does not say whose it is; a date in a row has no label | Fixed (223ea44): an answer names the paper and the person (`parts.test.tsx`); 113524a: the policy question is answered. Kept: bare values in a row: a row is for spotting the paper, which names each value |
| blind-3 | confusing | Home counts 13 questions and the Inbox 1; Skip gives no sign | Fixed (223ea44): "Paper 1 of 13" changes with Skip; the line about today's reading says papers. Kept: the "Filed in" line stays 10 s because it holds Undo |
| blind-4 | confusing | Papers stay on Reading with no sign of how long; a new browser has an empty Recent | Fixed (ee5ecdd): "A photo can take a minute or two.". Kept: Recent lists what this phone added, and each test browser is a new phone |
| blind-5 | felt wrong | Two identical errors stay after the Mac is back | Fixed (066eca1): what failed is read again when the Mac is back (`macBack.test.tsx`) |
| blind-6 | felt wrong | Warranty parts show stored data | Fixed (223ea44): "Compressor: 10 years" (`format.test.ts`) |
| blind-7 | felt wrong | The tray cuts off the second page | Same as ctx-10 |
| blind-8 | confusing | Card sheet: an old error stays; no word on where the secrets file is made | Fixed (ee5ecdd): a new choice clears the error, and the message says where to make the file (`test_reveal_api.py`) |
| blind-9 | felt wrong | An empty band under Change on Coming up | Kept: the band is held for the line that comes after Done or Undo, so the list does not jump under a finger |
| blind-10 | felt wrong | Home rows cut off; two person circles read K | Fixed (223ea44): see ctx-11; two people with one initial get two letters, Ka and Ki (`personColour.test.ts`) |
| blind-11 | confusing | On a paper, the pins and the two note boxes do not say what they do | Fixed in this change: one line says what the pin shows (`PageViewer.test.tsx`), and 223ea44 says each box saves by itself |
| blind-12 | felt wrong | "not that detail on it" runs into "Showing" | Fixed (223ea44): a gap between them |
| blind-13 | felt wrong | Refusal lines run together; a second refusal replaces the first | Same as ctx-15. Kept: the line belongs to the last pick |

## Judge 1, with context (18 findings)

The recordings were made before any fix.

| Id | Kind | Finding | Outcome |
|---|---|---|---|
| agy-ctx-1 | broke | The reach line pushes the paper just sent under the bottom bar and wraps Try again | Fixed (ee5ecdd): Try again stays at the end of the line, and the paper is scrolled into view (`AddPage.test.tsx`) |
| agy-ctx-2 | confusing | Cancel, ICSx⁵ and the alarm test link are not explained | Fixed (ee5ecdd): Cancel link, and a line on each (`Devices.test.tsx`) |
| agy-ctx-3 | confusing | Four menus sit between an answer and its page | Fixed (223ea44): the sentence comes after the page (`parts.test.tsx`) |
| agy-ctx-4 | confusing | "Vehicle policy" is read as the area vehicle, and a service record ranks first | Fixed (113524a): a policy's own name beats half of it read as an area (`test_query.py`). Replaying the recorded search set gives the same scores on val and test |
| agy-ctx-5 | confusing | A name nobody has still lists files | Kept: the app says nobody has that name and gives no answer; the files are headed "The closest files" and help when a name is misspelt |
| agy-ctx-6 | confusing | Birth and marriage certificate numbers are not masked | Kept: the mask covers the five ID papers of the requirements (Aadhaar, PAN, passport, voter ID, driving licence). Adding certificates is a product decision, open |
| agy-ctx-7 | confusing | Home's loading words sit on the photo | Fixed (223ea44): they have a solid sheet |
| agy-ctx-8 | felt wrong | Home's counts are blank for a moment | Kept: the counts arrive with the total. The number font stays blank for up to a tenth of a second on a first open, so that text never shifts (read from the code, not measured) |
| agy-ctx-9 | felt wrong | Undo, Add a reminder and the earlier steps are underlined | Fixed (223ea44): Undo, Remove and Add a reminder are buttons. Kept: the earlier steps toggle, which opens text in place |
| agy-ctx-10 | confusing | iPhone: Snooze until opens on today's date | Kept: the box is empty in the code and only a date from tomorrow is accepted; WebKit draws today in an empty date box. To be looked at on the real phone |
| agy-ctx-11 | felt wrong | The status in Recent wraps on some rows only; duplicates look alike | Fixed (ee5ecdd): the status always has its own line on a phone. Kept: the Mac finds an exact copy when it files |
| agy-ctx-12 | felt wrong | "passport for everyone that are dated" | Fixed (113524a): kinds read in the plural (`test_sentence.py`) |
| agy-ctx-13 | felt wrong | "Read 1 of 1. 1 needs a look" reads as 1.1 | Fixed (223ea44): "Read 1 of 1 paper. 1 needs a look." (`Progress.test.tsx`) |
| agy-ctx-14 | felt wrong | A person's dot beside "in 4 days" can read as a status | Kept: the words carry the status, and four names would push the title off a phone's line. The names are there for a screen reader and when the ticket opens |
| agy-ctx-15 | felt wrong | iPhone landscape: the reminder sheet and Add need a scroll | Kept, as ctx-14 |
| agy-ctx-16 | felt wrong | Who hides Home off the edge | Fixed (223ea44): Who wraps, so everyone shows |
| agy-ctx-17 | felt wrong | The master password is emptied after a refusal | Kept: it is dropped as it is sent, whatever the answer |
| agy-ctx-18 | felt wrong | The card-away line has no icon | Fixed (ee5ecdd): it has one |

## Judge 2, blind (20 findings)

| Id | Kind | Finding | Outcome |
|---|---|---|---|
| agy-blind-1 | broke | Show in folder copies a path and can fail | Same as ctx-5 |
| agy-blind-2 | confusing | "Vehicle policy" is read as vehicle | Same as agy-ctx-4 |
| agy-blind-3 | confusing | No Mac-asleep line until a paper is sent | Same as ctx-2 |
| agy-blind-4 | confusing | A session that ends drops the person on Sign in with no reason | Fixed (ee5ecdd): "Your sign-in ended." (`SignIn.test.tsx`) |
| agy-blind-5 | confusing | Calendar link words | Same as agy-ctx-2 |
| agy-blind-6 | felt wrong | The paper just sent is behind the bottom bar | Same as agy-ctx-1 |
| agy-blind-7 | felt wrong | Recent is cut by the bottom bar | Kept: the page scrolls under the bar; the paper just sent is brought into view |
| agy-blind-8 | felt wrong | iPhone: Snooze until shows a US date | Same as agy-ctx-10. The phone's own region sets the order |
| agy-blind-9 | confusing | Menus split an answer from its paper | Same as agy-ctx-3 |
| agy-blind-10 | felt wrong | The sentence's grammar | Same as agy-ctx-12 |
| agy-blind-11 | confusing | Nonsense words are read as a name | Same as agy-ctx-5 |
| agy-blind-12 | confusing | Card sheet: no preview, no show button for the password, Recent's words on the card tab | Kept: a card photo is not drawn back on screen, and choosing again replaces it; the master password is never shown; Recent is the same list on both tabs |
| agy-blind-13 | felt wrong | Who cuts off Suresh | Same as agy-ctx-16 |
| agy-blind-14 | confusing | Devices with one name cannot be told apart | Fixed (223ea44): "Last used today, 10:43 am" (`Devices.test.tsx`) |
| agy-blind-15 | felt wrong | The same file can be sent twice | Kept: the Mac catches an exact copy when it files, so nothing is filed twice |
| agy-blind-16 | felt wrong | The Reading status is not aligned | Same as agy-ctx-11 |
| agy-blind-17 | felt wrong | The clear button in Search hides on the Galaxy S24 | Kept: it is the browser's own control and is there while typing |
| agy-blind-18 | felt wrong | Home's loading words and blank counts | Same as agy-ctx-7 and agy-ctx-8 |
| agy-blind-19 | felt wrong | Landscape needs a scroll | Kept, as ctx-14 |
| agy-blind-20 | felt wrong | Small copy: "Not sure: a value that is needed", bare amounts in rows | Fixed in this change: the question already names the value, so the line is gone (`NeedsALook.test.tsx`). Bare amounts: kept, as blind-2 |
