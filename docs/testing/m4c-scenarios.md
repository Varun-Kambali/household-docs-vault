# M4c scenarios: results

Household and corrections, tested as they are used at home. The list was written before the build. Each row names the test that covers it, and the rows that need a hand on a real phone say so. What each piece does and why is in [ADR 0037](../decisions/0037-correcting-a-filed-paper.md), [ADR 0038](../decisions/0038-people-in-the-app.md) and [ADR 0039](../decisions/0039-share-to-arca.md). What the exploratory testers found is in [the findings](m4c-findings.md).

| # | Scenario | Automated | Real phone | Result |
|---|---|---|---|---|
| 1 | Discard on "Whose is it?" for a paper sent from the phone | `test_any_waiting_question_can_be_discarded`, `test_discarding_from_any_question_needs_the_confirm_flag` | to do | passed |
| 2 | Discard, then the same photo sent again | `test_the_same_file_after_a_discard_is_read_as_new` |  | passed |
| 3 | Discard on both phones at once | `test_a_second_discard_is_told_the_file_is_not_waiting` |  | passed |
| 4 | Discard a copy whose other copy has gone | `test_a_copy_whose_other_is_gone_is_discarded_when_that_is_what_was_asked`, `test_an_old_copy_question_never_deletes_the_only_copy` |  | passed |
| 5 | Undo, answer differently, file again | `test_answering_differently_after_the_undo_keeps_it_too`, `test_filing_the_paper_again_brings_back_what_was_typed` | to do | passed |
| 6 | Undo, then discard | `test_discarding_after_the_undo_drops_it` |  | passed |
| 7 | Undo, the same file sent as a second copy, discard the copy | `test_discarding_a_second_copy_keeps_it_for_the_first` |  | passed |
| 8 | Undo a paper made of several phone photos, file it again | `test_photos_sent_again_after_an_undo_bring_it_back` |  | passed |
| 9 | Change the kind while another paper is being read | `test_it_waits_its_turn_behind_a_paper_being_read` |  | passed |
| 10 | Change to a kind with fewer fields | `test_the_fields_of_the_old_type_go_and_reminders_follow_the_new_one`, `test_what_was_typed_on_it_stays` | to do | passed |
| 11 | Change to or from a card | `test_a_change_to_or_from_a_card_is_refused` |  | passed |
| 12 | The new kind needs a value the paper does not show | `test_a_missing_value_is_asked_for_before_anything_moves` | to do | passed |
| 13 | Change the kind, close the app, come back | `test_the_paper_says_that_a_change_is_waiting`, `test_a_restart_reads_it_again` |  | passed |
| 14 | Change the kind, then the file is edited in Drive before confirming | `test_a_file_changed_in_drive_is_refused` |  | passed |
| 15 | The Mac stops between the move and the database write | `test_a_stop_anywhere_ends_in_one_file_and_one_row` |  | passed |
| 16 | Right kind, wrong person | `test_the_right_type_and_the_wrong_person_needs_no_reading` | to do | passed |
| 17 | A locked PDF changes its kind | `test_a_locked_pdf_asks_for_its_password_and_does_not_keep_it` |  | passed |
| 18 | Rename someone with many papers, the Mac stops halfway | `test_a_stop_during_a_rename_is_finished_at_the_next_start`, `test_only_an_empty_old_folder_goes` |  | passed |
| 19 | Rename to a name someone else has, to Home, to Inbox, to spaces | `test_a_name_that_cannot_be_used_says_why` |  | passed |
| 20 | Names in Kannada and Devanagari, two that differ only in a vowel sign | `test_names_that_differ_in_a_vowel_sign_are_two_people`, `test_a_vowel_sign_is_part_of_a_name` |  | passed |
| 21 | Add someone while "Whose is it?" waits | `test_the_question_of_a_waiting_paper_names_the_people_of_now`, `test_a_paper_that_prints_a_new_persons_name_files_itself` | to do | passed |
| 22 | Remove someone who has papers | `test_a_person_with_papers_is_not_removed_until_they_have_moved`, `test_a_person_with_papers_goes_in_two_steps` | to do | passed |
| 23 | Remove someone named in an answer that is still waiting | `test_an_answer_that_names_a_removed_person_is_asked_again` |  | passed |
| 24 | Remove the last person | `test_removing_everyone_leaves_home` | not run: it would empty a real household. Walked at phone size on the sample vault | passed |
| 25 | A wrong household password on a rename, again and again | `test_a_wrong_password_changes_nothing_and_is_slowed_down` |  | passed |
| 26 | "Last electricity bill": one, two of the same date, none, one with no date | `test_the_last_of_a_kind_answers_with_its_date`, `test_two_of_the_same_date_take_the_later_filed_and_say_so`, `test_no_paper_of_the_kind_gives_no_answer`, `test_a_paper_with_no_date_is_never_the_last`, `test_a_newest_paper_whose_date_was_misread_is_offered_and_not_called_missing` |  | passed |
| 27 | "Bills from last month", "last year's payslips" | `test_last_month_is_still_a_range` |  | passed |
| 28 | A list of past papers; a list of renewals | `test_a_list_of_past_papers_is_newest_first_and_renewals_soonest_first` |  | passed |
| 29 | Share one photo, five photos, a PDF, and two photos one after the other | `share.spec.ts` "a shared photo waits on Add...", "five photos and a PDF in one share...", "two photos shared one after the other are two papers" | to do | passed |
| 30 | Share a file over 25 MB and a video | `share.spec.ts` "a file over the limit is refused by its name..." |  | passed for the large file; Android leaves a video out before Arca sees it (ADR 0039) |
| 31 | Share while signed out, and with the Mac asleep | `share.spec.ts` "shared while signed out...", "shared with the network gone..." | to do | passed |
