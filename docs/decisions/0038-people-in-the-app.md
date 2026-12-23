# 0038. People are added, renamed and removed in the app
Date: 2026-12-22 · Status: accepted

## Context
The household was a file, `household.json`, edited by hand on the Mac. A person's name is also the name of their folder in Drive and the name papers are matched by, so a new name has to move every paper they have. A mistake in the file, or a stop halfway through, could leave the app and the folders telling different stories.

## Decision
- **The file stays the source.** A change is written there first, then to the database in one transaction, and only then do the running parts see it. At a start the file is read again, so an edit by hand still works and a stop between the two steps is finished.
- **Papers move one by one, from a list.** A change adds a waiting move for each paper it touches. The worker takes them in order with the same saved intents as filing, so a Mac that stops at paper seven goes on at paper seven. The screen counts down while it does.
- **A person's id is never used again.** Papers, notes and links name the id, not the name.
- **Removing takes two steps.** Papers go to another person or to Home first. Someone with papers, or with one on its way to them, cannot be removed.
- **Every change asks for the household password**, also on a phone that is signed in, because one tap can move hundreds of files.
- **One change at a time.** From reading the list to saving it, a change is one step, so two phones that save at once both succeed. A page that was opened before another device's change is refused once, says what the names are now, and saves on the second tap.
- **Waiting questions follow.** A paper that asks "Whose is it?" is decided again when a person or one of their printed names is added, and its choices are always the people of now.
- **A paper that cannot move still changes hands.** When its file was edited or removed in Drive, the record names the new person, the file is left alone and Activity says so. Otherwise that person could never be removed.
- **A move that was given up is tried again** when the person is saved again and at every start.

## Evidence
- A fresh code review of the first version found three real faults, all fixed with a test that failed first: two people added at the same moment got the same id, a person with one edited paper could never be removed, and a rename that gave up could not be tried again.
- Tests stop the app between the file and the database, in the middle of the database's half, and after each of several papers, and check that the next start ends with every paper in its folder.

## Alternatives considered
- **People in the database only.** The file can be read, copied and mended without the app, and the folders in Drive need the same names.
- **Folders named by id.** Renaming would cost nothing, but the folders are there to be read by a person in Drive.
- **Rename the folder in one go.** Faster, but every paper's stored path has to change with it, and Drive may hold one file back. One paper at a time can stop and go on.

## Consequences
- A rename with many papers takes a while, and Drive uploads each moved file again.
- Someone removed from the file by hand while they have papers leaves papers that no Household row can move together. They can still be found and changed one by one.
- Meaning search keeps the old name for papers that only mention a renamed person, until those papers are indexed again.
