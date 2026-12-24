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
- **The paper stays filed whatever happens.** A listener that is not set up, or a file that is not there, leaves the visit waiting until the next start. A listener that crashes gets one more go, because a Mac that slept in the middle runs past the time limit. After that the visit says it failed.
- **A listener never outlives its use.** It is ended when the app stops or the recording goes, and the visit is heard from the start next time. It also ends itself at a time limit, or when the app that started it is gone.
- **The log names the paper only.** No word of a recording reaches the activity log or the program's log.

## Measured
By hand on this Mac (M5, 16 GB), 2026-12-24, with the real model and a real worker over the made-up visits, the app and Ollama running as usual:

| Case | Time | Listener's peak memory | Swap |
|---|---|---|---|
| Five visits of about 4 minutes, no page reading model loaded | 16 to 25 s each | 3.2 GiB | None |
| One visit again, no page reading model loaded | 17 s | 3.2 GiB | None |
| The same visit right after a paper was read | 21 s | 3.1 GiB | 1.2 GiB written out; swap in use went from 1.1 to 2.4 GiB |
| Two hours in one recording | 9 min 12 s | 4.8 GiB | None |

The small embedding model (1 GB) was loaded in every case. Ollama keeps the page reading model (4.2 GB) for ten minutes after the last page, so running one job at a time keeps the two from working together, not from being in memory together. I have not changed that.

## Alternatives considered
- **A transcript file in the vault.** The phone could open it, and it would sync to Drive as plain text that stays behind when the recording is removed.
- **Index the sentences for search.** It would make an old visit easy to find, and it would let unchecked words answer a question.

## Consequences
- The nightly copy of the database in `_system/backup/` holds the sentences. A removed recording's sentences stay in those copies until the 14 newest no longer include them.
- A two hour recording holds the queue for about nine minutes: papers that arrive while it is heard are read after it, and the nightly run, the notification and the calendar check wait as well.
- A visit heard just after a paper can push the Mac into swap (above).
- A card uploaded from the Cards screen is read at once, outside the queue, so that one reading can run beside the listener.
- A visit that failed is not tried again by itself.
- An older version of the app cannot open a database of schema 13.
