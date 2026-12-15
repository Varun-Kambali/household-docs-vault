# Phone screens (overrides MASTER.md where they differ)

Applies at the phone width (`max-width: 47.5rem`), and on a touch screen with little height (`(pointer: coarse) and (max-height: 32rem)`, a phone on its side). Chosen on 2026-12-08 from four directions; the reasons are in `docs/design-rationale.md`, "The phone shell (M4b)". Build only from the tokens in MASTER.md. The phone adds no colour, type size or font.

**One job:** the phone is for three things: look something up, add a paper, and see what is coming up. Every phone screen keeps those three one tap away.

## Bottom bar

- Docked to the bottom edge, full width, on `--color-raised` with a 1 px `--color-border` top edge. No shadow, no glass, no rounded corners, no floating card.
- It pads its bottom by `env(safe-area-inset-bottom)` (using `safe-area-max-inset-bottom` where it is supported), so the iPhone's home bar never sits on a word.
- **Five places, in this order:** Home, Search, Add, Coming up, Menu.
  - Each place is an icon drawn at stroke 2, at the `--icon-bar` size (20 px), above its word, in `--text-cap`.
  - Each takes one fifth of the width and at least `--hit-target` of height. At 360 px a place is 72 px wide, and "Coming up" fits on one line: no word is cut or wrapped.
- **The current place:**
  - Marked by a box around the icon only (`--radius-panel`, `--color-selected` fill, about `3.5rem` by `2rem`), never a square that fills the bar's height.
  - Its label sits below in `--weight-strong` and `--color-brand`, and the place carries `aria-current="page"`.
  - The other places use `--color-text-muted`.
  - The icon box and the weight mark the current place as well as the colour does.
- **Add** is a place like the other four. It is not a raised or larger button.
- **Search** opens `/search` with the field focused. **Menu** opens the Menu sheet.
- **Papers waiting on this phone:**
  - A small count sits on the Add icon, in `--color-brand` on `--color-brand-soft`.
  - The place's accessible name becomes "Add, 2 papers waiting" ("1 paper waiting" for one).
  - There is no extra row and no amber. In Arca amber means "needs your answer", and a waiting paper needs nothing from you.
  - The full sentence is in the reach line.
- The bar hides while the on-screen keyboard is open, and comes back when it closes.
- No motion: the current-place box moves without animation.

## Back control

- On every phone view except Home, a Back button at the left end of the toolbar: an arrow and the word "Back", at least `--hit-target`.
- It goes back in the app's history. With no history, it goes to the parent: a document goes to the screen that opened it (else Home), and a person or an area goes to Home.

## Reach line (the Mac cannot be reached)

- It is the first line under the toolbar, above the screen's heading, in the page's width. It uses the answer status, with its icon, its words and Try again at the end of the line.
- **Fixed words (2026-12-08).** The part in square brackets shows only when papers wait, with "1 paper is waiting" for one:
  - Phone offline: "This phone has no connection. [2 papers are waiting on this phone and will go when it is back.]"
  - Mac away: "The Mac is asleep or out of reach. [2 papers are waiting on this phone and will go when it is back.] Filed papers are still in Drive."
  - App stopped: "The Mac is on, but Arca is not running on it. [2 papers are waiting on this phone.] It has to be started there."

## Sheets and native pickers

- One `<dialog>` sheet rises from the bottom on phones, used for:
  - the Menu (opened from the Menu button on the bottom bar);
  - Coming up row actions (`ReminderSheet`, opened from a row's Actions button).
- It is on `--color-raised`, with its top corners at `--radius-panel`.
- A title row holds the sheet's name and a Close button. The body scrolls inside the sheet, never the page behind it.
- It pads its bottom by the safe area, the same as the bar.
- It opens with `--dur-short` and `--ease`. With reduced motion it appears without sliding.
- **Focus return:** `Sheet` accepts an `opener` callback so closing returns focus to the button that opened it (Menu on the bottom bar, or the reminder row's Actions button) even on iPhone Safari where a tap does not focus the button pressed.
- **Menu** holds what the sidebar holds: Home, Inbox, Coming up, Pinned, People, Areas, and Signed-in devices.
- **Search pickers:** the parts of the "what I understood" sentence stay native `<select>` elements and the custom date range stays two native date inputs, at least `--hit-target` tall under `(pointer: coarse)` and `max-width: 60rem`, so each phone uses its own system picker sheet.
- **Shortcut hints:** `.kbd-hint` hints inside controls are hidden under `(pointer: coarse)`.

## Add screen

- **Heading "Add".** Under it, a choice of two, side by side: "A paper" and "A card".
  - It is a radio group (one is always chosen), not checkboxes.
  - The chosen one has a check icon and the `--color-brand-soft` fill.
- **Under "A paper":** three equal buttons in a row, "Take a photo", "Photos" and "Files". Each is an icon above its word, at least `--hit-target` tall.
- **The chosen pages:** one tray on `--color-well`.
  - Page thumbnails on the left, each with a remove button that is a 44 px target.
  - On the right, the count above Send: "3 pages, one paper". A mixed pick reads as what it will become ("3 papers").
  - Send is the screen's one primary button.
- **"Recent":** one row per paper inside a `--color-raised` sheet panel: its title, then its state in words with an icon.
  - "Waiting on this phone"
  - "Sending"
  - "Reading"
  - "Filed in <person> / <area>", with Open
  - "Needs your answer", with Answer
  - "Waiting for the secrets file", with Unlock
  - "Couldn't be read: <reason>"

  Status colours follow MASTER: Filed is done; Needs your answer and Waiting for the secrets file are answer.
- **"A card" with the Mac away:** "A card needs the Mac. Try again when it is back." Nothing is kept on the phone.
- **Storage full:** "This phone is out of space. The paper wasn't kept; it is still in your Photos or Files."
