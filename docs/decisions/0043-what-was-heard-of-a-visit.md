# 0043. What was heard of a visit stays in the database and goes with the recording
Date: 2026-12-24 · Status: accepted

## Context
The listener ([ADR 0042](0042-a-listener-of-its-own.md)) turns a recording into sentences. Those sentences are what a doctor said about one of us, which makes them more sensitive than most of what I file, and the draft, the check screen and the note all have to read them.

## Decision
- **Two tables in the app's database on the Mac** (schema 13). `visits` has one row for each filed recording; `sentences` has what was heard, with its numbers and times. Nothing is written beside the recording or into its record file.
- **Not searched.** No search table and no vector is made from a sentence, so nothing that was said turns up in a search, a list or a summary. The note that is confirmed later is the paper that can be found.
- **It goes with the recording.** Removing the recording, or undoing its filing, deletes its sentences in the same transaction as the document. A visit nobody confirmed goes too. A confirmed visit stays, with its draft, its answers, whose it was and the day.
- **One truth for whose it is.** While the recording is there, the visit's owner and day are the paper's. They are copied onto the visit only when the recording goes, so moving a paper to someone else moves its visit.
- **A job of its own.** A filed recording gets a visit and a `hear` job, including recordings filed before this. One job runs at a time, so the listener never runs while the worker reads a paper. The job passes no word list, because what is heard is later compared with the prescription.
- **The paper stays filed whatever happens.** Only a listener that is not set up waits for the next start. Before a recording is heard its file is compared with the hash it was filed with, because half a file often still opens. A file that is missing or different, a disk that is full, a conversion that runs out of time and an error of the disk or of Drive are tried again, eight goes over about half an hour; then the visit says it failed, once. Waiting for the vault folder, for a move or for a card is not a try. A listener that stops early gets one more go, whatever went wrong before, because it can be ended for memory or killed from outside; if it stops early again, the visit says it failed. A file that does not open although it is the one that was filed, or a recording over two hours, fails at once.
- **The page reader comes first.** Before the listener starts, the app asks Ollama to unload the page reading model (`keep_alive` 0; a model that is not loaded stays unloaded, and a failure is ignored). A card uploaded from the Cards screen ends a running listener, and the visit is heard after it.
- **A listener never outlives its use.** It is ended when the app stops or the recording goes, and the visit is heard from the start next time. It also ends itself at a time limit, or when the app that started it is gone.
- **The log names the paper only.** No word of a recording reaches the activity log or the program's log. A hearing has a step of its own there, so it is never counted as a filing and never takes the filing's buttons.
- **Removed means overwritten.** SQLite and its search index are set to overwrite what they delete (`secure_delete`), and the nightly copy is rebuilt before it is written, for sentences and for every paper's lines. The write-ahead log is emptied after a removal or an undo; if another reader is on the database then, at a later write or before the nightly copy. Emptying it adds about 2 ms to a removal at 3,000 papers.

## Measured
By hand on this Mac (M5, 16 GB), 2026-12-24, with the real model and a real worker over the made-up visits, the app and Ollama running as usual:

| Case | Time | Listener's peak memory | Swap |
|---|---|---|---|
| Five visits of about 4 minutes, no page reading model loaded | 16 to 25 s each | 3.2 GiB | None |
| One visit again, no page reading model loaded | 17 s | 3.2 GiB | None |
| The same visit right after a paper was read | 19 s | 3.2 GiB | None written out |
| Two hours in one recording | 9 min 12 s | 4.8 GiB | None |

The small embedding model (1 GB) was loaded in every case and is left there. Ollama keeps the page reading model (4.2 GB) for ten minutes after the last page. With it left in memory, the visit after a paper took 21 s and pushed 1.2 GiB out to swap, so the app now unloads it first; the row above is measured that way.

With the app killed (`kill -9`) while a real visit was being heard, the listener ended 0.7 s later when killed as the model was loading, and 0.1 s later when killed 8 s in.

## Alternatives considered
- **A transcript file in the vault.** The phone could open it, and it would sync to Drive as plain text that stays behind when the recording is removed.
- **Index the sentences for search.** It would make an old visit easy to find, and it would let unchecked words answer a question.

## Consequences
- The nightly copy of the database in `_system/backup/` holds the sentences. What is removed is gone from the app at once; it stays in the copies made before the removal until the 14 newest no longer include them. What Drive itself keeps of a deleted file is outside the app. A copy is now a plain database file, without the write-ahead setting of the live one.
- A two hour recording holds the queue for about nine minutes: papers that arrive while it is heard are read after it, and the nightly run, the notification and the calendar check wait as well.
- The first page read after a hearing loads the model again, which adds a few seconds to it.
- A visit that failed is not tried again by itself.
- An older version of the app cannot open a database of schema 13.
