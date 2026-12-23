# Case study: Household docs vault

Updated at the close of M3 (search), with M4a and the Arca redesign added. Every number comes from a results file in `evals/results/`; numbers for later milestones are still [brackets].

## Why: the problem
I keep my family's papers: insurance policies, warranty cards and bills, IDs, home and vehicle papers, work papers, cards and medical records. They arrive on paper from shops and as invoices from online orders, and they end up scattered. There is no single place to put them and nothing that sorts them, so finding one means digging.

The worst moment is not a lost warranty. An Instagram reel about families in India scrambling after a parent dies made it clear: nobody knows which policies, accounts and property papers exist, or where they are. Folders and Drive's own search do not solve that, because nothing reads the documents, nothing says what is missing, and nothing reminds anyone before a policy lapses.

## Why I built it
I wanted to solve that problem for my own family, and I wanted a project that shows a whole application, not one clever model call: document AI on local models, search that cites its source, privacy design for data I would never put on a hosted demo, and a real frontend. I also wanted to fine-tune an open-weight model and measure it honestly against the base model and a cloud model, which my other projects do not cover.

## What: the solution
I drop a document in one folder, or send it from a phone. The app reads it on my Mac, files it under the right person in a Google Drive folder, pulls out the fields that matter, and reminds me before anything runs out. I find any document from a short prompt, and the app shows the exact file, page and lines the answer came from. A recorded doctor visit becomes a checkup document, and each person gets a medical history document. Card details and passwords live in an encrypted file.

In scope: insurance, purchases and warranties, identity papers and cards read in full; home, vehicle, work, education and tax papers read lightly (type, dates, key numbers); medical checkups and history; reminders; phone access. Out of scope: bank accounts, investments, loans and wills, accounts per person, languages other than English, and a hosted demo. I drew the line there so that the first version covers the papers I use most and can be finished and tested.

## Who and where: users and fit
One household. I keep the papers, and family members appear in the vault as people. It runs on one Mac. Two phones, an Android phone and an iPhone, reach it over a private network and sign in with one household password.

At a larger scale the same pipeline would need real users and permissions, a server instead of a laptop, and a way to share a vault between people. None of that is in scope.

## How: design and trade-offs
The app watches an `Inbox` folder, reads each file with local models, checks the output by code, and files the document in a folder that Google Drive for desktop syncs to the cloud. A SQLite database on the Mac, rebuildable from a record file per document, drives search and reminders. The diagram and data flow are in [docs/architecture.md](architecture.md).

The decisions that matter, each with the alternative that lost:

- **Runs only on my Mac.** No hosted demo, because the data is the point. [ADR 0001](decisions/0001-runs-only-on-my-mac.md).
- **Files live in Drive through the desktop app.** No Google Cloud project and no API code. [ADR 0002](decisions/0002-files-live-in-google-drive.md).
- **Search, not chat.** Short prompts that land on a file and a page. [ADR 0003](decisions/0003-search-not-chat.md).
- **Secrets in a KeePass file.** An open format with a master password, not home-made encryption. [ADR 0004](decisions/0004-secrets-in-a-keepass-file.md).
- **Phone over Tailscale.** Search away from the Mac without a public server. [ADR 0005](decisions/0005-phone-over-tailscale.md).
- **Database on the Mac.** Sync tools corrupt live database files. [ADR 0006](decisions/0006-database-on-the-mac.md).
- **Fine-tune in PyTorch.** I train the fine-tune in PyTorch with LoRA on a free Colab or Kaggle GPU, because that is what the job listings ask for. [ADR 0007](decisions/0007-fine-tune-in-pytorch.md).

The first milestone measured the models before any app code was written, each against a rule set before the run:

- **Reading pages with Apple's built-in text recognition.** It found 96.1% of the true lines on phone photos at 0.22 s a page. PaddleOCR was as accurate but took 10.8 s a page and 6.2 GB of memory. [ADR 0008](decisions/0008-reading-engine.md).
- **A vision model fills the fields.** qwen3-vl:4b reading the page image got 94.2% of fields exactly right on photos, against 86.7% for a text model reading the OCR output. The text model took 6.2 s a document against 35.0 s (medians), but filing runs in the background, so I took the accuracy. [ADR 0009](decisions/0009-extraction-model-and-runtime.md).
- **The fine-tune path works before the fine-tune.** A 20-step LoRA run on the Mac went all the way to a converted model that Ollama loads and that reads a held-out page, so M6 starts from a path that works. The same run on a free Colab T4 reached a loaded model too, with a 6.39 GiB GPU peak and no slowdown; it trained in emulated bf16 until a one-line fix, so its 35 s steps are not the T4's real pace. [ADR 0010](decisions/0010-fine-tune-path.md).
- **Medicine names are checked, not trusted.** I tested five speech models on 160 clips of real Indian speakers. The best one lost or garbled about one medicine name in four, and giving a model a list of names made one of them write medicines nobody had mentioned. So the prescription or a person settles every medicine in a checkup, and the transcript that is compared with the prescription is made without a list. [ADR 0011](decisions/0011-transcription-model.md).

Models only fill fixed schemas and code checks every output. Text inside a document is data and never an instruction.

M2 built the app from the Inbox to a filed document, and measured it on a synthetic set of 187 held-out test documents. The decisions from it:

- **One record file per document, and a database rebuildable from them.** The record sits in Drive next to the document, so it holds no secret and only masked line text. [ADR 0012](decisions/0012-record-json-and-database.md).
- **Ask rather than guess.** Each type has an owner rule and a list of required fields. A name that matches nobody, two people tied, a missing field or a type the title disagrees with makes the app ask one question. A marriage certificate that reads with one name asks, because the first validation run filed one silently. [ADR 0013](decisions/0013-who-owns-a-document-and-when-to-ask.md).
- **Secrets behind one gate.** I first guarded the places where the model should put a card number. The end-of-milestone review found it could put one anywhere, and fixing routes one by one took four rounds, each finding another way to the raw photo. Now one check on a file's SHA-256 is asked by every route that serves, moves or files raw bytes, and a test fails if a new route skips it. [ADR 0014](decisions/0014-secrets-in-the-filing-pipeline.md).
- **The type comes from the page's text, and title cues only check it.** A cue can send a document to a question, never pick its type. [ADR 0015](decisions/0015-document-type-from-text-and-title-cues.md).
- **A synthetic set split by base document**, tuned on one split and scored once on the other. [ADR 0016](decisions/0016-synthetic-eval-set-v1.md).
- **Read as printed, convert in code, snap spelling from the OCR text.** [ADR 0017](decisions/0017-values-read-as-printed-and-the-spelling-snap.md).

M3 built search and the screens, and measured them on a second synthetic set of 210 questions a split. The decisions from it:

- **The index lives in SQLite and the vectors are scanned exactly.** Keyword search over each document's stored lines and fields, `qwen3-embedding:0.6b` vectors held in memory, and reciprocal rank fusion, plus a ranking of its own for identifier-shaped words so an IMEI or a policy number is found by its digits. [ADR 0018](decisions/0018-the-search-index-in-sqlite.md).
- **The model reads the prompt, and code works out the rest.** `qwen3:4b` copies the prompt's words into slots; code decides who the people are, what the dates mean and which types are meant, from closed vocabularies. It is the same lesson as the spelling snap: the model points at words, and code converts them. I picked the 4 billion model over the 8 billion one because it was faster and smaller and, once code repaired the people slot, not less accurate. [ADR 0019](decisions/0019-the-model-reads-the-prompt-code-does-the-rest.md).
- **An answer is composed by code and shown only with a located line.** If no line on the page prints the value, or the question names someone outside the household, the app says there is no direct answer and shows the closest files. [ADR 0020](decisions/0020-answers-from-fields-with-a-located-line.md).
- **A search eval set, tuned on validation and scored once on test.** [ADR 0021](decisions/0021-the-search-v1-eval-set.md).
- **The app draws the page itself,** as a PNG from the server, so the viewer needs no PDF viewer and a card is drawn only from its masked copy. [ADR 0022](decisions/0022-the-apps-own-page-viewer.md).

The web app is React and TypeScript, served by the API from one origin with no outside fonts, scripts or images. I designed it from a written brief (calm, precise, private; looks like Preview and Finder, not a dashboard), and the reasons for each colour, type and spacing choice are in [docs/design-rationale.md](design-rationale.md). Two things changed in the build because I used the screens: the sidebar listed the twelve areas as one-click lists, so browsing needs no typing and no model, and the answer now says in words how the app read the question, so a misread shows. After M4a I redesigned the whole interface; it is described below, after the M4a decisions.

How the search work went wrong first, and what I changed:
- The first search eval counted a find about an unknown person as declined, while the screen showed other members' files with no notice. The end-of-milestone review caught it, so the app now declines such a find and the eval reads only what the route returns.
- With the vectors off, keyword search found nothing for any prompt of two or more words, because it needed all the words in one line. I added an any-word fallback, ranked by BM25, that joins only when the vectors give no hits.
- My first fix for card numbers in a prompt also hid real IMEIs. Now only card-shaped runs are masked, and identifier fields are also indexed by their last four digits.
- The reading step took a month word out of a shop name ("Jan Aushadhi" read as January). The date backstop now skips words that belong to a stored place.

The tuning story, all on the validation split: the first run got 86.5% of photo fields exactly right against a target of 92%. 38 of the 72 misses were the model converting dates and amounts the app already knows how to parse, so I changed the prompt to copy them as printed and let code convert them (96.7%), then added a line to the type guide for lab reports mistaken for scan reports (97.6%). The rest were one-letter spelling slips in names that Apple Vision had read correctly, so after the test run I added a step that takes the OCR spelling when the model's value is a near match (99.4% on validation). That step was measured on the test split once, by replaying the recordings of the test run, with no model call.

## Results
Test split of eval-v1, 187 documents (59 clean PDFs, 59 photos, 59 scans, 10 locked PDFs). Copied from `evals/results/summary.md`, which replays the test run's committed recordings through the final code:

| Measure | Result |
|---|---|
| Type accuracy | 100.0% |
| Person accuracy (documents with a named person) | 100.0% |
| Fields exactly right, all documents | 99.4% |
| Fields exactly right, clean PDFs | 99.1% |
| Fields exactly right, scans | 99.4% |
| Fields exactly right, locked PDFs | 100.0% |
| Line recall on photos | 98.5% |
| Silent misfiles per 100 documents | 0.00 |
| Needs a look, documents that should file | 0.0% |
| Needs a look, all documents | 13.9% |
| Seconds per photo, median and maximum | 51.12 and 112.042 |

Filing, with the real worker and recorded readings: placement equals the decision on 100.0%, exact copies caught 100.0%, 0 wrong merges, 0 secrets found by the leak scan, 0 values stored for CVV.

What these numbers do not show. The test run itself was made before the spelling snap. The live numbers are lower on the same documents: fields exactly right on photos 96.7%, person accuracy 92.4%, silent misfiles still 0, and 19.8% of all documents asked about (`evals/results/2026-11-20_reading_test_bcfd85d.json`). Every person miss in the live run was a name the model misspelt, and the app asked about each one; none was filed wrong. The table above is the replay with the snap (`..._b2a1fde.json`), and it is a replay, so a field made of a long digit run (an acknowledgement number) scores wrong in it even where the live read was right. The seconds are the live run's: median 50.6 over all documents, 12 of 187 took over a minute (long medical lists), and the slowest took 112 seconds. Every number is on synthetic pages.

### Search (M3)

Test split of `search-v1`: 210 questions (100 lookups, 50 finds, 40 lists, 20 with no answer) on a vault of 177 synthetic documents. One live run on 2026-11-28, commit 93a99db, Apple M5 with 16 GB, `qwen3:4b` and `qwen3-embedding:0.6b`. The file is `evals/results/2026-11-28_search_test_93a99db.json`, and the recordings behind it are in `evals/recordings/search-v1/test/`. The reading prompt, the vocabulary and every threshold were tuned on the validation split, and this was the only run on the test split.

| Measure | Result |
|---|---|
| Right document first, lookups and finds (150) | 98.0% |
| Right document in the first three | 100.0% |
| Quick finder, right document in the first three | 94.7% |
| Lookups answered right (100) | 90.0% |
| Answers whose page and line are the true ones (91 answers) | 100.0% |
| Lists read into the right people, types, date field, range and place (40) | 82.5% |
| List rows, precision and recall | 81.4% and 87.5% |
| Questions with no answer that the app declined (20) | 85.0% |
| Answerable questions the app declined (150) | 8.7% |
| Seconds for a full search, median and 95th percentile | 3.24 and 3.84 |
| Seconds for the quick finder, median | 0.038 |
| Secrets found by the leak scan, search tables included | 0 |

Split by where the documents come from: the 31 lookups about `eval-v1` documents, which also depend on the M2 reading, are answered right 83.9% of the time, and the 69 about the extra documents 92.8%. The 14 list questions on the extra documents are read right 92.9% of the time and the 26 on `eval-v1` 76.9%. Five test prompts are also in validation (`seen_in_val`); all five were answered right, and every target still clears without them. Every search target in [requirements](requirements.md) passes.

What these numbers do not show. They are on synthetic documents and template-made questions, so they say how the app behaves on this kind of paper and prompt, not on mine. The first search after loading the model took 8.5 s, which a median hides. With Ollama off, the quick finder still works by keywords, but with the right document first for only 52.7% of lookups and finds and in the first three for 83.3%.

The targets are in [docs/requirements.md](requirements.md), with the M2 and M3 values beside each. Before the first stable release I will run the app on [20 to 30] of my own documents and publish counts only, never a value or a file name.

## Limits, and what better inputs would change
The scores are on synthetic documents, and real Indian layouts differ, so the real-document check at the end is what shows whether they hold. The 9 most-used types have hand-drawn templates; the other 41 share a generic form layout, and the test split holds one base document of each of those, so a single odd document moves a type's score a lot. The photos are the clean pages put through a perspective transform and blur in code, not taken with a phone. The type cues and guide were written with these forms in view, so 100% type accuracy says little about a real cover page.

The spelling snap works only when Apple Vision has the right spelling; where it does not, the app asks. The test re-measure was a replay, which masks long digit runs, so one field type scores lower there than it did live.

On secrets: a card photo dropped in Drive's `Inbox` stays there, as Drive holds it, until its question is answered, and I do not count that as a leak. A lone card back is filed without its CVV reaching KeePass. The local type call can see a card back's CVV. A paper once misread as a card front can only be filed as a card or discarded. Masking by card shape misses a number split across two lines or damaged by OCR, and it masks card-shaped policy numbers. Drive keeps deleted files in its trash for 30 days. The full list is in [ADR 0014](decisions/0014-secrets-in-the-filing-pipeline.md). A card number copied on an Android phone can stay in the keyboard's own clipboard history until the person deletes it; the app cannot clear that, so it says so.

Search limits (M3), all measured or found in the review of the milestone:
- **Bare prompts can be read as a find instead of a list.** While tuning, the misses were mostly a lone place name after the word "documents" and a typo in the cue word ("poliies"). Seven of the 40 test lists missed on a wrong slot. The target is 80%, down from 90% (see [requirements](requirements.md)).
- **A bare outsider's name is not caught.** "Meera's PAN card" declines, because the possessive marks a person, but "Meera PAN card" does not, and may answer from a member's PAN. A rule that caught it made the app decline too many answerable questions.
- **The soft place filter.** Place, area and date range rank and shape a list but do not stop a lookup from answering. A shop the vault does not hold can be answered from another shop's invoice. I left it so a typo in a place does not decline an answerable question, and it goes to the next version of search.
- **The typing window for card numbers.** A card number typed into the box is masked once it is complete, but the digits before that reach the address bar and the quick search. Nothing is stored or logged.
- **Single-page development data.** The synthetic vault I used to check the screens has one page per document, so the viewer's lazy page loading for a long PDF is covered by a unit test and not by a live check.
- **The Inbox activity list is not yet one row per file.** Clicking a marked field in the viewer now moves the page to its line (M4a); one row per file waits for a later milestone.
- **The What we have PDF is Latin-1 only.** It uses Helvetica, so a name or note in Devanagari or another script prints as "?". The screen shows it correctly. A font that covers those scripts would fix it.
- **Notes and reminders follow the file, not the paper.** They come back after an Undo when the same file is filed again. A new scan of the same paper is a different file and starts empty.
- **The launch agent is checked on one Mac only.** The tests use a stand-in for `launchctl`; the real check was one install on my own Mac on 2026-12-02, a log-out and log-in, after which the agent had started the app by itself.
- **Arca's limits.** Pins are stored per browser and a seventh person reuses the first colour (see the redesign section).
- **M4a has no scores.** The reminder and summary rules are covered by tests, and no eval set measures them.
- **Synonyms need the vectors.** A word the page does not print ("fridge") is found only by the embedding model, and the keyword fallback misses it.

Everyday views (M4a), what I built and why:
- **Reminders are worked out, not stored.** Each rule (policy renewal, passport, warranty end and so on) reads a date from a document's stored fields when the list is asked for. Only what I did to a reminder (done, snoozed, or made by Remind me) is stored. A corrected date, an undone filing or a changed lead time moves the list with no stored copy to keep in step ([ADR 0023](decisions/0023-reminders-are-worked-out-not-stored.md)). Reminders reach me as a Coming up list and a Google Calendar link with a short title that has no digit run of four or more, so nothing sensitive leaves the Mac.
- **What we have, shown and printed from one masked summary.** One model builds a person's page (what needs attention, then rows by area), and the screen and the PDF both draw it. Identifiers show their last four characters, my typed notes go through the same mask, and the PDF is written only when its bytes change ([ADR 0024](decisions/0024-what-we-have-and-its-pdf.md)).
- **A nightly run and a launch agent.** Once a day after 02:00 the app copies its database with SQLite's backup API into the vault, keeps the 14 newest copies, never copies `Secrets.kdbx`, and writes the pages again. A launch agent starts the app at login, and a lock file stops a second copy of the app from taking the first one's jobs ([ADR 0025](decisions/0025-the-nightly-run-and-one-app-at-a-time.md)).
- **A renewal retires the document it replaces.** I first kept every document separate, and the end-of-milestone review showed last year's policy staying Expired for ever and ten paid bills giving ten Expired rows. Now only papers whose date means "stops being valid" can run out, and a newer document of the same kind retires the older one, matched by registration number, owner or policy number depending on the type ([ADR 0026](decisions/0026-a-renewal-retires-the-document-it-replaces.md)).

### The redesign: Arca

**Why.** The first UI worked but looked crude. It opened on search and had no home, so nothing said what needed doing. The sidebar was a flat list of sixteen links, and "Needs you" was a list that was hard to follow. The app had no identity. For a vault of a family's most important papers, I wanted something as familiar as Finder and Google Drive, re-engineered rather than copied, that does not look like a template ([ADR 0027](decisions/0027-arca-home-board-and-person-colours.md)).

**What.**
- **A home board.** Home opens on the day and a count of what needs me, then four columns of tickets (needs your answer, due soon, expired, missing), then the recently filed papers. A ticket is one thing to deal with, so it is a card with its own buttons. I answer it with a button or a swipe, and it leaves a stamp and an Undo.
- **A person page for each member.** It replaces What we have: the person's tickets, their papers by area, the checklist and the PDF. Each person has a colour that I chose by measurement: I searched colour sets by computer and kept the one with the largest smallest difference between any two people, in normal vision and in simulated colour-blind vision. For my four people that difference is 14, against 4.3 for the set I picked by eye.
- **A window like Finder's.** A sidebar with Home, Inbox and Coming up, Pinned, People and Areas with counts, and a floating toolbar with the search box.
- **A command palette.** Cmd+K opens a box that jumps to any person, area or paper.
- **A name and a look.** The app is called Arca, with a safe-door mark and forest green as the one accent. Every style value is a token, and every colour pair is measured. The reasons are in [docs/design-rationale.md](design-rationale.md).

**Results.** On the synthetic Rao household, 89 of 89 screens pass an axe accessibility check in each of light and dark, 45 phone-width screens have no sideways scroll (including a household of six on Home), and a keyboard walk found a visible focus ring on every stop. One real failure turned up on the way: in dark mode the focus ring on a citation box was 1.76:1 against the light page image, and it is now 6.74:1. The critique checklist and the audit's verdict are in the rationale. There are no eval scores for these screens; they are checked by tests and measurements, not by a benchmark.

**Limits that remain.**
- Pins are stored per browser, so each phone and the Mac keep their own.
- A seventh person reuses the first person's colour. Choosing one is not built.

### The glass and motion refresh

**Why.** After the redesign the app was calm and clear but still read as plain. I collected examples of interfaces I find premium and modern, and they shared one layer: quiet texture behind a sharp foreground, strong type contrast, and motion that carries the eye. I wanted that layer without changing the layout ([ADR 0028](decisions/0028-glass-surfaces-geist-and-two-morphs.md)).

**What.**
- Exactly three frosted surfaces (the floating toolbar, Home's summary and Home's column heads) over a taller photo band.
- Geist and Geist Mono, bundled with the app, with bigger and tighter page titles.
- A raised chip that slides between sidebar rows, and two morphs: a paper on a Home card grows into the viewer's page, and a person's face in the sidebar grows into their page. Each is 240 ms, and none runs under reduced motion.

**The hard part was contrast.** Text on glass has to be readable over whatever is behind it. The summary only sits over the photo, which I control. The toolbar and the column heads float over a household's own scans, which I do not, and a scan can be a pure black page in light mode or a pure white page in dark mode. So their text is checked over a black or a white page, not only over the screens I could sample. That rule added three tokens.

**Results.** Every pair is the worst pixel behind each text run, sampled from the rendered page, and none failed. On Home at 1440 x 900 (68 samples), the day name is 16.39:1 in light and 5.64:1 in dark (it needs 3:1), and the summary's small text is 5.62:1 in light and 7.93:1 in dark (it needs 4.5:1). Over the worst backdrop, the toolbar's title is 5.5:1 over black in light and 10.08:1 over white in dark, and its icon buttons are 3.29:1 and 5.29:1 (they need 3:1). At four narrower widths (172 samples) nothing failed either. The full tables are in the rationale.

### The phone (M4b)

**Why.** I open documents on my laptop and on my phone. With only the Drive app on the phone, there was no search and no reminder away from the Mac ([ADR 0005](decisions/0005-phone-over-tailscale.md)).

**What.**
- **The same app on both phones.** It installs to the Home Screen and has a bottom bar with Home, Search, Add, Coming up and Menu. There is no second code base ([ADR 0030](decisions/0030-installable-app-and-the-shell.md), [ADR 0031](decisions/0031-phone-shell.md)).
- **Two locks.** Tailscale decides which devices can reach the Mac, and a household password decides who gets in. I did not trust Tailscale alone, because a lost, unlocked phone would then show everything. The password check takes about half a second by design, and a session ends 30 days after sign-in ([ADR 0029](decisions/0029-sign-in-and-sessions.md)).
- **Adding a paper while the Mac sleeps.** Send writes the paper to the phone first and uploads it second. If the Mac is away the paper waits, and it goes by itself when the app is open and the Mac is back. Each paper carries its own id, so a retry is never filed twice ([ADR 0032](decisions/0032-add-and-held-papers.md)).
- **Reminders that need no Mac.** An iPhone can have a private calendar link, and the alarms sit in the phone's own calendar. A push note, once a day, gives a count and never a paper's name.
- **A Google calendar for Android.** My own phone cannot follow a private link without one more app, so the Mac keeps a separate calendar in my Google account equal to my reminders. A small script there may touch only the calendar it made. Names, companies and dates go to Google; ID, policy and card numbers, amounts and birth dates are taken out first, also from the notes I type ([ADR 0036](decisions/0036-reminders-in-a-google-calendar.md)).

**What went wrong first, and what I changed.**
- The app kept trying to load papers from a sleeping Mac and filled Home with error boxes. A request that gets no answer now asks one question, "can I reach the Mac?", and one line says so. What failed loads again by itself when the Mac is back.
- On an iPhone the calendar subscribed and then never rang. iOS drops the alarm times of a subscribed calendar unless Remove Alerts is turned off while subscribing. The app now says this beside the link.
- "When does the vehicle policy expire" found the policy and gave no answer, because the code did not connect "vehicle policy" with a motor policy. It does now, and replaying the recorded search runs gave the same scores before and after.

**How it was tested.** I wrote 35 scenarios of real use before the build: the Mac asleep for days, a session ending while papers wait, a connection dropped mid-send, both phones adding at once. Then two automated testers used the app as a phone and as the Mac, and two more judged their recordings. In each pair, one had read the documents and one knew only why the app exists. Together they reported 68 findings, and each is fixed or kept with a reason in [docs/testing/m4b-findings.md](testing/m4b-findings.md).

Then the code itself was reviewed. Of 35 findings, 30 led to a fix and 5 did not need one ([docs/testing/m4b-code-review.md](testing/m4b-code-review.md)). Two mattered most. The Mac could start on a paper before its photos were in place, after the phone had already dropped its copy, so a paper could be lost. And two screens took the master password without slowing down wrong tries. No test and no tester had caught either: one needs two things to happen in the same few milliseconds, and the other needs someone who is trying to break in.

**Limits that remain.**
- Search and papers on the phone need the Mac awake. A card photo does too, because a card is never kept on the phone.
- Photos picked together become one paper.
- A cancelled calendar link stops at the phone's next refresh, up to 12 hours later.
- The Google calendar gets new or changed reminders only while the Mac is on, and ticking one off there does nothing in the app.
- Push on a real iPhone is not checked yet.

### Household and corrections (M4c)

**Why.** The app files papers by itself, so it is sometimes wrong. Until now I could only fix what it asked me about. A paper filed as the wrong kind stayed wrong, a photo sent by mistake could only be thrown away in Drive, and Undo threw away the notes and reminders I had typed. The people of the household were a file I edited by hand.

**What.**
- **Every question can end in Discard.** It says first whether the file is the only copy.
- **A filed paper can change its kind or its person.** For a new kind the Mac reads it again and shows what it found, and nothing moves until I agree. Notes and reminders stay with it ([ADR 0037](decisions/0037-correcting-a-filed-paper.md)).
- **People are managed in the app.** A new name moves all of that person's papers to a new folder, one at a time ([ADR 0038](decisions/0038-people-in-the-app.md)).
- **A kind filter on area pages, and "last" in search.** "Last electricity bill" answers with the newest one, and a list puts the newest first.
- **Share to Arca on Android.** A photo or a PDF from WhatsApp or Photos lands in Add, also with the Mac asleep ([ADR 0039](decisions/0039-share-to-arca.md)).
- **A phone changes only its own person's papers.** It asks once whose phone it is. Everyone can still open and use everything, the Activity list says who did what, and a filed paper can be removed by its owner ([ADR 0041](decisions/0041-who-may-change-a-paper.md)).

**The hard part was stopping anywhere.** A rename can touch hundreds of files in a folder that Drive is syncing, on a laptop that can close at any moment. So every move saves its whole result before it touches the file, each paper has its own row in a list of moves, and a start finishes whatever is left. The tests stop the app after each step and check that every paper ends in one place with one record.

**What went wrong first, and what I changed.**
- Two people added at the same moment, from two phones, got the same id. A change to the household is now one step from reading the list to saving it.
- A person could never be removed once one of their papers had been edited in Drive, because that file is never moved. The paper now changes hands and its file stays where it is.
- A rename that gave up on a paper could not be tried again. Saving the name again does it now, and so does every start.
- Giving all of someone's papers away while a rename was still moving them left one paper behind, without a word. A finished move now settles only what it was asked to do.
- The kind filter did nothing on the real server, though its tests passed. The list API reads a kind beside an area as "either", the page meant "both", and my stand-in for the server agreed with the page.
- Two bills shared to Arca one after the other became two pages of one paper. Each share is its own paper now.
- The last broadband bill could be an electricity bill that prints "pay by internet banking". A bill now counts as the kind it names first.
- "Last passport" answered that no one called last is in the household. Both testers found it, one of whom knew nothing about the app. My own tests had not asked for every kind, and now they do ([findings](testing/m4c-findings.md)).
- With the Mac asleep, every list on the phone said "Loading" and never stopped. My tests had made the Mac refuse the connection, and a sleeping Mac answers nothing at all. I found it on my own phone.
- Anyone signed in could undo or discard anyone's paper. I had built for people who can see everything and had not asked who may change it. I noticed while asking for a Remove button.
- Two phones opening papers at the same moment stopped the app. The library that draws PDF pages must never be used by two threads at once, and nothing in the app made them take turns ([ADR 0040](decisions/0040-one-pdf-page-at-a-time.md)).

**Limits that remain.**
- A bank card cannot change its kind. It has to go through Undo.
- Whose phone it is is what the phone says. That stops an accident and not a person who means to do it.
- Removing a card leaves its number in the secrets file, where it is deleted by hand.
- Someone removed from `household.json` by hand while they have papers leaves papers that can only be moved one by one.
- Search by meaning keeps an old name for papers that only mention a renamed person, until they are indexed again.
- "Last blood test" cannot tell a blood report from another lab report.
- iPhone cannot share to a web app. On Android, photos taken in Add but not sent yet are lost when another app shares to Arca.

Documents are read in English only. Files in Drive are not encrypted, so someone who gets into my Google account can read them; only the secrets file is protected. The local models have to fit a 16 GB Mac, which caps how large a model the reader can use. Filing a photo takes a median of 51.1 s on my Mac and up to 112 s, because the vision model is slow on a full page. That is fine in the background but means a batch of papers takes minutes. Visits and medicine names (M5) are still measured on five synthetic recordings that are cleaner than a real clinic. A larger model or more real layouts would help, and the model can be swapped without touching the rest.

## What I learned

- **The model points at words, and code converts them.** On validation, the first reading run got 86.5% of photo fields right, and 38 of the 72 misses were dates and amounts the model had converted itself. Copying them as printed and converting in code gave 96.7%. Search uses the same split: `qwen3:4b` only fills slots, and code works out the people, dates and types.
- **Guard the bytes once, not each door.** Guarding each route that could leak a card number took four review rounds, and each round found another way to the raw photo. One check on the file's hash, asked by every route that serves, moves or files raw bytes, with a test that fails when a new route skips it, closed the whole class.
- **An eval has to read what the person sees.** The first search eval scored a find about an unknown person as declined while the screen showed other members' files. Each eval now reads what the route returns, not an internal flag.
- **On a 16 GB Mac, memory sets the size of a fine-tune.** At full page size the LoRA run went past the RAM (a 17.6 GiB peak) and slowed to 129 s a step before it stopped. At about 768 image tokens it finished, still slowing as memory filled. Running the whole path at 20 steps first (train, merge, convert, load in Ollama, read a held-out page) showed this before any real training depended on it.
- **Two phone engines are two products.** WebKit in a private context will not store a Blob in IndexedDB, so a paper held on an iPhone is kept as plain bytes. Only the WebKit runs of the phone tests showed it, so every phone check here runs on Chromium and WebKit.
- **A stand-in that agrees with the page proves nothing.** The kind filter passed its unit tests and its browser test, because both ran against copies of the server that I had written with the same wrong idea. The rule now has a test on the real route, and the copies follow it.
- **A review that imagines a year of use finds what unit tests miss.** In the first reminders each document stood alone, and the end-of-milestone review showed last year's policy Expired for ever and ten paid bills as ten Expired rows. A newer paper of the same kind now retires the older one.
