# Phone test results

The probe page in this folder was served on the tailnet with `tailscale serve` (tailnet only, Funnel off) for one session on 2026-12-06, then switched off with `tailscale serve reset`. The address is written here as `<mac>.<tailnet>.ts.net`.

## What serve hands the app

Checked with `/headers` from the Mac (curl through serve) and from the Android phone (Chrome, Tailscale on).

| Check | From the Mac | From the Android phone |
|---|---|---|
| Host header is the tailnet name | yes | yes |
| `Tailscale-User-Login` present | yes | yes |
| `Tailscale-User-Name` present | yes | yes |
| A `Tailscale-User-Login` sent by the client reaches the app | no (replaced by serve) | not tried |
| A request straight to `127.0.0.1:8790` (no serve) | host is not the tailnet name, no identity headers | not applicable |

So a request through serve can be told apart from one made on the Mac itself by its host and by the identity header, and the identity header cannot be forged from a tailnet device. The certificate is issued by Let's Encrypt.

## Installing on the Android phone (Chrome)

| Check | Result |
|---|---|
| Chrome's menu offers | Install app |
| What gets installed | A home-screen shortcut with Chrome's badge, not a WebAPK |
| Listed in Settings > Apps | no |
| Listed in the share sheet | no |
| Opens without the address bar | yes |

Chrome builds a WebAPK through Google's minting server; for a page that exists only on the tailnet it fell back to a shortcut. The likely cause is that the server cannot reach a private address; that was not confirmed. Because the share sheet needs a WebAPK, the Android share entry is left out of M4b, and Add inside the app is the way in on both phones.

## A setting that breaks Tailscale on Android

With Android's Private DNS set to a provider hostname, the phone had no internet while Tailscale was on ("Private DNS server cannot be accessed"). Setting Private DNS to Automatic fixed it. The tailnet name does not resolve on public DNS, so turning off Tailscale's DNS on the phone is not a fix: the phone could not find the Mac.

## Still to run

The iPhone half (Add to Home Screen, opens as a web app) runs once sign-in is live, when the iPhone joins the tailnet.
