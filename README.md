# household-docs-vault

Work in progress. A private document vault that runs on my Mac: it files bills, policies and IDs from one inbox, finds them from a short prompt, and reminds me before renewals. The web app is called Arca.

[![CI](https://github.com/Varun-Kambali/household-docs-vault/actions/workflows/ci.yml/badge.svg)](https://github.com/Varun-Kambali/household-docs-vault/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) · **[Case study](docs/case-study.md)**

## What it looks like

These screens are Arca on the synthetic demo household (the Rao family), with no real document in them. The type is Geist.

![Home in light mode: the day name over a mountain photo, a frosted summary panel counting what needs me, and lists of what needs an answer, is due soon, has expired or is missing.](docs/images/arca-home.png)

![Home in dark mode: the same lists over the dimmed photo, with the floating toolbar and the dark sidebar.](docs/images/arca-home-dark.png)

![A person's page: their name and two buttons, a Needs attention list, then their papers grouped by area.](docs/images/arca-person.png)

![The Insurance area page: a list of papers with Who, When and Sort filters, and a details pane beside it.](docs/images/arca-area.png)

![Four phone screens: Home with what needs an answer, a question answered with the date boxed on the policy page, Add with two pages ready to send, and Coming up.](docs/images/arca-phone.png)

[Demo GIF arrives with the last milestone.]

## Problem

A family's papers (insurance, warranties, IDs, home and vehicle papers, cards, medical records) arrive on paper and as invoices, and end up scattered. Finding one means digging, and nobody else knows what exists. Details are in the [case study](docs/case-study.md).

## Solution (planned)

- Drop a document in one folder. The app reads it on the Mac with local models and files it under the right person in a Google Drive folder.
- Find any document from a short prompt, with the exact file, page and lines shown.
- See what exists, what is missing and what runs out soon, and get reminded before renewals.
- Turn a recorded doctor visit into a checkup document, and keep a medical history per person.
- Keep card details and passwords in an encrypted KeePass file.
- Fine-tune a small open-weight model for the field-reading step and measure it.

Every feature is in [docs/requirements.md](docs/requirements.md). The design is in [docs/architecture.md](docs/architecture.md).

## Results

Intake and reading (M2) and search (M3), each scored on the test split of a synthetic set. Reminders, the What we have pages (M4a), the phone app (M4b) and corrections (M4c) have no scores of their own; medical notes are a later milestone.

### Intake and reading (M2)

Test split of 187 documents.

Run 2026-11-20 on Apple M5, 16 GB, commit b2a1fde, 187 documents. Models: {"recorded_engines": ["ollama:qwen3-vl:4b"]}.

These numbers replay the committed recordings in `evals/recordings/eval-v1/test/` through this commit, with no model calls. The recordings hold long digit runs masked, so a field made of one (such as an acknowledgement number) scores as wrong on replay even when the live read was right. The seconds are the live run's.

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

### Filing (real worker, recorded readings)

| Measure | Result |
|---|---|
| Placement equals the decision | 100.0% |
| Exact copies caught | 100.0% |
| Wrong merges | 0 |
| Secrets found by the leak scan | 0 |
| Waiting originals skipped by it | 0 |
| Values stored for cvv | 0 |
| Undo then retry back to the same path | 100.0% |
| Files left in Inbox, apart from held ones | 0 |

Definitions of every measure are in `evals/README.md`. The numbers above are copied from `evals/results/summary.md`.

The reading numbers are a replay of the test run's recordings through the final code (`evals/results/2026-11-20_reading_test_b2a1fde.json`). The run itself, before the spelling snap, is `..._bcfd85d.json`: fields exactly right on photos 96.7%, person accuracy 92.4%, 0.00 silent misfiles. Both are on synthetic pages. The case study has the story: [docs/case-study.md](docs/case-study.md).

### Search (M3)

Test split of `search-v1`: 210 questions (100 lookups, 50 finds, 40 lists, 20 with no answer) on a vault of 177 synthetic documents. One live run on 2026-11-28, commit 93a99db, Apple M5 with 16 GB, `qwen3:4b` for reading the prompt and `qwen3-embedding:0.6b` for vectors. The numbers are copied from `evals/results/2026-11-28_search_test_93a99db.json`; the recordings are in `evals/recordings/search-v1/test/`. Prompts and thresholds were tuned on the validation split, and this was the only run on the test split.

| Measure | Target | Result |
|---|---|---|
| Right document first, lookups and finds (150) | 85% | 98.0% |
| Right document in the first three | 95% | 100.0% |
| Lookups answered right (100) | 85% | 90.0% |
| Answers whose page and line are the true ones (91 answers) | 95% | 100.0% |
| Lists read into the right query (40) | 80% | 82.5% |
| Questions with no answer that the app declined (20) | 75% | 85.0% |
| Answerable questions the app declined (150) | 10% or less | 8.7% |
| Seconds for a full search, median and 95th percentile | 4 and 5 | 3.24 and 3.84 |
| Secrets found by the leak scan, search tables included | 0 | 0 |

The quick finder (no prompt reading) has the right document in its first three for 94.7% of lookups and finds, at a median of 0.038 s. With Ollama off it falls back to keywords: 52.7% first and 83.3% in the first three. The case study splits these by where the documents come from and lists the limits.

## Search

Search is the box at the top right of every screen. Cmd+K (or Ctrl+K) opens a palette that jumps to any person, area or paper as you type. Enter on free text opens the search screen with that prompt. Type a short prompt in the box. The quick finder updates as you type, and Enter runs the full search, where a local model reads the prompt and code works out who, what and when. Every prompt stands alone; there is no chat and no history.

These examples work on the synthetic vault that `make vault` fills (three insurance policies, each also as a photo, a scan and a locked PDF).

- **Ask for one value:** `What is Suresh's health policy number?` answers with the number, the page beside it and the line outlined. `When does Kiran's vehicle insurance end?` answers with the date.
- **Find a document:** `Suresh health policy` lists the matching files with type, person, key fields and path.
- **List documents:** `Which insurance policies expire before March 2027?` shows how the app read the question as a sentence, with each part a menu, so a person, a type or a date can be changed without asking the model again. The sidebar lists each area (insurance, purchases, identity and so on) with its paper count, and the empty areas fold under one line, so browsing an area needs no typing and no model.

An answer is built by code from the document's stored fields and is shown only when a line on the page prints it, and the answer cites its page and lines. When there is no support, or the question names someone outside the household, the app says "No direct answer" and shows the closest files. ID numbers show their last four digits until I choose to show them. Card numbers and passwords are never searched; they stay in the encrypted file.

## Home, the person page and Coming up

**Home** is a board. Under the day and a summary of what needs me, four columns hold tickets: needs your answer, due soon, expired and missing. Each ticket has its own buttons (Done, Snooze, Replace, Add it, Not needed), and I can swipe a ticket too: Done goes right, Snooze and Not needed go left. A ticket I have handled leaves a stamp and an Undo. Below the board are the recently filed papers. A face for each person sits in the header, and each person has their own colour, chosen by measurement for colour-blind eyes ([ADR 0027](docs/decisions/0027-arca-home-board-and-person-colours.md)).

**The person page** (`/people/<id>`) replaces the old What we have screen. There is one page per person, and one for the household's own papers under a house glyph. It lists what needs attention (expired, running out, not on file against a checklist I can edit, no nominee found on a policy), then each area's papers with status, key details and where the paper and the login are kept, which I type by hand. A document replaced by a newer one reads "Renewed" ([ADR 0026](docs/decisions/0026-a-renewal-retires-the-document-it-replaces.md)). Identifiers show their last four characters only. The same page is still written as `<Person> - What we have.pdf` in that person's folder ([ADR 0024](docs/decisions/0024-what-we-have-and-its-pdf.md)).

**Coming up** lists what is due, grouped as Overdue, This week and then one heading per month, out to a window of 60 days that I can change (the line says how many are in the window and how many need me now). A reminder can be marked done, snoozed to a date, or added to Google Calendar through a link that carries a short title and nothing else (the link is not shown while the Mac keeps a [Google calendar](#reminders-on-an-android-phone) up to date, which has every reminder already). The lead times for each kind of date are editable. **Remind me** on a list result sets a reminder for that document's date. The reminders are worked out from the stored fields each time, not stored ([ADR 0023](docs/decisions/0023-reminders-are-worked-out-not-stored.md)).

## Putting a mistake right

- **Not a paper to keep:** every question in the Inbox has Discard, which says first whether the file is the only copy.
- **The wrong kind or person:** "Change kind or person" on the paper's page. For a new kind the Mac reads it again and shows what it found before anything moves. Notes and reminders stay with the paper ([ADR 0037](docs/decisions/0037-correcting-a-filed-paper.md)).
- **Not wanted any more:** "Remove this paper" on its page moves the file to Drive's trash, after a question.
- **Whose paper:** a phone says once whose it is. It can then change that person's papers and the Home papers, everyone can still open everything, and the Mac can change anything. The Activity list says who did what ([ADR 0041](docs/decisions/0041-who-may-change-a-paper.md)).
- **Filed by mistake:** Undo puts it back, and what I typed on it returns when the same file is filed again.
- **A person's name:** Household in the menu adds, renames and removes people, with the household password. A new name moves their papers to a new folder one by one, and a Mac that stops halfway goes on at the next start ([ADR 0038](docs/decisions/0038-people-in-the-app.md)).
- **On Android**, a photo or a PDF in another app can be shared straight to Arca. It waits in Add until I tap Send ([ADR 0039](docs/decisions/0039-share-to-arca.md)).

## Architecture

See [docs/architecture.md](docs/architecture.md) for the diagram, the data flow for one document and the threat table.

## Tech stack

| Layer | Choice | Why |
|---|---|---|
| Backend | Python, FastAPI, Pydantic | One language for the reader, the worker and the API, with typed models at every boundary |
| Storage | Files in a Drive-synced folder, SQLite on the Mac | [ADR 0002](docs/decisions/0002-files-live-in-google-drive.md), [ADR 0006](docs/decisions/0006-database-on-the-mac.md) |
| Secrets | KeePass file (KDBX4) | [ADR 0004](docs/decisions/0004-secrets-in-a-keepass-file.md) |
| Reading | Apple Vision text recognition (`ocrmac`) | [ADR 0008](docs/decisions/0008-reading-engine.md) |
| Search index | SQLite FTS5 and exact vectors in memory (`qwen3-embedding:0.6b`), fused by reciprocal rank | [ADR 0018](docs/decisions/0018-the-search-index-in-sqlite.md) |
| Prompt reading | qwen3:4b fills slots; code resolves people, dates and types | [ADR 0019](docs/decisions/0019-the-model-reads-the-prompt-code-does-the-rest.md) |
| Field filling | qwen3-vl:4b through Ollama, on the page image | [ADR 0009](docs/decisions/0009-extraction-model-and-runtime.md) |
| Visit transcripts (the listener only; nothing in the app uses it yet) | Whisper large-v3-turbo (`mlx-whisper`) in a program of its own, medicines settled by the prescription or a person | [ADR 0011](docs/decisions/0011-transcription-model.md), [ADR 0042](docs/decisions/0042-a-listener-of-its-own.md) |
| Fine-tune | PyTorch, Transformers, PEFT; merged and converted to GGUF for Ollama | [ADR 0007](docs/decisions/0007-fine-tune-in-pytorch.md), [ADR 0010](docs/decisions/0010-fine-tune-path.md) |
| What we have PDF | reportlab, in invariant mode, from the masked summary | [ADR 0024](docs/decisions/0024-what-we-have-and-its-pdf.md) |
| Frontend | React, TypeScript, Vite; types generated from the API's own description; Arca's type is Geist and Geist Mono | Served by the API from one origin, with the fonts bundled and no scripts from anywhere else; the page is drawn by the server ([ADR 0022](docs/decisions/0022-the-apps-own-page-viewer.md)) |
| Reminders and nightly run | Worked out from stored dates; a launch agent, a nightly database copy and a lock file | [ADR 0023](docs/decisions/0023-reminders-are-worked-out-not-stored.md), [ADR 0025](docs/decisions/0025-the-nightly-run-and-one-app-at-a-time.md) |

## Quickstart

```bash
git clone https://github.com/Varun-Kambali/household-docs-vault && cd household-docs-vault
cp .env.example .env
make setup
make test
make eval-smoke
```

`make setup` installs the Python and the web packages. To try the app on the synthetic vault, see Usage: `make vault` then `make run`. The app is work in progress: medical notes and the fine-tune come in later milestones.

## Usage

These commands work on the synthetic vault only (`VAULT_ROOT` in `.env`). The app mode (`vault run --app`) is for the installed app and reads the real folder from its own config file.

```bash
make vault        # copy twelve synthetic val documents into the synthetic Inbox
make run          # build the web app once, then serve it and the API on http://127.0.0.1:8710 and run the worker
uv run vault process                          # run the worker once over Inbox and print counts
uv run vault emergency-sheet --out sheet.html # the printable emergency sheet
```

While `make run` is up, the worker files what it can and puts the rest in `Needs a look`:

```bash
curl -s localhost:8710/v1/inbox/progress   # how far the batch is
curl -s localhost:8710/v1/activity         # what happened, newest first, with the buttons each row has
curl -s localhost:8710/v1/needs-a-look     # the questions waiting for an answer
```

The web app needs Node 26 (`web/.nvmrc`) to build. `make web` runs its dev server on http://127.0.0.1:5173 beside `make run`, and `make web-build` builds it again after a change.

Reading needs Ollama running with the two models in `.env.example`. Without it, files wait in `Inbox` and the worker tries again.

## Set up the app on your Mac

The installed app (`vault run --app`, which the launch agent starts) keeps its settings outside the checkout, in two files in `~/Library/Application Support/household-vault/`. Create the folder and both files before `vault agent install`; the install refuses, and writes nothing, if either is missing or wrong.

`config.toml` says where the vault folder is. `vault_root` is required and must be an absolute path to a folder that exists:

```toml
vault_root = "/Users/you/Library/CloudStorage/GoogleDrive-you@example.com/My Drive/Family Vault"
```

Optional keys: `vision_model`, `fallback_model`, `embed_model`, `query_model`, `draft_model`, `port` and `drive_prefix` (the vault's path in Google Drive on the web, shown beside a file). The defaults are the models in `.env.example` and port 8710. `tailscale_cli` is also optional: the app finds the Tailscale command on its own (on the PATH, then `/usr/local/bin`, `/opt/homebrew/bin` and inside `/Applications/Tailscale.app`). Set it to the full path only if your Tailscale command is somewhere else.

People are added, renamed and removed under **Household** in the app's menu. They are kept in `household.json`, which can also be written by hand before the first start: it lists the people the documents belong to, with the other ways their names are printed. Each person needs a unique `id` and a `name`; `aliases` is optional:

```json
{
  "people": [
    {"id": "asha", "name": "Asha Rao", "aliases": ["A Rao", "Asha R"]},
    {"id": "ravi", "name": "Ravi Rao", "aliases": ["R Rao"]}
  ]
}
```

The vault folder needs an `Inbox` folder inside it. The worker files whatever is in `Inbox` using the local models, so Ollama must be running with the models in `.env.example` (`ollama pull` each one). Your real documents stay on the Mac: nothing is sent to a web service, unless you connect a Google calendar for reminders (see [Reminders on an Android phone](#reminders-on-an-android-phone)).

The listener, which writes down what a recorded visit says, is set up on its own with `make listener-setup` (Apple silicon; about 1 GB of packages and a 1.6 GB model). A recording that is filed is then heard by itself, and what was said is kept in the app's database; there is no screen for it yet. Without the listener everything else works, and recordings wait until the next start after it is set up. If its Python is not in the checkout's `listener/.venv`, set `listener_python` in `config.toml` to the full path.

For a first check, keep `Inbox` empty, run `uv run vault agent install`, log out and in, run `uv run vault agent status` (it must say `running`), and open http://127.0.0.1:8710. Then drop one document into `Inbox`.

## Use it on a phone

The phone reaches the Mac over [Tailscale](https://tailscale.com), so nothing is public. Install Tailscale on the Mac and on the phone with one account, turn on HTTPS certificates in its admin console, and keep Funnel off: Funnel is what would make the address public.

```bash
uv run vault password --app                    # set the household password; every phone signs in again
uv run vault agent restart
tailscale serve --bg http://127.0.0.1:8710     # serve the app to your own devices only
tailscale serve status                         # the address to open on the phone
```

Open the address on the phone, add it to the Home Screen, open it from there and sign in. A phone stays signed in for 30 days. Photos and files sent from Add go to the Mac; while the Mac is asleep they wait on the phone and send themselves when it is back.

For reminders on an iPhone, open Menu, then Signed-in devices, and make a calendar link. Turn **Remove Alerts** off under Subscription Details while subscribing, or nothing rings. Android has no calendar that follows a private link by itself, so an Android phone is not offered one: it uses the Google calendar below.

### Reminders on an Android phone

The Mac can keep a separate calendar called Arca in your Google account, and the phone's own calendar then notifies at 09:00 on each reminder day, with the Mac on or off. Each event says whose paper it is, what to do and where the original is kept. ID, policy and card numbers, amounts and dates of birth are taken out before anything is sent, also from the note on where a paper is kept. The rest of that note goes as typed, so keep passwords out of it. A health check-up says only that it is due. It is off until you connect it: set up the script as in [its README](integrations/google-calendar/README.md), then run `uv run vault calendar connect --app`. `vault calendar disconnect --app` empties the calendar again.

**A lost phone:** on the Mac or another phone, open Signed-in devices and sign the lost one out. That ends its session, its calendar links and its reminders. Then remove the phone in the Tailscale admin console, so it cannot reach the Mac at all.

## Run at login

On the Mac that holds the vault, a launch agent can start the app at login, so the worker, the reminders and the nightly backup run without a terminal. The nightly run happens once a day after 02:00 (or at the first moment the Mac is awake after that): it copies the app database to `_system/backup/vault-YYYY-MM-DD.db` in the vault, keeps the 14 newest copies, and writes every `What we have` page again. `Secrets.kdbx` is never copied.

```bash
uv run vault agent install     # (stop any `vault run` in a Terminal first) write ~/Library/LaunchAgents/local.household-docs-vault.plist and load it
uv run vault agent status      # running, or not running (with the last exit code and the log to read)
uv run vault agent uninstall   # unload it and delete the plist
uv run vault agent restart     # stop and start the app again now (a new password or a new build)
```

Updating the app: `git pull --ff-only`, then `make web-build`, then `uv run vault agent restart`. The app serves the built web app from this checkout, and neither a pull nor a restart rebuilds it; `restart` prints a line when the build is missing or older than the files it is built from (`web/src`, `web/public`, `index.html`, the Vite config and the package files).

`install` needs `uv` on your `PATH`, prints the checkout it will run the app from, and refuses to run from a git worktree under `.worktrees/`: use the main checkout, and run it again after moving that checkout. If `launchctl` answers with an I/O error right after unloading an old copy, `install` retries up to three times. Only one app process can use the database at a time: a second `vault run`, `vault process` or `vault index --rebuild` exits at once with "The app is already running (the launch agent?)". Stop an app running in a Terminal before `vault agent install`, and stop the agent (`vault agent uninstall`) before running the app by hand. Logs, including the output of the agent's process, go to `~/Library/Application Support/household-vault/logs/`, the folder the leak scan reads. I checked the install on my own Mac with a log-out and log-in: the agent started the app by itself ([ADR 0025](docs/decisions/0025-the-nightly-run-and-one-app-at-a-time.md)). After `install`, run `vault agent status`: it must say `running`, and the app must open in your browser. `launchctl` reports an agent as loaded even when its app crashed at login, so `status` reads the agent's state and says `not running (last exit N), see <log>` otherwise. The checkout is under `~/Downloads` and the vault is in Google Drive, both locations macOS protects: the first time the agent runs, macOS may ask whether `uv` or `python` may use Downloads or Google Drive. Allow it, then run `status` again. Nothing installs the agent for you: the tests use a temporary home and a stand-in for `launchctl`.

## Evaluation

The set is `evals/datasets/eval-v1`: 50 fictional document types (9 hand-drawn templates, 41 generic forms), each as a clean PDF, a phone photo and a scan, and a locked PDF for insurance papers and card statements. It is split by base document into `val` and `test`, both committed (187 documents each). Prompts and thresholds were tuned on `val`; `test` was scored once. Every document is synthetic: ID pages are marked `SPECIMEN` and the numbers fail their checksums or are the card networks' published test numbers. The measures and the filing eval are defined in `evals/README.md`; the choices are in [ADR 0016](docs/decisions/0016-synthetic-eval-set-v1.md).

```bash
make eval-smoke   # 22 val documents from committed recordings, no model, runs in CI
make eval         # the test split on real models (needs Ollama and the two models in .env.example; about 2 hours on an M5)
```

`make eval-smoke` fails if any number drops below `evals/thresholds.toml`, and the same smoke run replays recorded prompt readings and vectors for search. `make eval` writes a results file and `summary.md` into `evals/results/`.

Search is scored on `evals/datasets/search-v1` ([ADR 0021](docs/decisions/0021-the-search-v1-eval-set.md)): 210 questions a split about a vault of the split's `eval-v1` photos and two more synthetic sets. `make eval-search` runs the test split on real models and needs Ollama with `qwen3:4b` and `qwen3-embedding:0.6b`; it was run once, and its results are committed.

## Testing

`make test` · `make lint` · `make web-test` · CI runs them, a browser accessibility check on every screen, builds the Docker image, runs the app in it with the stand-in reader and takes a PDF through the API.

## Deployment

The app is not deployed anywhere. It runs on one Mac, and the phone reaches it over Tailscale ([ADR 0001](docs/decisions/0001-runs-only-on-my-mac.md), [ADR 0005](docs/decisions/0005-phone-over-tailscale.md)). CI builds a Docker image and runs the app in it with the stand-in reader (no models), only to check the packaging and the API, because Docker on a Mac cannot use the GPU.

## Project structure

```
src/household_vault/   application code
listener/              the program that runs the speech model, with its own environment
web/                   the web app (Vite, React, TypeScript)
tests/                 fast tests, all model calls mocked
evals/                 eval-v1, recordings, results, thresholds
synth/                 the generator for the synthetic documents
docs/                  requirements, architecture, case study, decisions
```

## Design decisions

- [0001](docs/decisions/0001-runs-only-on-my-mac.md) The app runs only on my Mac.
- [0002](docs/decisions/0002-files-live-in-google-drive.md) Files live in Google Drive through the desktop app.
- [0003](docs/decisions/0003-search-not-chat.md) Search, not chat.
- [0004](docs/decisions/0004-secrets-in-a-keepass-file.md) Secrets go in a KeePass file.
- [0005](docs/decisions/0005-phone-over-tailscale.md) The phone reaches the app over Tailscale.
- [0006](docs/decisions/0006-database-on-the-mac.md) The database stays on the Mac.
- [0007](docs/decisions/0007-fine-tune-in-pytorch.md) The fine-tune uses PyTorch on a free GPU.
- [0008](docs/decisions/0008-reading-engine.md) Pages are read with Apple's built-in text recognition.
- [0009](docs/decisions/0009-extraction-model-and-runtime.md) Fields are filled by a small vision model reading the page image.
- [0010](docs/decisions/0010-fine-tune-path.md) The fine-tune path: LoRA in PyTorch, merged and converted to GGUF for Ollama.
- [0011](docs/decisions/0011-transcription-model.md) Visits are transcribed on the Mac, and no medicine is saved on the transcript's word alone.
- [0012](docs/decisions/0012-record-json-and-database.md) One record file per document, and a database on the Mac that the records can rebuild.
- [0013](docs/decisions/0013-who-owns-a-document-and-when-to-ask.md) Who owns a document, where it goes, and when the app asks instead.
- [0014](docs/decisions/0014-secrets-in-the-filing-pipeline.md) How secrets are kept out of everything the filing pipeline writes.
- [0015](docs/decisions/0015-document-type-from-text-and-title-cues.md) The document type comes from the page's text, and title cues only check the model.
- [0016](docs/decisions/0016-synthetic-eval-set-v1.md) A synthetic eval set of 50 document types, scored once on a held-out split.
- [0017](docs/decisions/0017-values-read-as-printed-and-the-spelling-snap.md) Values are read as printed and converted by code, and spelling slips are fixed from the page's own text.
- [0018](docs/decisions/0018-the-search-index-in-sqlite.md) The search index lives in SQLite, with exact vectors held in memory.
- [0019](docs/decisions/0019-the-model-reads-the-prompt-code-does-the-rest.md) The model reads the prompt, and code works out the rest.
- [0020](docs/decisions/0020-answers-from-fields-with-a-located-line.md) An answer comes from stored fields and a located line, or the app says there is none.
- [0021](docs/decisions/0021-the-search-v1-eval-set.md) The search-v1 eval set, tuned on validation and scored once on test.
- [0022](docs/decisions/0022-the-apps-own-page-viewer.md) The app draws the page itself: server-rendered PNGs and the line outline.
- [0023](docs/decisions/0023-reminders-are-worked-out-not-stored.md) Reminders are worked out from the stored dates, and only their state is stored.
- [0024](docs/decisions/0024-what-we-have-and-its-pdf.md) What we have: one masked summary, shown on screen and drawn to a PDF.
- [0025](docs/decisions/0025-the-nightly-run-and-one-app-at-a-time.md) The nightly run, the launch agent and one app at a time.
- [0026](docs/decisions/0026-a-renewal-retires-the-document-it-replaces.md) A renewal retires the document it replaces.
- [0027](docs/decisions/0027-arca-home-board-and-person-colours.md) Arca: a home board and a colour for each person.
- [0028](docs/decisions/0028-glass-surfaces-geist-and-two-morphs.md) Glass surfaces, Geist and two morphs.
- [0029](docs/decisions/0029-sign-in-and-sessions.md) Sign-in and sessions for phones on the tailnet.
- [0030](docs/decisions/0030-installable-app-and-the-shell.md) The installable app: a public shell, and a service worker that keeps the shell only.
- [0031](docs/decisions/0031-phone-shell.md) The phone shell: one app, a bottom bar, and a sheet that works on both phones.
- [0032](docs/decisions/0032-add-and-held-papers.md) Add and held papers: one-stop Add, staging on the Mac, idempotent by client id.
- [0033](docs/decisions/0033-viewer-zoom.md) Viewer zoom on a phone: Panzoom layer, touch-action switch, and outline hit boxes.
- [0034](docs/decisions/0034-calendar-feed.md) Calendar feed: a private link per device, with the alarms in the feed.
- [0035](docs/decisions/0035-push-reminders.md) Push reminders: one count a day, never a paper's name.
- [0036](docs/decisions/0036-reminders-in-a-google-calendar.md) Reminders in a separate Google calendar, kept by a small script.
- [0037](docs/decisions/0037-correcting-a-filed-paper.md) Correcting a filed paper in place: same id, read again before it moves.
- [0038](docs/decisions/0038-people-in-the-app.md) People in the app: the file first, then papers one by one.
- [0039](docs/decisions/0039-share-to-arca.md) Share to Arca: the phone takes the files in, and Send stays a tap.
- [0040](docs/decisions/0040-one-pdf-page-at-a-time.md) One PDF page at a time, so two phones cannot stop the app.
- [0041](docs/decisions/0041-who-may-change-a-paper.md) A phone changes only its own person's papers, and Activity says who did what.
- [0042](docs/decisions/0042-a-listener-of-its-own.md) The speech model runs in a program of its own.

## Limitations and next steps

- Every score is on synthetic pages. Real layouts differ, and the plan ends with a count-only check on my own documents.
- Test split of 187 documents: the 41 form types are one base document each, so a single odd document moves a type's score a lot.
- The test run came before the spelling snap, so the snap's numbers are a replay of the recordings. Long digit runs are masked in them, which scores one field type lower than the live read ([ADR 0017](docs/decisions/0017-values-read-as-printed-and-the-spelling-snap.md)).
- Filing a photo takes a median of 51 seconds and up to 112 on my Mac. It runs in the background.
- A card photo dropped in Drive's `Inbox` stays there until its question is answered, and Drive keeps deleted files in its trash for 30 days. More secrets limits are in [ADR 0014](docs/decisions/0014-secrets-in-the-filing-pipeline.md).
- English only, one household password with no accounts per person, and the app needs the Mac to be awake for phone access.
- Search (M3) limits: a bare outsider's name with no possessive is not caught; place, area and date range are soft filters, so a shop the vault does not hold can be answered from another shop's invoice; a card number typed into the box is masked only once it is complete; list prompts that are only a place name can be read as a find. Details in the [case study](docs/case-study.md) and [ADR 0020](docs/decisions/0020-answers-from-fields-with-a-located-line.md).
- Search scores are on synthetic documents and template-made questions.
- Everyday views (M4a) limits: the What we have PDF uses Helvetica, which holds Latin-1 only, so a name or note in another script prints as "?". Notes and reminders come back after an Undo only when the same file is filed again; a new scan of the same paper is a different file and starts empty. The M4a screens have no scores of their own.
- Arca (the redesign) limits: pins are stored per browser, so each phone and the Mac keep their own. A seventh person reuses the first person's colour, and choosing a colour is not built. The screens have no scores of their own; they are checked with an accessibility run on every screen, a keyboard walk and a measured contrast table ([design rationale](docs/design-rationale.md)).
- The phone app (M4b) limits: a card photo needs the Mac awake, and photos picked together become one paper. A cancelled calendar link stops at the phone's next refresh. The Google calendar gets new reminders only while the Mac is on. What four automated testers found, and what was done about each point, is in [m4b-findings.md](docs/testing/m4b-findings.md).
- Corrections and the household (M4c) limits: a bank card cannot change its kind, only go through Undo. A paper whose file was edited or removed in Drive is never moved, so it stays in its old folder when its person changes. Sharing to Arca works on Android only, for photos and PDFs, when the app was installed from Chrome.
- Medical notes and the fine-tune are not built yet.

## What I learned

[Written after the first milestones.]

## Credits

Home photo: "Green and brown mountain under blue sky during daytime" by Smaran Alva, https://unsplash.com/photos/b3NFD0PM7cU, Unsplash License.

Fonts: Geist and Geist Mono by Vercel, SIL Open Font License 1.1, bundled from Fontsource.

## License and data

MIT. All test and evaluation documents are synthetic and marked as specimens; their sources and licence will be listed here. No real document is in this repository.
