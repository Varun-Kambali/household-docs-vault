# 0029. Sign-in and sessions for phones on the tailnet
Date: 2026-12-06 · Status: accepted

## Context
Phones reach the app through `tailscale serve` (ADR 0005). Tailscale already says who the person is, but anyone who picks up an unlocked phone, or any device on the tailnet, would then see every paper. The app needs its own sign-in for those requests. On the Mac itself nobody should be asked: the Mac is where the app lives and where the vault already sits.

What the real serve does (measured on the phone test, Task 63): it keeps the Host header as the tailnet name, adds `Tailscale-User-Login` and `Tailscale-User-Name`, and replaces a `Tailscale-User-Login` that the client sent itself. A request made straight to 127.0.0.1 has a loopback host and no identity headers.

## Decision
- **One household password**, set at the Mac with `vault password` (asked twice, at least 10 characters). Only its Argon2id hash is stored, in the `settings` table. Replacing it ends every session.
- **Argon2id with m = 131072 KiB (128 MiB), t = 5, p = 1**, set explicitly in code. A test refuses anything under the OWASP floor (m = 19456 KiB, t = 2, p = 1).
- **Sessions last 30 days from sign-in.** There is no idle timeout and use does not extend them. The id is 32 random bytes, sent once as the cookie `__Host-arca_session` (`Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/`, no Domain, `Max-Age` 2592000) and stored only as a SHA-256 hash.
- **A session is bound to the tailnet login it was made for.** A cookie carried to a request from another login is refused.
- **Each sign-in is a new device**, named from the browser ("Android phone", "iPhone", "Mac browser", "Browser"). The device list never carries the login. A device can be renamed or signed out from the Mac or from any signed-in phone.
- **The gate:** for a request that came through serve, every `/v1/*` route except `POST /v1/session` needs a session. The page, its files and `/healthz` stay public so the sign-in screen can load, and through serve `/healthz` says only `ok`.
- **The loopback exemption:** a request with a loopback Host and no Tailscale identity or forwarding header is the Mac and needs no session. A loopback request that carries an identity header or a forwarding header (`X-Forwarded-*`, `Forwarded`) is treated as remote. Every Mac-only route (Show in folder, Show the PDF) asks the gate's classification, never the Host header, which a phone can set to anything. When this Mac's tailnet name is unknown, requests that carry an identity are refused.
- **Middleware order**, outermost first: body limit, host check, sign-in gate, same-origin check, the app. A name that is not ours is refused by the host check (400) and never answered 401. Starlette wraps the middleware added last outermost, so they are added in the reverse order.
- **Failed sign-ins slow down per login:** three free tries, then waits of 2 s doubling to 5 minutes, kept in memory. The throttle keys on any opaque string so later checks (a secrets reveal on a device) can use it.
- **A failed sign-in always waits for an Argon2 verify**, against a dummy hash when no password is set, so the time does not tell a set password from none.
- **The tailnet name** is read once at start from `tailscale status --json` (`Self.DNSName`), or from `VAULT_TS_HOST` / `ts_host` in the app config.

## Parameters measured
On this Mac (Apple M5, one hash, median of 7 runs, argon2-cffi 25.1.0):

| m (KiB) | t | p | one hash |
|---|---|---|---|
| 19456 | 2 | 1 | 0.021 s (the OWASP floor) |
| 65536 | 4 | 1 | 0.184 s |
| 131072 | 3 | 1 | 0.300 s |
| 131072 | 4 | 1 | 0.407 s |
| **131072** | **5** | **1** | **0.49 s** |
| 262144 | 3 | 1 | 0.631 s |

I picked 128 MiB and t = 5: about half a second, well over the floor, and 128 MiB of memory for the half second a sign-in runs.

## Alternatives considered
- **Trust Tailscale's identity alone.** It would let any signed-in tailnet device in, and a lost, unlocked phone would show everything.
- **A password per person.** The household has one set of papers, and a second password to forget is a worse failure than a shared one. The login binding still stops one person's cookie working for another.
- **Idle timeouts.** A phone used every few weeks would keep asking for the password. The fixed 30 days bounds a lost phone, and ending its device from the Mac is immediate.
- **A password hint on the screen.** NIST forbids it (D-034).

## Consequences
- **A stated limit:** serve adds identity headers only for a tailnet's member users. A tagged device gets none, but serve still adds `X-Forwarded-For`, `X-Forwarded-Host` and `X-Forwarded-Proto` to every request it proxies (measured 2026-12-08), so a tagged device that sends a loopback Host is no longer classed as the Mac: it is a tailnet request with no session and gets a 401. What a tagged device receives from serve was not measured, because the household has none. The control is still the access rule, which lets in only the tailnet's member users. The app does not defend against a device the rule lets in.
- The tailnet name is looked up once, so if Tailscale is not running when the app starts, phones are refused until the app restarts.
- The throttle forgets on a restart.
- Signing in again from the same phone makes a second device until the first one's session ends; the device list lets me remove it.

## Amended 2026-12-22
Every route that opens the secrets store with the master password now counts the try first: unlock, the card reveal, adding a card, and saving a PDF's password. The last two did not, so a signed-in phone could guess there without the slow-down. They share one count per Tailscale login, and the Mac has its own.
