# 0037. Correcting a filed paper in place
Date: 2026-12-22 · Status: accepted

## Context
A paper filed as the wrong kind, or under the wrong person, could only be put right by undoing the filing and answering again. Undo threw away the notes, the reminders I set and the ones I marked done, because they belonged to the document it removes. It also moves the file back to Inbox for a while, where a phone or Drive can touch it.

## Decision
- **The paper keeps its id.** A correction writes a new record and moves the file, but the document stays the same one, so notes, reminders, links and search results follow it.
- **A new kind is read before anything moves.** The fields of a policy are not the fields of a bill, so the Mac reads the paper again as the chosen kind, shows what it found, and files it only when I tap Move it. Until then nothing has changed, and Cancel leaves no trace.
- **A new person only changes the folder.** Nothing is read again: the kind, date, name and fields stay.
- **The intent is saved first, whole.** Before the file moves, the item's row holds the complete new record. A stop at any point is then finished from that row alone, without deciding anything again. Filing a new paper works the same way.
- **Undo keeps what I typed.** Notes, my own reminders and Done or Snooze marks are kept by the file's content, and come back when the same file is filed again, as any kind and for anyone. They go when the file is discarded.
- **What I corrected is kept on this Mac.** Each change of kind is one row: the kind it was, the kind it is, the date. Nothing from the paper itself is copied. It stays here and is not used for training: a person's papers are not training data, even as labels.
- **A bank card is left out.** Its photo is masked and its number is in the secrets store, so turning a card into a bill, or a bill into a card, has to go through Undo.

## Alternatives considered
- **Undo and file again, hidden behind one button.** The notes and reminders would have to be copied to a new document, and a stop in the middle would leave two or none.
- **Change the kind and keep the old fields.** Reminders are worked out from the fields, so a wrong kind would keep reminding about the wrong thing.
- **Move first, read later.** A paper that cannot be read as the new kind would then sit in a folder I did not mean.

## Consequences
- A change of kind takes as long as reading the paper does, and waits when the model is off.
- A locked PDF asks for its password again, because passwords are never stored.
- A paper whose file was edited or removed in Drive cannot be moved, and says so.
- A statement keeps the lines it was masked with. When a paper becomes a card statement, its new reading masks the long numbers; one that stops being a statement keeps its masks.
- Discarding a card that was undone leaves its entry in the encrypted secrets file. The app never deletes a secret; any KeePass app can.
