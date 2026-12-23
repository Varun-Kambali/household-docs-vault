# M4c findings: exploratory testers

Household and corrections, used the way a family would on a fresh copy of the synthetic sample vault. It was served as a phone behind `tailscale serve` would see it (Galaxy S24 on Chromium, iPhone 15 on WebKit), with a short pass on the Mac at 1440 px:

| Who | Knows |
|---|---|
| Tester 1 (`ctx`) | the requirements, the scenario list and the design system |
| Tester 2, blind (`blind`) | only why the app was built: a family's papers are scattered; one app to find, ask and add them, from the Mac and two phones |
| Judge 1 (`agy-ctx`) | the requirements and the design rationale |
| Judge 2, blind (`agy-blind`) | the same as tester 2 |
| Judge 3, blind (`agy-own`) | the same as tester 2; it watched the ownership rules |

All five are automated. The testers drove the app themselves; the first two judges watched recordings of both testers and of the walk made after the fixes, the third the walks of the ownership rules.

Kinds: broke, confusing, felt wrong. A fix names its commit and, in brackets, its test. Reports and recordings stay in the local SDD folder.

## Tester 1, with context (15 findings)

| Id | Kind | Finding | Outcome |
|---|---|---|---|
| ctx-1 | broke | "last utility bill" and "last electricity bill" give no answer | Fixed (7deaf23, 54751d7): a kind is read by every name the app prints for it, and words that only name the kind are not looked for on the paper (`test_every_kind_is_read_by_the_names_the_app_gives_it`, `test_the_words_of_the_kind_itself_are_not_looked_for_on_the_paper`). Kept: "last electricity bill" answers "Not sure which is the newest" when a bill's date cannot be found on its page. It now says so in those words (f23e111), and puts the likeliest bill first |
| ctx-2 | broke | "last passport" says no one called last is in the household | Fixed (7deaf23): the word for the newest, and the name of a kind, are never a person (`test_the_last_the_model_took_for_a_name_is_no_person`) |
| ctx-3 | confusing | A paper waiting on the phone cannot be taken back | Fixed (f23e111): every waiting paper has Discard, and one that had already gone to the Mac is said to be not discarded (`PaperList.test.tsx`) |
| ctx-4 | confusing | Discarded on both phones: the second phone's refusal sits on the next paper | Fixed (f23e111): it is said above the next question, with the name of the paper it is about (`NeedsALook.test.tsx`) |
| ctx-5 | confusing | Arca stopped: "Something went wrong", and it stays | Fixed (f23e111): "Arca is not running on the Mac. Nothing was changed." (`client.test.ts`) |
| ctx-6 | felt wrong | At 200% text the names run out of the card | Fixed (b67a6d2): a long name takes a second line inside the card. Measured on both phones |
| ctx-7 | felt wrong | Nine people's dots leave no room for a title | Fixed (f23e111): three dots and a count, with every name read out (`Person.test.tsx`) |
| ctx-8 | confusing | After Undo the only button says Retry | Fixed (b67a6d2): "File it again" (`Activity.test.tsx`) |
| ctx-9 | confusing | A rename drops "Mrs Kavita Rao" from the other names | Fixed (b67a6d2): every name that was typed is kept (`test_every_other_name_that_was_typed_is_kept`). Kept: the old name is added with a tap, because a corrected spelling should not stay |
| ctx-10 | felt wrong | Removing someone with papers asks for the password twice | Kept: they are two changes, the papers move in between, and the second cannot be taken back |
| ctx-11 | felt wrong | Two wordings when something is discarded | Kept: both are true. A paper in Drive stays in its trash for 30 days; one sent from the app has no copy there |
| ctx-12 | felt wrong | An empty label after a change of kind | Fixed (f23e111): an empty list is left out like an empty word (`PageViewer.test.tsx`) |
| ctx-13 | felt wrong | "renewals" lists the right papers and says the word was not read | Fixed (7deaf23) (`test_a_noun_for_a_kind_of_date_is_no_date_left_unread`). "upcoming renewals" still says it of "upcoming" |
| ctx-14 | felt wrong | "Waiting since" starts again when a person is added | Fixed (6db49f1): it is the time the question was first asked (`test_a_question_keeps_the_time_it_was_asked_when_the_family_changes`) |
| ctx-15 | felt wrong | "A/B: .." is accepted as a name | Kept: the name is shown as typed, and its folder leaves out what a folder cannot have |

## Tester 2, blind (12 findings)

| Id | Kind | Finding | Outcome |
|---|---|---|---|
| blind-1 | broke | "last payslip" says no one called last is in the household | Same as ctx-2 |
| blind-2 | broke | Answer on Home opens the first question, not the one tapped | Fixed (b67a6d2): it opens its own (`HomePage.test.tsx`) |
| blind-3 | broke | A rename drops one of the other names | Same as ctx-9 |
| blind-4 | confusing | A new kind also changes whose paper it is | Fixed (b67a6d2): a line under "Whose is it?" says whose it was and where it goes now (`ChangePaper.test.tsx`). Kept: a purchase belongs to Home |
| blind-5 | confusing | The menu and Household count differently | Fixed (b67a6d2): Household says why (`HouseholdPage.test.tsx`). Kept: the menu counts every paper that names someone, Household only the ones in their folder, which are the ones a rename or a removal moves |
| blind-6 | confusing | Undo on a card seems to do nothing | Fixed (b67a6d2): the answer comes in the row that was tapped and says where to unlock (`Activity.test.tsx`, `test_cards.py`) |
| blind-7 | confusing | After Undo it is unclear what happened | Fixed (b67a6d2): the row says it is undone and where the paper is now, and the new row has "File it again" (`Activity.test.tsx`) |
| blind-8 | felt wrong | An odometer reading is shown in rupees | Fixed (b67a6d2): a count is a kind of its own, on the page, in answers and in What we have. The number of visits on a maintenance contract had the same fault (`test_a_count_is_never_written_as_money`, `format.test.ts`) |
| blind-9 | felt wrong | "Rao family" goes when one person is renamed | Kept: the family is named only when everyone has the surname; naming it by the most common one would be a guess |
| blind-10 | felt wrong | Nothing says the papers have moved before a removal | Fixed (b67a6d2): "3 papers moved to Home. No paper is Suresh Rao's now." (`HouseholdPage.test.tsx`) |
| blind-11 | felt wrong | The picture sits below the question | Kept: recorded in the [design rationale](../design-rationale.md). The question comes first on a phone, because the picture alone fills the screen |
| blind-12 | felt wrong | About 50 kinds in one list, with no groups | Kept: the list is grouped by area. The phone draws its own list, which a recording cannot show |

## Judge 1, with context (12 findings)

Five of the recordings: four from the walk after the fixes and one from a tester before them.

| Id | Kind | Finding | Outcome |
|---|---|---|---|
| agy-ctx-1 | broke | Kiran's papers move while Suresh is being removed | No fault: both phones were walked at the same time on one copy, and the other phone was removing Kiran. The screen kept up with it |
| agy-ctx-2 | broke | The count of waiting papers touches the plus sign on Add | Fixed (6aad196): it starts past the arm of the plus (`held.spec.ts`) |
| agy-ctx-3 | confusing | Long still stretches with no line about the Mac being away | No fault: Arca was made to look stopped in two recordings only, for one tap, and the row said "Arca is not running on the Mac. Nothing was changed." The brief wrongly said every recording had such a stretch |
| agy-ctx-4 | confusing | An undone paper's old row still wears the green Filed | Fixed (c35c5f2): the row says "Filed, then undone", in grey, also on a later visit (`Activity.test.tsx`, `test_a_filing_that_was_undone_later_says_so`). Kept: no link to the paper's new row, which is at the top of the same page |
| agy-ctx-5 | confusing | Discarding a duplicate asks for no second yes | Kept: the first copy stays filed, so nothing is lost. The second yes is for the only copy |
| agy-ctx-6 | confusing | On Add the buttons go grey with no reason, and the text under Recent is cut by the bar | Kept: that is the tenth of a second while a paper is sent, and the page scrolls clear of the bar |
| agy-ctx-7 | confusing | सीता and सीतू both show सी | Fixed in part (c35c5f2): names that start alike show the first letter that tells them apart, so Ramesh and Rakesh are Rm and Rk (`personColour.test.ts`). Kept for these two: they differ only in a vowel sign, which cannot stand alone in a circle |
| agy-ctx-8 | felt wrong | About 36 seconds of reading with nothing moving | Same as agy-blind-4 |
| agy-ctx-9 | felt wrong | "Move it" is below the screen, and Home has two wordings | Fixed (4a3ac2d, c35c5f2): the buttons stay in view, and both sheets say "Home (the whole household)" |
| agy-ctx-10 | felt wrong | Filter chips are cut at the edge of their row | Same as agy-blind-8 |
| agy-ctx-11 | felt wrong | "Too many tries" does not say how long | Same as agy-blind-12 |
| agy-ctx-12 | felt wrong | At 200% text a file name breaks inside a word | Same as agy-blind-7 |

## Judge 2, blind (12 findings)

Eight recordings: four from the walk after the fixes, four from the testers before them.

| Id | Kind | Finding | Outcome |
|---|---|---|---|
| agy-blind-1 | broke | On the iPhone the bottom bar cuts the Inbox buttons in half | Kept: the page scrolls and its end clears the bar. A row cut by the bar is how a longer page looks before a scroll |
| agy-blind-2 | confusing | After a reading, "Move it" is below the screen with no sign of it | Fixed (4a3ac2d): the buttons stay at the bottom of the sheet, with the reason when they cannot be pressed (`change-paper.spec.ts`) |
| agy-blind-3 | confusing | An undone paper's old row still says Filed | Fixed (c35c5f2): see agy-ctx-4 |
| agy-blind-4 | felt wrong | About 37 seconds of reading with no sign of how long | Fixed (4a3ac2d): "This can take a minute." (`ChangePaper.test.tsx`). Kept: no spinner, since the sheet can be closed meanwhile |
| agy-blind-5 | broke | A rename drops one of the other names | Same as ctx-9; the recording is from before the fix |
| agy-blind-6 | confusing | The line about the Mac pushes the title and the theme button down | Kept: it explains everything under it, so it comes first |
| agy-blind-7 | felt wrong | At 200% text a file name breaks inside a word and the choices need a scroll | Kept: nothing is cut or runs off, and a file name has no spaces to break at |
| agy-blind-8 | confusing | Filter chips are cut at the edge of their row | Kept: a chip cut in half shows that the row goes on, and the label stays (see M4b, ctx-12) |
| agy-blind-9 | confusing | The menu and Household count differently | Same as blind-5; the recordings are from before the fix |
| agy-blind-10 | confusing | सीता and सीतू both show सी | Same as agy-ctx-7. The colour differs, and the name is beside the circle or read out |
| agy-blind-11 | confusing | Four empty circles beside "Whose is it?" on Home | Kept: they are the people it could belong to, not buttons. The names show when the ticket opens |
| agy-blind-12 | felt wrong | The password is asked for twice, and "Too many tries" gives no time | Same as ctx-10. Kept: the button waits out the seconds the Mac asks for and then works again |

## Found while checking the fixes

| Id | Kind | Finding | Outcome |
|---|---|---|---|
| walk-1 | broke | Two phones opened papers at the same moment and Arca stopped | Fixed (176f423): PDFium, which draws the pages, must never be entered by two threads, not even for two files. The app now lets in one at a time, for one page at most (`test_only_one_thread_is_ever_inside_pdfium`). Eight threads drawing the sample vault's PDFs stopped 10 of 10 runs before, and none of 10 after |
| walk-2 | broke | "last lab report" answers with the name of the lab | Fixed (54751d7): a detail named only inside the kind is not asked for (`test_a_field_named_only_inside_the_kind_is_not_asked_for`) |

## The search set, replayed

The fixes to search change code, not the model, so the recorded readings of the search set were replayed on the code before (c5bb09b) and after (54751d7). Every score is the same on validation. On test one more question is answered: "appraisal letter employer" was read as somebody's name. The published scores stay the ones from the single test run in `evals/results/`.

## Found on the real phone

| Id | Kind | Finding | Outcome |
|---|---|---|---|
| phone-1 | broke | With the Mac asleep, every list under the line about the Mac says "Loading" and never stops | Fixed (e315747): a read that is still out ends when the check finds the Mac away, and says so. Earlier tests had refused the connection, and a sleeping Mac answers nothing (`reach.spec.ts` leaves the requests hanging) |
| phone-2 | missing | A filed paper has no button that removes it | Built: Remove on the paper's own page (ADR 0041) |
| phone-3 | broke | Any phone could undo or discard anyone's paper | Built: a phone changes only its own person's papers and the Home papers, and Activity says who did what (ADR 0041) |

## Found while walking the ownership rules

| Id | Kind | Finding | Outcome |
|---|---|---|---|
| own-1 | felt wrong | The question opened with the first name outlined, as if it were chosen, and an Enter would have picked it | Fixed (8884f31): it opens on its words (`WhosePhone.test.tsx`) |
| own-2 | felt wrong | A day on which only a phone said whose it is would read "0 papers" | Fixed (8884f31): a day with no papers shows no count (`Activity.test.tsx`) |
| own-3 | confusing | In a list that can only be read, the reason came after its 52 boxes | Fixed: it comes first (`notYours.test.tsx`) |
| own-4 | confusing | "Remove" and "Add a reminder" still looked usable in reminder times that can only be read | Fixed: they are not shown |
| own-5 | felt wrong | The note under the reminder times said "To change papers" | Fixed: "To change this, first say whose phone this is" |

## Judge 3, blind, on the ownership rules (12 findings)

Five recordings: two walks on each phone size and one on the Mac. From the recordings alone it said correctly who can change what, that the names are there to stop accidents and are no lock, and where a removed paper's file goes.

| Id | Kind | Finding | Outcome |
|---|---|---|---|
| agy-own-1 | broke | On Android a list that can only be read does not say why | Same as own-3: the recording was made before that fix. Seen fixed in the later one |
| agy-own-2 | broke | On Android the reminder times look usable, with no reason | Same as own-4, from the same recording |
| agy-own-3 | broke | "See it in Activity" opens the top of the Inbox | Fixed: it goes to Activity and stays there while a page picture above it loads (`whose.spec.ts` "See it in Activity goes there...", `useArriveAt.test.tsx`) |
| agy-own-4 | confusing | Any phone can rename or sign out another, and picks its own name with no PIN | Kept: a lost phone has to be signed out from whichever phone is at hand, and it asks first. The names guard against accidents (ADR 0041) |
| agy-own-5 | confusing | "Add it" stands right under "Only Ravi can change it" | Fixed: the button comes first, since anyone may add a paper, then the words about the list (`notYours.test.tsx`) |
| agy-own-6 | confusing | Nothing says how a removed paper comes back | Fixed: restore the file from Drive's trash and move it to Inbox, and its notes do not come back (`RemovePaper.test.tsx`, `test_the_same_paper_added_again_is_read_and_filed_as_new`). Kept: no Undo, because the sheet asks first and the file is in the trash |
| agy-own-7 | confusing | A Terminal command stands on every screen of the Mac | Kept: it shows only on the Mac and only while phones cannot reach Arca, as on the sample copy, and the command is the fix |
| agy-own-8 | felt wrong | In Search the line that says how the question was read pushes the results down | Kept for now: the results come at once and the model's reading a little later. Holding room for it would leave a gap in every plain search |
| agy-own-9 | felt wrong | On the Mac's Home, "Recently filed" shows for half a second and is pushed down | Kept for now: how much needs an answer is not known before it is read |
| agy-own-10 | felt wrong | "Needs attention" shows a green tick while it is still loading | Fixed: no colour and a bell until it is read (`PersonPage.test.tsx`) |
| agy-own-11 | felt wrong | Filter chips are cut at the edge, and a date loses its last digit | Fixed for the date: the line wraps (`ticket-line.spec.ts`). Chips: same as agy-blind-8 |
| agy-own-12 | felt wrong | Four empty rings beside "Whose is it?" | Same as agy-blind-11 |

## Found by the review of the ownership rules

An independent review read the whole change before it was merged. It found nothing critical. Each finding has a test that failed first.

| Id | Kind | Finding | Outcome |
|---|---|---|---|
| rev-1 | broke | A laptop that signed in over the tailnet was taken for the Mac itself: it was never asked whose it is, and it could not be signed out | Fixed: the server says who asks, not the browser's name for itself |
| rev-2 | broke | A paper sent before the phone said whose it is could not be answered by the one who sent it, and neither could a card | Fixed: the paper keeps the phone that sent it as well as the person |
| rev-3 | broke | A file edited in Drive while a removal was stopped halfway lost its record | Fixed: the paper stays filed, and Activity says it was not removed and why |
| rev-4 | felt wrong | "Remind me", "Not needed", and Save on two settings were offered where the Mac would refuse them | Fixed: they are not shown, and the settings can still be read |
| rev-5 | missing | Adding a person, a new name, papers given to someone else and removing a person were not in Activity | Fixed: each is a step with the name of who did it |
| rev-6 | broke | Drive going away in the middle of a removal gave an error with no words | Fixed: it says so, and Arca finishes the removal by itself |
| rev-7 | broke | An id written another way ("012") was not looked up by the check, though the route read it as 12 | Fixed: a phone may use an id only as Arca writes it |
| rev-8 | broke | One stored reading that no longer fits broke the whole list of waiting papers | Fixed: that paper is the Mac's to change, and the list is shown |
| rev-9 | broke | An answer to "Whose phone is this?" was also kept as "Not now" | Fixed: a phone whose person is removed is asked again |
| rev-10 | felt wrong | A phone the Mac gave to someone else kept its old buttons until the app was closed | Fixed: it reads whose it is again when it wakes |
| rev-11 | felt wrong | "Keep it" closed the Remove sheet while the paper was already being removed | Fixed: the sheet stays until the Mac has answered |
| rev-12 | broke | Any phone could change anyone's list of papers to have | Fixed: its own person's list, and Home's |
| rev-13 | missing | Activity did not say who added a paper | Fixed: adding is a step |
| rev-14 | broke | On Signed-in devices the names came after the rows and moved the buttons under a finger | Fixed: the rows wait for the names |
| rev-15 | kept | The check and the change are two steps, so a paper that changes owner in the same instant could be changed once more | Kept: it needs two people and one paper in the same second, and Activity shows both |
| rev-16 | kept | Notes, and reminders marked done or snoozed, are not in Activity | Kept: see ADR 0041 |

## Found on my second phone run

| Id | Kind | Finding | Outcome |
|---|---|---|---|
| run-1 | felt wrong | Signed-in devices still offered an Android phone a calendar link and told it to install ICSx⁵, which I had turned down | Fixed: an Android phone is offered neither, and a link it made before can still be cancelled (`Devices.test.tsx`) |
| run-2 | broke | I said whose phone it is, and the row under the question still read "Has not said whose it is" | Fixed: the row shows this phone's own answer. The Mac had it all along (`whose.spec.ts`) |
| run-3 | broke | A last page without readable text, such as a photo or a blank back, was not shown | Fixed: every page of the file is counted. A bank card still shows only the page it did, because the other one has its security code |
| run-4 | broke | In a paper with several pages the number stayed "Page 1 of 3", and the zoom buttons acted on page 1 when it was far off the screen | Fixed: both follow the page being read (`pages.spec.ts`) |
| run-5 | felt wrong | Every sentence the app can show was read again after run-1. Two more were out of place: "The app on this Mac" on a phone, and a note about "the medical step, which comes later" | Fixed: "The Mac reads it once", and "I cannot read recordings yet" |
| run-6 | felt wrong | With the Google calendar connected, "Add to calendar" in Coming up made a second copy of an event that was there already | Fixed: it is not shown while that calendar is connected (`test_a_connected_google_calendar_leaves_nothing_to_add_by_hand`, `desktop.spec.ts`) |
