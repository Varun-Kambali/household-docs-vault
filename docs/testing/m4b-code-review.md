# M4b code review

Task 82, Step 1: a review of everything M4b changed (6e1ec5c to 7f3e690), 392 files. Of those, 195 are code, styles or settings. The other 197 were not part of this review: 152 are tests, which run on every pull request, and the rest are documents, pictures, recordings and lock files.

- 136 source files got a line by line review in three parts: the Python side, the phone app's Add, sign-in and service worker, and the rest of the web app.
- The other 59 were checked in other ways. The 24 stylesheets are covered by the page scans in light and dark and by the phone walks. The generated API types are checked against the API in CI. I read the CI, Docker, build and test settings and the test helpers myself and found nothing to change. The phone spike and the fine-tuning files are not part of the running app.

Every finding was checked in the code before anything was changed. A fix has a test that fails on the old code, named in brackets.

## Python (12 findings)

| Id | Severity | Finding | Outcome |
|---|---|---|---|
| py-1 | high | The worker could pick up a phone's paper before its photos were in place, and mark it "upload again" after the phone had dropped its copy | Fixed (1bfce1e): the photos go into place inside the transaction that saves the paper (`test_the_worker_never_claims_a_paper_before_its_pages_are_in_place`) |
| py-2 | high | Adding a card and saving a PDF's password took the master password with no slow-down after wrong tries | Fixed (1bfce1e): every route that opens the secrets store counts the try first (`test_adding_a_card_counts_master_password_tries_like_the_reveal`, `test_saving_a_pdf_password_counts_master_password_tries`) |
| py-3 | medium | A stop between saving the row and placing the photos left a row that answered the phone's next try as received | Fixed (1bfce1e) with py-1 (`test_a_stop_before_the_pages_are_in_place_leaves_no_row_behind`) |
| py-4 | low | The sign-in gate and the same-origin check read the last of a repeated header, the rest of the app the first | Fixed (1bfce1e): the first everywhere, and cookies split over several headers are joined (`test_a_session_cookie_split_over_two_headers_still_signs_in`) |
| py-5 | low | A paper sent from a phone could be discarded without the "only copy" question | Fixed (1bfce1e) in the API (`test_discarding_a_paper_from_the_phone_needs_the_confirm_flag`). The screen did ask, but it promised 30 days in Drive's trash, where such a paper never was. It now says the paper cannot be brought back (`NeedsALook.test.tsx`) |
| py-6 | low | Showing one page of a waiting paper read all of its photos | Fixed (1bfce1e): it reads that page only (`test_a_staged_page_reads_only_its_own_file`) |
| py-7 | low | A new household password set in the middle of a sign-in answered with an error | Fixed (1bfce1e): it answers "Sign in" (`test_a_sign_in_cut_off_by_a_new_password_is_refused_not_an_error`) |
| py-8 | low | 26 or more files in one upload answer 400, not 413 | Kept: the app stops at 20 pages, so only a request made by hand gets there, and it is refused either way |
| py-9 | low | The calendar link's address came from the request's Host header | Fixed (1bfce1e): it is this Mac's tailnet name (`test_the_link_names_the_tailnet_address_whatever_host_was_asked`) |
| py-10 | low | Asking for one day of activity ignores `limit`, and paging within a day could skip rows | Kept: the app reads a day whole and never pages within one |
| py-11 | low | A phone paper's photos were removed even when its filed copy had not been verified yet | Fixed (1bfce1e): they stay until it has (`test_the_pages_stay_until_the_filed_copy_verifies`) |
| py-12 | low | A valid JPEG with padding before a restart marker was called damaged | Fixed (1bfce1e) (`test_without_metadata_keeps_a_padded_restart_marker_inside_the_scan`) |

The review found no way past the sign-in gate, no phone treated as the Mac, and no password, card number or link in a log.

## Add, sign-in and the service worker (13 findings)

| Id | Severity | Finding | Outcome |
|---|---|---|---|
| app-1 | high | A stopped database transaction on the phone never finished, so nothing more was sent until the app was closed | Fixed (7deffda): every transaction ends as done or failed (`heldStore.test.ts`) |
| app-2 | high | An upload had no time limit, so a stalled connection held the send lock | Fixed (7deffda): 60 seconds plus one for every 50 KB, then it counts as a retry (`sender.test.ts`) |
| app-3 | high | Discard in the sign-out question also dropped papers added after it opened, for example in a second tab | Fixed (7deffda): it drops the papers it named, and asks again if others are waiting (`HeldSignOutDialog.test.tsx`) |
| app-4 | medium | In development mode the sign-in screen stayed busy after a wrong password | Fixed (7deffda) (`SignIn.test.tsx`). The built app was not affected |
| app-5 | medium | A sign-in that had ended counted as a failed try for the paper | Fixed (7deffda) (`sender.test.ts`) |
| app-6 | medium | Tapping a reminder reloaded an open app, and pages picked on Add were lost | Fixed (7deffda): the open app goes to Coming up by itself, and is reloaded only when it does not answer (`swPolicy.test.ts`, `openComingUp.test.ts`) |
| app-7 | medium | A second tap on Sign out started a second sign-out | Fixed (7deffda) (`Devices.test.tsx`, `HeldSignOutDialog.test.tsx`) |
| app-8 | medium | A full phone could make a send run end with an error nobody saw | Fixed (7deffda): it ends as a retry (`sender.test.ts`) |
| app-9 | low | Closing "Sign out this device?" left its error on the page | Fixed (7deffda) (`Devices.test.tsx`) |
| app-10 | low | Devices showed two errors when the Mac was away, and stayed that way when it was back | Fixed (7deffda) (`Devices.test.tsx`) |
| app-11 | low | Fast taps on Send could hold a paper twice | Not a fault: the screen updates before a second tap can land, and a paper held again under the same id replaces itself |
| app-12 | low | A read could be stopped twice while the Mac is away | Not a fault: one spare read, and the next check recovers |
| app-13 | low | The Coming up count stayed old after the Mac came back | Fixed (7deffda) (`App.test.tsx`) |

## The rest of the web app (10 findings)

| Id | Severity | Finding | Outcome |
|---|---|---|---|
| web-1 | high | A card's details could appear after the person had put the app away and come back | Fixed (7deffda): putting the app away stops the request (`RevealSheet.test.tsx`) |
| web-2 | medium | The card details sheet stayed open when another card was opened | Fixed (7deffda) (`PageViewer.test.tsx`) |
| web-3 | medium | A reminder's sheet could open by itself when the reminder came back to the list | Fixed (7deffda) (`ComingUpPage.test.tsx`) |
| web-4 | medium | In the activity list, an old answer could replace a newer day, and a refresh dropped days beyond the newest 90 | Fixed (7deffda) (`useActivity.test.ts`) |
| web-5 | medium | A second tap on Undo or Retry sent it again and showed an error | Fixed (7deffda) (`Activity.test.tsx`, `FilingNotice.test.tsx`) |
| web-6 | medium | "This page cannot be shown" could carry over to the next paper | Fixed (7deffda) (`PageViewer.test.tsx`) |
| web-7 | low | Arrow keys turned the pages behind an open dialog | Fixed (7deffda) (`PageViewer.test.tsx`) |
| web-8 | low | Coming up kept yesterday's date when left open past midnight | Fixed (7deffda) (`ComingUpPage.test.tsx`) |
| web-9 | low | A fast double Enter on the password could send it twice | Not a fault: the form is busy before a second press can land. An older request can no longer clear a newer one's busy state, fixed with web-1 |
| web-10 | low | On older Safari, a mouse drag that ended outside a sheet closed it | Fixed (7deffda): the press and the release must both be outside (`Sheet.test.tsx`) |

The review also noted three smaller lags, all put right (16136c2): ADR 0031 and ADR 0032 described earlier behaviour, and the activity list left the year out for days in earlier years.
