# 0032. Add and held papers: one-stop Add, staging on the Mac, idempotent by client id
Date: 2026-12-09 · Status: accepted

## Context
The phone shell gives Add a permanent place on the bottom bar. Before this, uploading a paper on a phone meant dropping it into Inbox when the Mac happened to be awake; if the Mac was asleep, a session had expired, or the connection dropped mid-upload, the picked photo was lost. Worse, swapping the shell for the sign-in screen discarded any pages already in the Add tray. I want Add to be one screen for both papers and cards, where every paper pressed through Send is safe on the phone until the Mac confirms it, and nothing is ever filed twice.

## Decision
- **One-stop Add.** The `/add` screen chooses between "A paper" (Take a photo, Photos, Files) and "A card" (handed to the Mac only when reachable, since a card is never kept on the phone). Picked pages sit in one tray; consecutive photos form one multi-page paper and each PDF stays its own paper, enforcing the Mac's 25 MB / 20-page / 100 MB limits before anything is kept or sent.
- **Unsent tray in memory above the sign-in gate.** Pages picked before pressing Send stay in an in-memory store outside the shell component, so a session expiring in the same tab leaves the tray and its object URLs intact after signing back in. Unsent pages are never written to IndexedDB and are never sent without pressing Send.
- **Hold at Send in IndexedDB (`arca`, store `held`, version 1).** Pressing Send writes each planned paper to IndexedDB (`{ v: 1, clientId, pages, names, addedAt, attempts, lastError }`) before any network request, then clears the tray. On `QuotaExceededError`, nothing is stored, the tray stays intact, and the screen says storage is full. After the first successful hold, the app asks `navigator.storage.persist()` once.
- **Staging on the Mac and idempotency by `client_id`.** Every upload carries a UUID `client_id` generated when the paper is planned and preserved across every retry. The Mac (`POST /v1/papers`) stages the pages into its inbox queue and responds `201` on first receipt; a repeat request with the same `client_id` returns `200` with the same paper instead of filing a second copy.
- **One serialized sender, only while the app is open.** `sendHeld` acquires `navigator.locks.request('arca-send', ...)` (falling back to an in-tab queue where Web Locks are absent), holds the service-worker update prompt (`setUpdateHold`), and sends one paper at a time, oldest first. It drops a paper only on `200`/`201` or on a permanent `400`/`413` refusal (showing the Mac's sentence on Add), and stops on the first network/5xx retry or `401` sign-in while incrementing `attempts`. Nothing runs in the background (no Background Sync or push): the sender runs on Send, app open, `visibilitychange` to visible, and when `useReach().onGood` sees the Mac return.
- **Waiting counts and sign-out protection.** Held papers appear as "Sending" or "Waiting on this phone" above Recent, as a count on the bottom bar's Add icon, and inside the Mac-away line. Signing out this device while papers wait prompts to "Send first", "Discard", or "Cancel".

## Alternatives considered
- **Send straight from the tray and hold only on failure.** A tab closed or a session lost mid-request would lose a photo taken straight from the camera. Holding before the first request makes Send atomic with respect to crashes and 401s.
- **Write picked pages to IndexedDB immediately before Send.** A user who cancels or removes pages from the tray never meant to keep them on disk. Keeping the tray in memory and holding only at Send honours user intent while still surviving in-tab sign-ins.
- **Service Worker Background Sync.** Safari/WebKit on iOS does not support Background Sync, and silent background uploads conflict with the sign-in gate. Sending only while the app is open behaves identically on Android and iPhone.
- **Retry 400 and 413 refusals.** An oversized or invalid upload will fail the same way on every attempt and would block newer papers behind it. Dropping it and showing the Mac's sentence lets the queue move on.

## Consequences
- A paper held while the Mac is away waits on the phone until the person opens the app again with the Mac reachable; it will not upload while the phone screen is locked.
- Signing in again after a 401 in the same tab keeps both the unsent tray and any held papers, and resumes sending automatically.
- Because the version-1 IndexedDB schema (`arca` / `held`) holds plain `Blob` pages and `names`, an app update that reloads the page reads and sends papers held by the previous build without migration.
