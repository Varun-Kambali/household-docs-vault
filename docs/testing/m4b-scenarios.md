# M4b scenarios: results

The scenario list is in the M4b plan (1 to 24 from the design, 25 to 35 added by the plan). Each entry says how it was checked (automated test or a step on a real phone), what happened, and when. The Mac's address is written as `<mac>.<tailnet>.ts.net`. The full run of every scenario is recorded here at the end of M4b; until then, entries are added as each one is checked live.

## 25. Serve keeps the tailnet host and adds the identity header; a forged identity header is replaced

**Checked:** live, 2026-12-08, on the Mac and an Android phone, against `main` at ef31d91 (the sign-in, sign-in screen and serve check merged). Automated cover: the Task 63 probe, `test_tailscale_headers_make_a_request_remote`, `test_serve_check_states`.

**Setup.** The app was served on the tailnet with `tailscale serve --bg http://127.0.0.1:8710` (Tailscale 1.106.4). `tailscale serve status` and `tailscale funnel status` both list the one handler as "tailnet only", and the serve config has no Funnel entry, so nothing is public.

**From the Mac, through serve:**

| Request | Expected | Result |
|---|---|---|
| `GET https://<mac>.<tailnet>.ts.net/v1/activity`, no session | 401 | 401, `{"detail": "Sign in to use Arca."}` |
| `GET /healthz` | `{"status":"ok"}` | `{"status":"ok"}` |
| `GET /` (the app shell, public by design) | 200 | 200 |
| `GET /v1/serve-check`, no session | refused | 401 (the sign-in gate answers before the route) |
| `POST /v1/session` with a wrong password | refused | 403, "That is not the household password." |
| `GET /v1/activity` with a forged `Host: 127.0.0.1:8710` | refused | 401 |
| `GET /v1/activity` with a forged `Host: localhost` | refused | 401 |

**What serve hands the app.** A throwaway echo server on loopback was served on a second tailnet port for about a minute, then removed. It printed header names and the kind of host only, never a value.

- Every request through serve carries `X-Forwarded-For`, `X-Forwarded-Host` and `X-Forwarded-Proto`, plus `Tailscale-User-Login`, `Tailscale-User-Name`, `Tailscale-User-Profile-Pic` and `Tailscale-Headers-Info` for a device owned by a tailnet member.
- A `Host` header the client sets to a loopback name reaches the app unchanged. The app still treats the request as a tailnet request because of the `Tailscale-*` headers, which is why the forged-host rows above get 401.
- Not checked: what a tagged device receives. The household has none, and the access rule admits only member users (ADR 0029).

Because serve marks every proxied request with `X-Forwarded-*`, a follow-up change makes the request check treat those headers as a tailnet mark too, alongside `Tailscale-*`.

**The serve check.** Run live against the served app, `serve_check` returns `ok`. The Mac's `/v1/serve-check` still answered `missing` for a while, because the app had last checked at its restart, before serve was switched on. It refreshes every ten minutes, so the warning on the Mac can outlast a fix by up to ten minutes.

**On an Android phone (Brave, Tailscale on):**

| Step | Result |
|---|---|
| Open `https://<mac>.<tailnet>.ts.net` | The Arca sign-in screen |
| Sign in with a wrong password | "That is not the household password." under the field |
| Sign in with the household password | Home shows, with today's date and empty lists (nothing filed yet) |
| The show-password button | Easy to hit; shows the typed text |
| The password field | No automatic capital and no autocorrect |
| The password manager | Offers to save the password, under "Arca household" |

**Result: pass.**

**Found during the check.** The first visit from the phone showed an old build of the web app with no sign-in screen. The app serves `web/dist` from the checkout, and neither `git pull` nor `vault agent restart` rebuilds it, so the shell on disk was from before the redesign. The data routes still refused every request without a session, so nothing was exposed. Running `make web-build` fixed it without a restart. A follow-up change makes `vault agent restart` say when the web build is older than the code.

## 1. First sign-in on each phone; wrong password; slowed retries; reset at the Mac

**Android half, live, 2026-12-08:** the first sign-in, a wrong password and the household password set at the Mac (`vault password --app`), as recorded under scenario 25. Slowed retries are covered by `test_sign_in_*`; they were not forced on the phone. The iPhone half runs when the iPhone joins the tailnet.

## 18. Card secret reveal with master password, 30 s hide, clipboard clear and device reveal log

**Automated cover:** `tests/unit/test_secret_reveal.py`, `tests/integration/test_reveal_api.py`, `web/src/viewer/RevealSheet.test.tsx`, and `web/e2e/reveal.spec.ts` (Playwright, both presets).

**Real-phone half, Galaxy S24, 2026-12-22 (Brave, a sample vault with a made-up card):** the number opened with the master password, hid by itself after 30 s, and the reveal was logged for the phone without the value. After the clear, the Samsung keyboard still offered the number from its own clipboard history, which a page cannot clear. Copy stays, and on Android the line after a copy now says to delete it there. Whether the system clipboard itself was empty was not checked.

**iPhone half, simulator (iOS 27.3), 2026-12-22, the same sample card:** the number hid by itself after 30 s. Safari refused the timed clear, as expected: 36 s after Copy the clipboard still held the number, and the first tap in the app emptied it.

## 19. Private calendar links and the alarm test

**Automated cover:** `tests/unit/test_calendar_links.py`, `tests/integration/test_calendar_api.py`, `tests/unit/test_db_upgrade_6_to_7.py`, and `web/src/app/Devices.test.tsx`.

**Real-phone half (pending Step 3 on both phones):**
1. On each phone (Android phone and iPhone), open Signed-in devices and tap "Make a calendar link". Copy the address once and subscribe in the phone's calendar app (ICSx5 on Android; Settings > Calendar > Accounts > Add Account > Other > Add Subscribed Calendar on the iPhone, on the device, not iCloud, Event Alerts on). Confirm it subscribes to an empty calendar named `Arca` (Task 79 populates events later).
2. On each phone, tap "Make an alarm test link" and subscribe within 15 minutes of making it (before the listed "Rings at" time). Confirm the subscribed calendar is named `Arca alarm test` and record whether each phone rings at the 15-minute `VALARM` and at the event time.

**Android without an extra app (added 2026-12-22):** the Google calendar the Mac keeps up to date ([ADR 0036](../decisions/0036-reminders-in-a-google-calendar.md)). Automated cover: `tests/unit/gcal/`, `integrations/google-calendar/code.test.mjs` and `web/src/app/GoogleCalendarLine.test.tsx`. On the Galaxy S24, a test reminder made by the script notified at its own time, with sound.

## The full run (Task 81, Step 1)

**Run on:** 2026-12-20, on the Mac, one suite after another: the web suites on `main` at 066f246, the Python suite on `main` at 7b24eef (066f246 plus the photo-metadata fix, which changes no web file).

| Suite | Result |
|---|---|
| `make lint` and `make test` (Python: unit, integration, coverage gate) | lint clean; 2298 passed, 1 expected failure, coverage 97% |
| `make web-test` (lint, Prettier, type checks, Vitest with the per-file coverage gate) | 1457 passed, gate exit 0 |
| `make web-e2e` (Playwright: Galaxy S24 on Chromium, iPhone 15 on WebKit) | 218 passed |
| pa11y (axe and HTML_CodeSniffer, WCAG 2.2 AA, every scenario address) | 138 of 138 addresses, 0 errors |

"Phone" below says what was seen on a phone screen and where: the Playwright presets, the iPhone simulator (D-059), or a real phone. Steps still waiting on a real phone are listed under Step 4.

| # | Scenario | Automated (all passed in the run above) | Phone | Result |
|---|---|---|---|---|
| 1 | First sign-in; wrong password; slowed retries; reset at the Mac | `test_three_free_tries_then_doubling_waits_capped_at_five_minutes` and 7 more throttle tests, `test_vault_password_sets_and_replacing_signs_everyone_out`, `signin.spec.ts` on both presets | Android phone live (entry 25); iPhone simulator, signed in by Varun (2026-12-19) | passed |
| 2 | Day 29 and day 31 of a session; a cookie from another login; no serve headers | `test_session_lifetime`, `test_session_bound_to_login`, `test_loopback_without_tailscale_headers_is_the_mac` | | passed |
| 3 | A lost phone signed out from the other device; its calendar link and push stop | `test_signing_a_device_out_ends_its_links_and_push`, `test_signing_a_device_out_cancels_its_links_through_the_api` | Galaxy S24, 2026-12-22: signed out from the Mac, and Arca asked for the password again; the calendar link and the reminders stopping were not watched on the phone | passed |
| 4 | One photo, three photos, a PDF, a 26 MB file, an unsupported file, a card photo | `test_papers_one_photo_three_photos_and_a_pdf`, `test_papers_route_allows_100_mb_while_cards_keeps_51_mb_limit`, `add.spec.ts` "one photo, three photos, a PDF, a 26 MB file and an unsupported file" | | passed |
| 5 | Add while the Mac is asleep, reopen, wake the Mac: sent by itself, filed once | `held.spec.ts` "scenario 5 & R17" | iPhone simulator: held with Arca stopped, sent by itself within 30 s of the restart, filed once (2026-12-19); Galaxy S24, 2026-12-22: held for the 3 minutes the Mac slept with its lid closed, then sent by itself | passed |
| 6 | Five papers held over three days; the session runs out; all sent oldest first, none twice | `held.spec.ts` "Five papers held over three days..." and "scenario 6 & R53" | | passed |
| 7 | The connection drops mid-send; the resend files once | `test_resend_with_same_client_id_returns_the_same_item`, `test_failure_after_staging_commit_keeps_the_paper_and_a_resend_finds_it`, `held.spec.ts` "scenario 7" | | passed |
| 8 | The same paper on both phones; twice on one | `test_same_paper_from_two_devices_files_once` | | passed |
| 9 | Phone storage full while holding a paper | `heldStore.test.ts` "a QuotaExceededError returns no-space..." and the asynchronous abort case | | passed |
| 10 | Signing out with papers waiting: send first, and discard | `held.spec.ts` "scenario 10" | | passed |
| 11 | An app update while papers wait | `heldStore.test.ts` "a store written by version 1 opens after an app update", `held.spec.ts` "scenario 11", `update.spec.ts` | | passed |
| 12 | A paper arrives while Ollama is stopped or Drive is offline | `test_staged_paper_waits_for_the_reader_and_drive` | | passed |
| 13 | A shared PDF from WhatsApp on Android | none | | not part of the phone milestone; built later ([ADR 0039](../decisions/0039-share-to-arca.md), [m4c-scenarios.md](m4c-scenarios.md) rows 29 to 31) |
| 14 | Keyboard open in search and in a sheet; the bar hides; nothing covered | `shell.spec.ts` "the keyboard over search hides the bar..." | | passed |
| 15 | Android back closes a sheet, then walks back; the Back control on the iPhone | `shell.spec.ts` "Escape closes a sheet first...", "the browser back button (the Android gesture)...", "a document opened straight from an address has no history..." | | passed |
| 16 | Pinch-zoom, tap an outline, reset; browser zoom still works | `viewer.spec.ts` (4 tests, both presets) | iPhone simulator: pinch in and out stays inside the frame (2026-12-19); Galaxy S24, 2026-12-22: a real pinch, a tapped value and Reset | passed |
| 17 | Mac asleep, app stopped, phone offline: three messages | `reach.test.ts`, `reach.spec.ts` (4 tests) | | passed |
| 18 | A reveal on each phone: hidden at 30 s, clipboard cleared, logged without the value | `test_reveal_is_logged_without_the_value` and 10 more reveal tests, `reveal.spec.ts` | Galaxy S24, 2026-12-22: hidden at 30 s and logged for the phone; the Samsung keyboard keeps its own copy, and the app now says so. iPhone simulator, 2026-12-22: hidden at 30 s, clipboard empty after the first tap | passed |
| 19 | Calendar link on each phone: events, the alarm test, a cancelled link stops | 27 calendar and feed tests, `test_signing_a_device_out_cancels_its_links` | iPhone simulator: subscribed, alarm rang (D-060); Galaxy S24: not run, because it needs the ICSx⁵ app, which I chose not to add | passed on iPhone; not run on Android |
| 20 | Push: permission from the button, one digest, no content, a tap opens Coming up | `test_digest_names_counts_never_what`, `test_digest_skips_a_day_with_nothing_due`, `test_tick_never_resends_same_day_even_when_send_crashes` and 17 more push tests | Galaxy S24, 2026-12-22: a test note arrived with sound and a tap opened the app on Coming up. Push never settles in the iPhone simulator | passed on Android; iPhone not verified |
| 21 | Light and dark, reduced motion, slow network, empty and error data | pa11y (above), the vibe check in every UI task | iPhone simulator: dark mode follows the system (2026-12-19) | passed |
| 22 | "A card" with the Mac away refused; a card photo as a paper: secrets to KeePass, masked copy filed, staging gone | `add.spec.ts` "A card with the Mac away is refused and keeps nothing", `test_staged_card_photo_goes_to_keepass_and_staging_is_removed`, `test_staged_card_photo_stays_private` | | passed |
| 23 | A card photo while the secrets file is locked; unlocked from the phone | `test_staged_card_photo_waits_for_the_secrets_file`, `add.spec.ts` "a paper in waiting-secrets shows Unlock..." | | passed |
| 24 | A reveal on the Mac while the filing unlock is open still asks | `test_reveal_never_uses_the_filing_unlock` (2 tests) | | passed |
| 25 | Serve keeps the tailnet host; a forged identity header is replaced | `test_tailscale_headers_make_a_request_remote`, the probe and the live check (entry above) | Android phone live | passed |
| 26 | Both phones signed in and adding at once | `test_two_devices_add_at_once` | Galaxy S24 and the iPhone simulator, 2026-12-22: a page sent from each, one right after the other; both arrived, once each | passed |
| 27 | An iPhone HEIC photo as a page | `test_a_heic_page_is_staged_and_joined`, `test_sips_converts_a_real_heic`, `pick.test.ts` "HEIC and HEIF are accepted..." | iPhone simulator: a HEIC from Photos read and filed (2026-12-19) | passed |
| 28 | The share sheet before the app was opened | none | | not part of the phone milestone; see [m4c-scenarios.md](m4c-scenarios.md) row 31 |
| 29 | The Mac app restarts while a staged paper is read | `test_a_staged_paper_cut_off_by_a_stop_reads_again` | | passed |
| 30 | The same paper in Drive's Inbox and in the app | `test_inbox_and_app_copy_file_once` | | passed |
| 31 | Two windows on one phone sending held papers at once | `sender.test.ts` (the `navigator.locks` case) | | passed |
| 32 | A paper over the page cap | `test_papers_over_the_page_cap_are_refused`, `pick.test.ts` "21 photos are refused beyond 20 pages" | | passed |
| 33 | No household password yet | `test_no_password_yet`, `test_the_no_password_path_is_throttled_too` | | passed |
| 34 | The serve setting lost after a restart: the Mac warns | `test_serve_check_states` | | passed |
| 35 | Rotating with a sheet open and during an Add | `shell.spec.ts` "turning the phone with the Menu sheet open...", `add.spec.ts` "rotating the phone with a page in the tray..." | iPhone simulator: landscape keeps the safe areas (2026-12-19); Galaxy S24, 2026-12-22: turned with the Menu open and with a page chosen in Add | passed |

**Step 4 (real phones, Varun), done 2026-12-22 on a Galaxy S24:** 3, 5, 16, 18, 20, 26 and 35 passed. 19 was not run on Android, for the reason in its row. Push on a real iPhone is not verified.
