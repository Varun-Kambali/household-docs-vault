# 0041. Who may change a paper
Date: 2026-12-23 · Status: accepted

## Context
The household shares one password ([ADR 0029](0029-sign-in-and-sessions.md)), and everyone who signs in sees every paper. That is what we want: anyone may need the car's insurance. But it also meant that anyone could undo, move or discard anyone's paper, and the activity log did not say who had. I noticed it on my own phone the day I asked for a Remove button. With that button, one wrong tap would send someone else's paper to the trash.

The risk is a mistake, not a thief. The people are one family, each with their own phone, and the Mac is mine.

## Decision
- **Each phone says whose it is.** After a sign-in it asks "Whose phone is this?" and shows the household's names. One tap answers it. It can be changed under Signed-in devices, by that phone or by the Mac for any phone.
- **Looking stays open. Changing is for the owner.** Everyone signed in can open, search, download and use every paper. Only its owner's phone can change a paper, answer for it, set its reminders or remove it. Home papers belong to everyone who has said who they are. The Mac can change anything.
- **A phone that has not said may look and add papers**, and nothing else.
- **A paper that still waits in the Inbox** can be answered by the person it was read as, by the person or the phone that sent it, or by anyone when nobody is known for it yet. Once it is filed, only its owner can change it.
- **The list of papers a person should have** follows the same rule. A phone changes its own person's list and the one for Home, and can read the others.
- **The rule is one table.** `api/who_may.py` lists every route that changes something with the rule it follows, and one check runs before every route. A route that is missing from the table is refused, and a test compares the table with the app's own routes.
- **The screen hides what would be refused.** The API sends the reason with each paper (`locked`), and the app shows that sentence where the buttons would be. The Mac checks again when a request arrives.
- **Activity says who.** Each step keeps the person's name and the phone's as they were at the time. Adding a paper, saying whose phone it is and changing the household are steps too. Everyone can read it.
- **A filed paper can be removed from its own page**, after a question. The file goes to Drive's trash, where it stays for 30 days. Arca looks for papers in `Inbox` only, so a file that is restored is moved there to be filed again, and its notes do not come back.

## Alternatives considered
- **A password or PIN for each person.** It would stop a person who means to do it. Nobody here does, and it is one more thing to forget, on the screen people use least.
- **Match each Tailscale login to a person on the Mac.** A phone could not claim to be someone else's. But two people can share a login, and it moves a one-tap question into a setting only I can reach. I chose this first and dropped it the same day.
- **Only log who did it.** It tells you afterwards. The paper is already gone.
- **Only the Mac removes papers.** It is the safest, and it means a person cannot throw away their own bad photo.

## Consequences
- This prevents accidents. It is not a lock: a person can say that their phone is someone else's, and Activity will show that they did.
- Each sign-in is a new device to the Mac, so the question comes back after 30 days.
- Changes to the household itself still ask for the household password, from any phone.
- Removing a card leaves its number in the secrets file. Arca adds to that file and does not delete from it ([ADR 0004](0004-secrets-in-a-keepass-file.md)), and the question says so.
- A step that Arca takes by itself has no name.
- Notes, and reminders marked done or snoozed, are not in Activity. They change often, and the paper still shows what they say now.
- The app reads whose phone it is again when it wakes, so a change made on the Mac shows then and not at once. The Mac refuses by the new answer from the first moment.
