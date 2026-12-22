# 0030. The installable app: a public shell, and a service worker that keeps the shell only
Date: 2026-12-08 · Status: accepted

## Context
The two phones reach Arca through `tailscale serve`. A phone should open it like an app, and when the Mac is asleep it should say so instead of showing a browser error page. Chrome on Android installs a page served only on a tailnet as a shortcut, not a full app, and iPhone's Add to Home Screen opens it as a web app with no share sheet (D-049). Both still use the manifest, the icons and the service worker.

## Decision
- **The shell is public.** The page, its built files, the manifest, the icons and `sw.js` load without a session, the same as the sign-in screen does (ADR 0029). Only `/v1` needs a session. A phone can therefore install the app, and open it with the Mac away, before it has signed in.
- **The service worker keeps the shell only.** It precaches the files of the build (page, scripts, styles, fonts, icons, the Home image). It never touches `/v1` (papers, who is signed in) or `/healthz` (the Mac-away check needs the real network). `swPolicy.ts` decides this for every request and `sw.ts` asks it; a test fails if a precache pattern or `sw.ts` names an API path. No paper, field, name or answer is ever written to a cache.
- **A page opens from the network first, from the kept copy after 3 seconds.** A sleeping Mac does not refuse the connection, it just does not answer, and a blank wait is worse than the kept shell. The app then probes `/healthz` (4 second timeout) and shows one of three lines: the phone has no connection, the Mac is asleep or out of reach, or the Mac is on but Arca is not running (a 502, 503 or 504 from serve). A page load that serve answers with one of those three is not shown: serve's raw error page would stop the app from starting and so from saying why. When a kept copy exists the worker opens it instead (`pageAnswer` in `swPolicy.ts`, the same status set `reach.ts` uses), and the probe then shows the line. Before the first visit there is no kept copy, so the answer itself is shown.
- **A new build waits for the person.** The new worker installs and does not take over. The page shows "Update ready" and a Reload button; the tap sends `SKIP_WAITING`, and the page reloads when the new worker has taken over. Nothing reloads by itself, so a half-sent paper is never cut off; a send in progress holds the line back (`setUpdateHold`, used from Task 73).
- **`sw.js` and the manifest are always revalidated** (`Cache-Control: no-cache`; the manifest is `application/manifest+json`), so a deploy reaches a phone at its next visit. Built files under `/assets/` stay immutable.
- **Manifest:** id and start_url `/`, standalone, name and short name "Arca", theme and background colour read from the light `--color-bg` token; `index.html` carries a `theme-color` per colour scheme. No `share_target` at first; [ADR 0039](0039-share-to-arca.md) adds one for Android.
- **Icons** are the Arca mark drawn from three committed SVGs by `web/scripts/make-icons.ts` with the Chromium Playwright already has, and the PNGs are committed. The "any" icons keep their rounded corners; the maskable icon and the iPhone icon are full-bleed brand colour with the dial inside the central 80% safe zone.
- **One new dependency**, `vite-plugin-pwa` 2.0.0 (MIT), in `injectManifest` mode: it compiles `src/sw.ts`, fills in the file list and writes the manifest. Its Workbox packages come with it; the worker itself is about 80 lines written for this app, so it does not import Workbox at run time.

## Alternatives considered
- **`generateSW` (a generated worker).** It would cache by pattern and makes the "never `/v1`" rule a config setting instead of code a test can read.
- **Cache `/v1` reads for offline use.** It would put papers and names into a browser cache on a phone, and every sign-out and device removal would have to clear it. The vault's rule is that the phone holds nothing it was not asked to hold (held papers, Task 73).
- **Reload automatically when a new build is ready.** It can cut off a send, and a reload the person did not ask for loses the screen they were on.
- **A periodic probe while the Mac is away.** Not added: the probe runs at start, when the phone comes back online, when the page returns to the front and on Try again, which covers how the app is used. Revisit if the line stays up after the Mac wakes in real use.

## Consequences
- The kept shell is the build the phone last installed, so after a deploy the phone shows the old screens until the person taps Update ready, or the next visit with the Mac reachable.
- `npm audit` reports six moderate findings in `glob` and `minimatch`, pulled in by `workbox-build` for the build step only; nothing from that package ships to a phone.
