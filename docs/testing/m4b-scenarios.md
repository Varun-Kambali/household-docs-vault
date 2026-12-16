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

**Real-phone half:** waits until Varun has filed a card of his own; include these steps: copy the number, wait 30 s with Arca in the background, come back, tap once, then paste in another app: nothing is pasted. Then tap Copy once more: the number copies (the tap that cleared must not use up the next Copy).

## 19. Private calendar links and the alarm test

**Automated cover:** `tests/unit/test_calendar_links.py`, `tests/integration/test_calendar_api.py`, `tests/unit/test_db_upgrade_6_to_7.py`, and `web/src/app/Devices.test.tsx`.

**Real-phone half (pending Step 3 on both phones):**
1. On each phone (Android phone and iPhone), open Signed-in devices and tap "Make a calendar link". Copy the address once and subscribe in the phone's calendar app (ICSx5 on Android; Settings > Calendar > Accounts > Add Account > Other > Add Subscribed Calendar on the iPhone, on the device, not iCloud, Event Alerts on). Confirm it subscribes to an empty calendar named `Arca` (Task 79 populates events later).
2. On each phone, tap "Make an alarm test link" and subscribe within 15 minutes of making it (before the listed "Rings at" time). Confirm the subscribed calendar is named `Arca alarm test` and record whether each phone rings at the 15-minute `VALARM` and at the event time.
