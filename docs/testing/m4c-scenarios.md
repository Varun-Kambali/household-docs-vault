# M4c scenarios: results

Household and corrections, tested as they are used at home. The list was written before the build. Each row names the test that covers it, and the rows that need a hand on a real phone say so. What each piece does and why is in [ADR 0037](../decisions/0037-correcting-a-filed-paper.md), [ADR 0038](../decisions/0038-people-in-the-app.md) and [ADR 0039](../decisions/0039-share-to-arca.md). What the exploratory testers found is in [the findings](m4c-findings.md).

| # | Scenario | Automated | Real phone | Result |
|---|---|---|---|---|
| 1 | Discard on "Whose is it?" for a paper sent from the phone | `test_any_waiting_question_can_be_discarded`, `test_discarding_from_any_question_needs_the_confirm_flag` | passed | passed |
| 2 | Discard, then the same photo sent again | `test_the_same_file_after_a_discard_is_read_as_new` |  | passed |
| 3 | Discard on both phones at once | `test_a_second_discard_is_told_the_file_is_not_waiting` |  | passed |
| 4 | Discard a copy whose other copy has gone | `test_a_copy_whose_other_is_gone_is_discarded_when_that_is_what_was_asked`, `test_an_old_copy_question_never_deletes_the_only_copy` |  | passed |
| 5 | Undo, answer differently, file again | `test_answering_differently_after_the_undo_keeps_it_too`, `test_filing_the_paper_again_brings_back_what_was_typed` | passed | passed |
| 6 | Undo, then discard | `test_discarding_after_the_undo_drops_it` |  | passed |
| 7 | Undo, the same file sent as a second copy, discard the copy | `test_discarding_a_second_copy_keeps_it_for_the_first` |  | passed |
| 8 | Undo a paper made of several phone photos, file it again | `test_photos_sent_again_after_an_undo_bring_it_back` |  | passed |
| 9 | Change the kind while another paper is being read | `test_it_waits_its_turn_behind_a_paper_being_read` |  | passed |
| 10 | Change to a kind with fewer fields | `test_the_fields_of_the_old_type_go_and_reminders_follow_the_new_one`, `test_what_was_typed_on_it_stays` | passed | passed |
| 11 | Change to or from a card | `test_a_change_to_or_from_a_card_is_refused` |  | passed |
| 12 | The new kind needs a value the paper does not show | `test_a_missing_value_is_asked_for_before_anything_moves` | passed | passed |
| 13 | Change the kind, close the app, come back | `test_the_paper_says_that_a_change_is_waiting`, `test_a_restart_reads_it_again` |  | passed |
| 14 | Change the kind, then the file is edited in Drive before confirming | `test_a_file_changed_in_drive_is_refused` |  | passed |
| 15 | The Mac stops between the move and the database write | `test_a_stop_anywhere_ends_in_one_file_and_one_row` |  | passed |
| 16 | Right kind, wrong person | `test_the_right_type_and_the_wrong_person_needs_no_reading` | passed | passed |
| 17 | A locked PDF changes its kind | `test_a_locked_pdf_asks_for_its_password_and_does_not_keep_it` |  | passed |
| 18 | Rename someone with many papers, the Mac stops halfway | `test_a_stop_during_a_rename_is_finished_at_the_next_start`, `test_only_an_empty_old_folder_goes` |  | passed |
| 19 | Rename to a name someone else has, to Home, to Inbox, to spaces | `test_a_name_that_cannot_be_used_says_why` |  | passed |
| 20 | Names in Kannada and Devanagari, two that differ only in a vowel sign | `test_names_that_differ_in_a_vowel_sign_are_two_people`, `test_a_vowel_sign_is_part_of_a_name` |  | passed |
| 21 | Add someone while "Whose is it?" waits | `test_the_question_of_a_waiting_paper_names_the_people_of_now`, `test_a_paper_that_prints_a_new_persons_name_files_itself` | passed for adding someone; the waiting question is covered by the tests | passed |
| 22 | Remove someone who has papers | `test_a_person_with_papers_is_not_removed_until_they_have_moved`, `test_a_person_with_papers_goes_in_two_steps` | passed | passed |
| 23 | Remove someone named in an answer that is still waiting | `test_an_answer_that_names_a_removed_person_is_asked_again` |  | passed |
| 24 | Remove the last person | `test_removing_everyone_leaves_home` | not run: it would empty a real household. Walked at phone size on the sample vault | passed |
| 25 | A wrong household password on a rename, again and again | `test_a_wrong_password_changes_nothing_and_is_slowed_down` |  | passed |
| 26 | "Last electricity bill": one, two of the same date, none, one with no date | `test_the_last_of_a_kind_answers_with_its_date`, `test_two_of_the_same_date_take_the_later_filed_and_say_so`, `test_no_paper_of_the_kind_gives_no_answer`, `test_a_paper_with_no_date_is_never_the_last`, `test_a_newest_paper_whose_date_was_misread_is_offered_and_not_called_missing` |  | passed |
| 27 | "Bills from last month", "last year's payslips" | `test_last_month_is_still_a_range` |  | passed |
| 28 | A list of past papers; a list of renewals | `test_a_list_of_past_papers_is_newest_first_and_renewals_soonest_first` |  | passed |
| 29 | Share one photo, five photos, a PDF, and two photos one after the other | `share.spec.ts` "a shared photo waits on Add...", "five photos and a PDF in one share...", "two photos shared one after the other are two papers" | passed for one photo, then a PDF; five photos in one share are covered by the browser tests | passed |
| 30 | Share a file over 25 MB and a video | `share.spec.ts` "a file over the limit is refused by its name..." |  | passed for the large file; Android leaves a video out before Arca sees it (ADR 0039) |
| 31 | Share while signed out, and with the Mac asleep | `share.spec.ts` "shared while signed out...", "shared with the network gone..." | passed with the Mac asleep: held, then sent once when it woke | passed |

The Real phone column is a run on a Galaxy S24 on 23 December 2026. It found two things the tests had not: with the Mac asleep every list said "Loading" and never stopped, and a filed paper could not be removed from its own page. Both are in [m4c-findings.md](m4c-findings.md).

## Whose paper it is, and removing one

Written before that part was built. What it does and why is in [ADR 0041](../decisions/0041-who-may-change-a-paper.md). The people are those of the sample household.

| # | Scenario | Automated | Real phone | Result |
|---|---|---|---|---|
| 32 | Ravi opens Kavita's paper: he can read and download it, and finds nothing that changes it | `test_everyone_still_sees_and_uses_everything`, `whose.spec.ts` "someone else's paper opens in full..." | passed | passed |
| 33 | An old screen still sends the change for Kavita's paper | `test_someone_elses_paper_is_refused_with_whose_it_is_and_nothing_changes` |  | passed |
| 34 | A Home paper: any phone that said whose it is may change it, one that has not may not | `test_their_own_paper_and_a_home_paper_can_be_changed`, `test_a_phone_that_has_not_said_changes_nothing_not_even_home` |  | passed |
| 35 | Ravi sends a paper that is read as Kavita's: both may answer while it waits, and only Kavita once it is filed | `test_the_one_who_sent_a_paper_may_answer_it_too`, `test_once_filed_the_sender_cannot_undo_a_paper_that_is_not_theirs` |  | passed |
| 36 | A paper from Drive that is nobody's yet | `test_a_paper_that_is_nobodys_yet_can_be_answered_by_anyone_who_said_who_they_are` |  | passed |
| 37 | One answer for several papers, one of them not theirs | `test_several_at_once_the_ones_that_are_not_theirs_are_named` |  | passed |
| 38 | "Not now": the phone can look and add, and a paper offers the question again | `whose.spec.ts` "Not now lets a paper be read..." |  | passed |
| 39 | The person a phone belongs to is removed from the household | `test_someone_removed_from_the_household_leaves_the_phone_unsaid` |  | passed |
| 40 | Signed out and in again | `test_a_new_sign_in_is_asked_again` | passed | passed |
| 41 | A phone says another name | `test_a_phone_that_changes_hands_is_in_activity` |  | passed |
| 42 | Remove a paper: its file goes to the trash, and its notes, reminders and search entry go | `test_the_file_its_record_and_everything_arca_knew_about_it_go`, `test_a_reminder_on_it_goes_with_it`, `whose.spec.ts` "their own paper..." | passed | passed |
| 43 | Remove when the file was edited in Drive, or is already gone from it, or Drive is away | `test_a_file_that_was_edited_in_drive_is_not_deleted`, `test_a_file_already_gone_from_drive_is_cleared_from_arca`, `test_with_drive_away_nothing_is_forgotten` |  | passed |
| 44 | The Mac stops halfway through a Remove | `test_a_stop_halfway_is_finished_at_the_next_start_and_still_says_who` |  | passed |
| 45 | Remove tapped twice, or from two phones | `test_a_second_tap_finds_it_gone_and_touches_nothing_else`, `RemovePaper.test.tsx` "two quick taps..." |  | passed |
| 46 | Remove while the paper is being worked on | `test_a_paper_being_worked_on_is_left_alone` |  | passed |
| 47 | The removed paper is added again | `test_the_same_paper_added_again_is_read_and_filed_as_new` |  | passed |
| 48 | Remove a bank card | `test_removing_a_card_clears_its_photo_and_leaves_its_number_in_the_secrets_file` |  | passed |
| 49 | Activity says who and from which phone, and Arca's own steps have no name | `test_activity_names_the_person_and_the_phone`, `test_activity_names_the_mac_and_leaves_arcas_own_steps_unnamed` | passed | passed |
| 50 | A household with nobody in it | `test_with_nobody_in_the_household_a_phone_has_nothing_to_say` |  | passed |
| 51 | 200% text, dark mode, and the keyboard only | `whose.spec.ts` "at 200% text...", pa11y in light and dark |  | passed |
| 52 | A file edited in Drive while the Mac was stopped halfway through a Remove | `test_a_file_edited_in_drive_during_a_stop_is_kept_and_said` |  | passed |
| 53 | Drive goes away in the middle of a Remove | `test_drive_going_away_in_the_middle_is_said_and_finished_later` |  | passed |
| 54 | "Keep it" or a tap beside the sheet while the paper is being removed | `whose.spec.ts` "while the Mac is asked..." |  | passed |
| 55 | A phone sends a paper first and says whose it is later | `test_a_phone_that_sent_a_paper_before_it_said_whose_it_is_may_answer_it` |  | passed |
| 56 | Ravi opens Kavita's checklist, and tries to save it | `test_a_phone_changes_only_its_own_persons_checklist_and_homes`, `notYours.test.tsx` "someone else's list..." |  | passed |
| 57 | The Mac changes whose phone it is while the app is in the background | `WhosePhone.test.tsx` "waking reads whose phone it is again..." |  | passed |
| 58 | A laptop signs in over the tailnet | `test_a_browser_on_another_computer_is_asked_like_a_phone`, `useSession.test.ts` "a laptop that signs in..." |  | passed |
| 59 | Someone is added, renamed or removed, or their papers are given to another person | `test_a_change_to_the_household_is_in_activity` |  | passed |
| 60 | Signed out on Signed-in devices, signed in again there, and whose phone it is said over that page | `Devices.test.tsx` "an answer given in the question...", `whose.spec.ts` "an answer given over Signed-in devices..." | found here | passed |
| 61 | A paper with several pages, the last one without words | `test_a_last_page_without_words_still_counts`, `pages.spec.ts` |  | passed |
| 62 | A bank card kept as two pages | `test_a_card_still_shows_only_the_page_it_did` |  | passed |
