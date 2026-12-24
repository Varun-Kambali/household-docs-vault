# Architecture

## Overview

The vault is a web app that runs on my Mac. Files live in a `Family Vault` folder inside the folder that Google Drive for desktop syncs, so the phone can open them through the Drive app. The app reads and writes ordinary files there and keeps its own database on the Mac's disk. It never makes Drive API calls.

```mermaid
flowchart LR
  P[Phone: Drive scanner, recorder, installed app] --> D[(Google Drive: Family Vault)]
  D <-->|Drive for desktop sync| W[Inbox watcher and checks]
  UP[Card upload through the API] --> CI[Card intake]
  PH[Phone: Arca on the Home Screen] -->|Tailscale serve, HTTPS| GATE[Host check and sign-in gate]
  PH --> HELD[(Papers held on the phone while the Mac is away)]
  HELD --> GATE
  GATE --> API
  API --> ST[Staging: one paper per client id]
  ST --> Q
  W --> Q[Job queue in SQLite]
  Q --> R[Reader: Apple Vision lines, type call, fill, spelling snap, card masking]
  CI --> R
  R --> DEC[Decide: owner, folder, required fields, one question]
  DEC --> F[Filer: copy, verify, record, clear Inbox]
  DEC --> NAL[Needs a look]
  CI --> K[(Secrets.kdbx)]
  F --> K
  F --> REC[(Records in _system)]
  F --> DB[(App database on the Mac)]
  F --> IDX[(Search index: FTS5 and vectors)]
  F --> D
  G{{Card gate: is_card_photo}} -.-> F
  G -.-> API
  API[API on localhost, serves the web app] --> DB
  API --> Q
  API --> K
  WEB[Web app: search, viewer, lists, Inbox] --> API
  API --> PR[Prompt reading: qwen3:4b fills slots]
  PR --> RES[Resolve: people, dates, types by code]
  RES --> RET[Retrieve: filters, keywords, vectors, identifiers, RRF]
  RET --> IDX
  RET --> CMP[Compose: answer from stored fields and a located line]
  CMP --> API
  API --> PG[Page PNGs and line boxes]
  API --> REM[Reminders: worked out from stored dates and rules]
  REM --> DB
  F --> SJ[Summary job]
  API --> SJ
  SJ --> SUM[What we have summary, identifiers masked]
  SUM --> PDF[Person PDF, written only when changed]
  PDF --> D
  NIGHT[Nightly run after 02:00] --> BK[(Database copy in _system/backup)]
  NIGHT --> SJ
  BK --> D
  REM --> CAL[Calendar feed: private link per phone]
  REM --> PU[Push: one count a day]
  REM --> GS[Script in my Google account]
  GS --> GC[Arca calendar in Google]
  CAL --> PH
  PU --> PH
  GC --> PH
  LA[Launch agent at login] --> APP[One app process, one lock]
  EV[Evals and CI smoke run] -. replay recordings .-> R
  EV -. replay recordings .-> PR
  EV -. real worker and filer .-> F
```

Not built yet, and drawn in the plan only: tracing, and the draft, check screen and note of a doctor's visit (M5).

## Components

Built in M2:

- **Inbox watcher and checks.** Polls `Inbox`, ignores hidden and temporary names, and waits until a file's size and time have stopped changing, so Drive has finished syncing it. Then it checks that the file opens, is not empty, is a supported type and is not a duplicate by SHA-256. A file that fails goes to `Needs a look` with the reason.
- **Job queue and worker.** Items and their state live in SQLite. One worker runs one model-heavy job at a time so the models fit in 16 GB. A drive outage pauses work instead of ending files as gone.
- **Reader.** On the Mac only. Apple Vision, through `ocrmac`, returns each page's text with line positions ([ADR 0008](decisions/0008-reading-engine.md)). A type call to the local model reads that text, masked, and answers with a type; title cues check it ([ADR 0015](decisions/0015-document-type-from-text-and-title-cues.md)). qwen3-vl:4b, run through Ollama, then reads the page image and fills the type's JSON schema, copying dates, amounts and names as printed ([ADR 0009](decisions/0009-extraction-model-and-runtime.md), [ADR 0017](decisions/0017-values-read-as-printed-and-the-spelling-snap.md)). The app parses the dates and amounts, checks every field against its schema (dates are real dates, card and ID numbers pass their checksums), and the spelling snap fixes a misspelt name from the page's own text. qwen3:4b on the OCR text is the fallback when no vision model runs.
- **Card masking.** Card fields and stored line text are masked by card shape before anything is stored, and a card photo's number line is blacked out in the filed copy (ADR 0014).
- **Decide.** A pure function from a reading, the household and what is already filed to a decision: owner, linked people, folder, date, description, or one question. Owner rules, required fields and copy keys are per type ([ADR 0013](decisions/0013-who-owns-a-document-and-when-to-ask.md)).
- **Filer.** Copies the file to its folder, confirms the copy's SHA-256, writes the record JSON and the database rows, then clears `Inbox`. Every move writes its intent first, so a stop at any point is finished or rolled back by `recover` from the database and the files. Undo moves a file back and removes its record. Discard only deletes when another copy verifies by hash ([ADR 0012](decisions/0012-record-json-and-database.md)).
- **Secrets store and gate.** `Secrets.kdbx` is written only by the app. The master password unlocks it for 10 minutes in memory. Card photos that arrive while it is locked wait and are filed when it opens. One gate, `is_card_photo`, is asked by every route that serves, moves or files raw bytes ([ADR 0014](decisions/0014-secrets-in-the-filing-pipeline.md)).
- **API.** Python and FastAPI with Pydantic models at every boundary. It listens on localhost only and refuses cross-site posts and a body that grows past its limit. It lists activity and Inbox progress, the `Needs a look` questions and answers (one at a time or many), unlock, Undo, retry, document files and the card upload, and in M3 search, lists, page images and line boxes. It also serves the built web app from the same origin.
- **Evals and the CI smoke run.** A reading eval and a filing eval score the reader and the real worker on `eval-v1` ([ADR 0016](decisions/0016-synthetic-eval-set-v1.md)). Recordings of model answers let the filing eval, and a 22-document smoke run in CI, replay a run with no model.

Built in M3:

- **Search index.** SQLite FTS5 over each document's stored line text and fields, and an exact vector index (`qwen3-embedding:0.6b`, 1,024 dimensions) held in memory. Both are updated in the filer's own transactions and by embed jobs in the worker ([ADR 0018](decisions/0018-the-search-index-in-sqlite.md)).
- **Prompt reading.** `qwen3:4b` sees only the prompt and a fixed vocabulary and fills slots (intent, people, types, field, date phrase, place) as the words the prompt used ([ADR 0019](decisions/0019-the-model-reads-the-prompt-code-does-the-rest.md)).
- **Resolve.** Code turns the slots into a query: people from the household, dates from a date parser that knows the year end and the financial year, types from the type words, and the list cue with a question guard. Anything it cannot read is reported, never guessed.
- **Retrieve.** Filters on the stored fields, the keyword ranking, the vector ranking and, for an identifier-shaped word, a field-rows ranking, fused by reciprocal rank fusion into one row per document.
- **Compose.** Code writes the answer from the best row that fits the person and type, shows it only with a located line on the page, and otherwise says there is no direct answer and lists the closest files ([ADR 0020](decisions/0020-answers-from-fields-with-a-located-line.md)). Lists are returned with a sentence that says how the prompt was read, and each part can be changed without another model call.
- **Pages.** The server renders each page to a PNG and returns its line boxes, so the viewer needs no PDF viewer under the content security policy, and a card is drawn only from its masked copy ([ADR 0022](decisions/0022-the-apps-own-page-viewer.md)). PDFium draws one page at a time for the whole app, because two threads inside it at once stop the process ([ADR 0040](decisions/0040-one-pdf-page-at-a-time.md)).
- **Web app.** React, TypeScript and Vite, built once and served by the API from one origin with `default-src 'self'`: no fonts, scripts or images from anywhere else. Screens: search with the answer beside the page, a document viewer with the outlined line, lists and areas, and the Inbox with its questions, password and secrets dialogs. Types are generated from the API's own description. Keyboard first on the Mac; the phone layout is checked and the installable phone app is M4b.
- **Search eval.** `search-v1` and its runner score search on a synthetic vault of a split, with recordings of readings and vectors so CI replays a run with no model ([ADR 0021](decisions/0021-the-search-v1-eval-set.md)).

Built in M4a:

- **Reminders.** `reminders/rules.py` holds ten rules and their default leads. `compute` reads the filed documents and returns the reminders due to show, from the stored dates, the lead settings and a horizon (60 days by default). Only a reminder's state (done, snoozed) and the reminders I make with Remind me are stored. A reminder's key is document, rule, part and due date ([ADR 0023](decisions/0023-reminders-are-worked-out-not-stored.md)). Calendar links carry a short title and go to Google Calendar's create-event address.
- **Renewals.** One function, `replaced_by`, says which filed document a newer one replaces, and both What we have and Coming up ask it ([ADR 0026](decisions/0026-a-renewal-retires-the-document-it-replaces.md)).
- **Summary and PDF.** `summary/model.py` builds a page for each person and for Home, with identifiers masked to the last four and notes through one mask. `summary/pdf.py` draws it with reportlab and writes it only when its bytes change. A summary job in the worker rewrites every changed owner, and one owner's failure does not stop the others ([ADR 0024](decisions/0024-what-we-have-and-its-pdf.md)).
- **Nightly run.** After 02:00 each day (or at the first tick after the Mac wakes), the database is copied through SQLite's backup API into `_system/backup/`, 14 kept, and every page is written again.
- **Launch agent and lock.** `vault agent install`, `status` and `uninstall` manage a launchd plist. A lock file beside the database allows one app process at a time ([ADR 0025](decisions/0025-the-nightly-run-and-one-app-at-a-time.md)).
- **Screens.** Home (a board of what needs me, then the recently filed papers), the person page (an editable checklist, notes beside each document, the PDF), an area page, Coming up (groups, done, snooze, calendar link, lead settings), and Remind me on list results. The design is in [ADR 0027](decisions/0027-arca-home-board-and-person-colours.md) and [ADR 0028](decisions/0028-glass-surfaces-geist-and-two-morphs.md).

Built in M4b:

- **Access.** The app still listens on the Mac only. `tailscale serve` publishes it over HTTPS to my own devices. A request passes the body limit, then a host check, then the sign-in gate, then a same-origin check. The gate decides whether a request is the Mac or a phone; the Mac needs no sign-in, and through serve every `/v1` route except signing in needs a session of at most 30 days, bound to the Tailscale login it was made for ([ADR 0029](decisions/0029-sign-in-and-sessions.md)).
- **Phone app.** The same web app, installed to the Home Screen. A service worker keeps the app's own files so it opens with the Mac away, and never touches `/v1`, so no paper, name or answer is cached ([ADR 0030](decisions/0030-installable-app-and-the-shell.md)). Below 47.5rem the app renders a bottom bar and sheets in place of the sidebar ([ADR 0031](decisions/0031-phone-shell.md)), and the viewer zooms each page inside its own frame ([ADR 0033](decisions/0033-viewer-zoom.md)).
- **Add, held papers and staging.** Send first writes the paper to the phone's IndexedDB with an id of its own, then one sender uploads it, and only while the app is open. `POST /v1/papers` stages the pages into the queue the `Inbox` uses. A repeat with the same id returns the same paper, so a retry never files it twice ([ADR 0032](decisions/0032-add-and-held-papers.md)).
- **Calendar feed.** Each signed-in device can subscribe over Tailscale to `/cal/{token}.ics` (bound to its Tailscale login and stored only as a token hash), which renders an all-day transparent `VEVENT` for every non-overdue calendar reminder due in the next 365 days (done and snoozed reminders stay out). Each event holds a stable SHA-256 `UID` derived from the reminder key, `DTSTAMP`, `DTSTART`/`DTEND` (`VALUE=DATE`), `SUMMARY` passed through `calendar_title`, which removes runs of four or more digits (including ones with spaces, dots, slashes, hyphens or commas between the digits) and clips the title, and detects identifiers or amounts no other way; and a `DISPLAY` `VALARM` at 09:00 on each reminder lead still ahead, or on the due day when none is. An event carries no `DESCRIPTION`, `LOCATION`, `URL` or `ATTENDEE` and never a document id; each alarm's own `DESCRIPTION` repeats the tidied title.
- **Google calendar.** When it is connected, the worker looks once a minute and sends the full list of events to an Apps Script on a thread of its own, when the list differs from the last one accepted, when the last send failed, and once a night after 02:00. `gcal/events.py` builds one event per alarm day for the next 365 days, from every rule and Remind me, using only the title rule above, the person's name, the paper's label, its company or place, the due date, a fixed line on what to do, the "where is it kept" note without its numbers and a link with the document id; a reminder on a medical paper carries only a fixed title, the date and the link. `gcal/client.py` posts to `script.google.com`, follows one redirect to `script.googleusercontent.com`, and counts a send as done only when the script's counts add up. `gcal/sync.py` keeps a hash of the last accepted list and the growing wait after a failure. The state shows on Signed-in devices and in `vault calendar status --app` ([ADR 0036](decisions/0036-reminders-in-a-google-calendar.md)).
- **Push.** Once a day at or after 08:30 local time (catching up when the Mac wakes later, never twice a day), the worker sends one Web Push notification (padded to 1,024 bytes, signed with a P-256 VAPID key stored with mode 0600) to each signed-in phone that turned reminders on, saying only how many listed reminders are due within 7 days (overdue included), and nothing when 0 are due; tapping it opens Coming up. The Mac sends only over HTTPS to `.push.apple.com`, `fcm.googleapis.com`, `updates.push.services.mozilla.com` and `.notify.windows.com`, and removes subscriptions on sign-out or 404/410. Document titles, IDs, dates and secrets are never in the payload, and endpoints, keys and hosts are never written to logs.

Built in M4c:

- **Correcting a filed paper.** `Filer.relocate` moves a filed paper under the same id. The complete new record is saved in the item's row before the file moves, so a stop is finished from that row alone. A change of kind first runs a reading job whose result waits in `retypes` until it is confirmed ([ADR 0037](decisions/0037-correcting-a-filed-paper.md)).
- **What was typed.** Notes, own reminders and marks are kept in `kept_typing` by the file's SHA-256 when a filing is undone, put back when that content is filed again, and dropped when it is discarded.
- **People.** `HouseholdBook` changes the household one step at a time: `household.json` first, then the database in one transaction with a row in `moves` for each paper that has to go, then the shared list. The worker moves one paper per job, removes an old folder once it is empty, and tries papers that are outside their person's folder again at each start ([ADR 0038](decisions/0038-people-in-the-app.md)).
- **Who may change a paper.** The sign-in gate puts the phone and its person in a context variable for the request. One check on the whole app looks the route up in the table in `api/who_may.py` and compares the paper's owner. The activity log reads the same variable, so a step is stored with the name and the phone ([ADR 0041](decisions/0041-who-may-change-a-paper.md)).
- **Removing a filed paper.** `Filer.remove` saves that it is removing before it moves the file to the trash, so a stop is finished at the next start.
- **Share to Arca.** On Android the service worker answers a share, keeps the files in IndexedDB and opens Add. The Mac answers the same address only when no worker is running, and keeps nothing ([ADR 0039](decisions/0039-share-to-arca.md)).

Built in M5, so far:

- **Listener.** On the Mac only, a program of its own with its own environment. Whisper large-v3-turbo, through `mlx-whisper`, turns a visit recording into numbered sentences with their start times, with the long silences left out first ([ADR 0042](decisions/0042-a-listener-of-its-own.md)).
- **Hearing job.** A filed recording gets a visit and a `hear` job in the same queue as the papers, so one of them runs at a time; before it listens, the app has Ollama unload the page reading model, and a card upload ends the listener until the card is read. The sentences go into the database, are not searched, and are deleted with the recording. The visit then waits as `drafting`, or as `no_visit` when fewer than 20 words were heard ([ADR 0043](decisions/0043-what-was-heard-of-a-visit.md)).
- **Drafting job.** A `draft` job in the same queue asks a small local model about the sentences, one question per field, and code keeps only what the named sentences say. The draft is stored with the visit, which then waits as `to_check`. While Ollama is off the visit stays `drafting`; a model that does not answer is tried again and then given up, and the visit is still to be read ([ADR 0044](decisions/0044-how-a-visit-is-drafted.md)).

  | Table (schema 13) | What a row holds |
  |---|---|
  | `visits` | The recording, its state and why it waits or failed, the draft and the answers, whether the room was noisy, the parts not heard, whether the day came from the file, the prescription, the note, who confirmed it and when. Owner and day are filled when the recording goes |
  | `sentences` | A visit's sentences: number, start and end in seconds, text, and whether it can be used |

Planned:

- **Checkup (M5).** The draft's medicines are compared with the visit's prescription, and one that the paper does not settle waits for my confirmation ([ADR 0011](decisions/0011-transcription-model.md)).
- **PDF writer for checkups and medical histories (M5).** The What we have PDF and the emergency sheet exist already.
- **Tracing.** Local tracing of each pipeline run and search, with IDs masked and secrets never recorded.

## Data flow for one search

1. I type in the box. The quick finder runs on every keystroke with no model call: keywords and vectors, fused, as rows with type, person, key fields and path.
2. On Enter the full search runs. `qwen3:4b` reads the prompt into slots, code resolves them, and the app either looks up one value, finds a document or lists documents.
3. Retrieval filters on the stored fields and fuses the keyword and vector rankings.
4. Compose writes the answer from the best row that fits the person and type, and finds the line on the page that prints it.
5. The screen shows the answer beside the page, with the line outlined and its path. A list shows its sentence, with each part a menu. When nothing supports an answer, it says so and shows the closest files.
6. The prompt is never stored or logged; only its length reaches a log.

## Data flow for one document

1. A paper is scanned with the Drive app on the phone into `Inbox`, or an invoice PDF is saved there.
2. Drive for desktop syncs it to the Mac. The watcher waits for the sync to finish, then checks the file and fingerprints it.
3. A job is queued. The reader renders page images, extracts text with the position of every line, asks the model for the document type from that text, and fills the fields for that type from the page image.
4. Anything secret is taken out of the reading and written to `Secrets.kdbx`, and card numbers are masked in everything that is stored.
5. The decision step works out whose it is. If the type is doubtful, a name matches nobody or two people, or required fields are missing, the file moves to `Needs a look` with the reason and the app asks one question.
6. Otherwise the filer copies the file to `<Person>/<Area>/<date> <name>.<ext>`, confirms the copy's fingerprint, writes `_system/records/<id>.json`, updates the database and the index, and removes the file from `Inbox`.
7. Reminders come from the extracted dates when Coming up is read, and the owner's What we have PDF is rewritten by a summary job.
8. Every step is written to the activity log in the database and to `_system/log/<YYYY-MM>.csv`.

## Where data lives

| Data | Where | Why there |
|---|---|---|
| Original and filed documents | `Family Vault/` in the Drive-synced folder, unencrypted | The phone opens them through the Drive app |
| One JSON record per document (type, person, fields, page boxes) | `Family Vault/_system/records/` | The database can be rebuilt from the files and these records |
| Activity log | `_system/log/`, one CSV per month | Readable on the phone |
| App database (people, documents, pages, line boxes, fields, events, reminders, checkups, history entries, secret entry IDs, settings) | The Mac's disk, outside Drive | Sync tools corrupt live SQLite files |
| Papers sent while the Mac is away | The phone's IndexedDB, until the Mac confirms them | A closed app or an ended session loses nothing |
| Files shared to Arca and not sent yet | The phone's IndexedDB, until they leave Add or I sign out | The next share replaces the open page |
| People and the names printed on their papers | `household.json` on the Mac, copied to the database | The file can be read and mended without the app |
| Kinds I corrected (from, to, date) | The app database | Nothing from the paper is copied |
| Sign-in sessions, calendar links, push subscriptions | The app database; session ids and calendar tokens only as SHA-256 hashes | A copy of the database opens no session and no feed |
| The Google calendar script's address and secret | A file beside the app config with mode 0600; the script keeps only the secret's hash | Together they allow changes to that one calendar |
| What was heard of a visit | The app database, until its recording is removed or undone; also in the nightly copies made before then, until those 14 have rotated out | It is not searched and no file of its own is made of it |
| Nightly database copy | `_system/backup/` | A restore point that Drive keeps safe |
| Card numbers, CVV, PINs, passwords | `Secrets.kdbx`, written only by the app | Encrypted with a master password; opens in any KeePass app |
| Real vault path and app config | The installed app's local config on the Mac | Never in this repository |

## Threats and what the design does

| Threat | What the design does |
|---|---|
| A document carries instructions ("ignore previous rules...") | Document text is data. Models only fill fixed schemas; nothing a document says triggers an action; outputs are validated |
| Secrets leak into plain storage or a model | Secrets go only to `Secrets.kdbx`; one gate keeps raw card photos from being served, moved or filed; a leak scan covers the vault, database and logs on every eval run (ADR 0014) |
| Someone else on a network the phone uses | The app is not on the public internet; only my Tailscale devices reach it, over HTTPS, and it needs sign-in |
| Lost or stolen phone | Sign the device out from the Mac or another phone, which ends its session, calendar links and push, then remove it from Tailscale; secrets need the master password |
| Lost or stolen Mac | Setup checks that FileVault disk encryption is on; the KeePass file needs the master password |
| My Google account is broken into | Plain documents are readable (an accepted trade-off, ADR 0002); `Secrets.kdbx` is not. The README recommends 2-step verification on the Google account |
| Someone finds the calendar script's address | Each request needs a 256-bit secret, and the script can only touch the calendar it made (ADR 0036) |
| A misread document filed in the wrong place | Rules send doubtful files to `Needs a look` (ADR 0013); Undo; the misfiling rate is a tracked eval metric (0 silent misfiles per 100 on the test split) |
| A search answers from someone else's document | An unknown person declines; an answer needs a located line and a row that fits the person and type; the soft place filter is a known gap (ADR 0020) |
| A card number typed into the search box | Masked to its last four once complete, in the address and before any model sees it; the digits before it is complete are a known window (ADR 0020) |
| Real data reaches the public repo or a cloud model | The repo holds code and synthetic data only; the cloud comparison runs only on the synthetic set and refuses the real vault path |
| Another web site posts a file to Arca on a phone | A shared file only waits in Add; nothing is sent without a tap on Send (ADR 0039) |
| Accidental loss | Originals are never changed; Undo; nothing is deleted outside Drive's own trash without a confirm |

## Decisions

The reasoning behind the main choices is in `docs/decisions/`:

- 0001 The app runs only on my Mac
- 0002 Files live in Google Drive through the desktop app
- 0003 Search, not chat
- 0004 Secrets go in a KeePass file
- 0005 The phone reaches the app over Tailscale
- 0006 The database stays on the Mac
- 0007 The fine-tune uses PyTorch on a free GPU
- 0008 Pages are read with Apple's built-in text recognition
- 0009 Fields are filled by a small vision model reading the page image
- 0010 The fine-tune path: LoRA in PyTorch, merged and converted to GGUF for Ollama
- 0011 Visits are transcribed on the Mac, and no medicine is saved on the transcript's word alone
- 0012 One record file per document, and a database on the Mac that the records can rebuild
- 0013 Who owns a document, where it goes, and when the app asks instead
- 0014 How secrets are kept out of everything the filing pipeline writes
- 0015 The document type comes from the page's text, and title cues only check the model
- 0016 A synthetic eval set of 50 document types, scored once on a held-out split
- 0017 Values are read as printed and converted by code, and spelling slips are fixed from the page's own text
- 0018 The search index lives in SQLite, with exact vectors held in memory
- 0019 The model reads the prompt, and code works out the rest
- 0020 An answer comes from stored fields and a located line, or the app says there is none
- 0021 The search-v1 eval set, tuned on validation and scored once on test
- 0022 The app draws the page itself: server-rendered PNGs and the line outline
- 0023 Reminders are worked out from the stored dates, and only their state is stored
- 0024 What we have: one masked summary, shown on screen and drawn to a PDF
- 0025 The nightly run, the launch agent and one app at a time
- 0026 A renewal retires the document it replaces
- 0027 Arca: a home board and a colour for each person
- 0028 Glass surfaces, Geist and two morphs
