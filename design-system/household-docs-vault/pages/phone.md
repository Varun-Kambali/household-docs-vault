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

## Top of the screen

- **Tab screens (Home, Search, Add, Coming up):** no top bar and no Back control. The theme switch (`--hit-target` by `--hit-target`, `--color-raised` fill with 1 px `--color-border`; the sun drawn in `--color-sun` and `--color-sun-ray`, the moon in `--color-moon`) sits at the right end of each screen's heading row: one flex row (`h1` then the switch, aligned on the `h1`'s centre), rendered only on a phone. On Home it sits over the photo band and keeps that `--color-raised` fill and 1 px `--color-border` so it stays readable in both themes.
- **Deeper screens (`person`, `area`, `doc`, `inbox`, `devices`, `notfound`):** one in-flow top row (`<Toolbar>`), never sticky or fixed, with no background, no border, no shadow, no glass, no `data-scrolled` styling and no small scrolled title. It holds Back at the left (arrow plus the word "Back", `--hit-target`, `--color-brand` text, no fill or border) and the theme switch at the right, and scrolls away with the page.
- **Back** goes back in the app's history. With no history, it goes to Home.
- **Safe area:** the page's top padding on a phone is `max(env(safe-area-inset-top), var(--space-4))` so an installed app never puts the heading or top row under the status bar.

## Reach line (the Mac cannot be reached)

- It is the first line in `<main>`, above the screen's heading (and below the Back row on deeper screens), in the page's width. It uses the answer status, with its icon, its words and Try again at the end of the line (the words wrap beside the button, never above it).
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
- **More rows in the Menu:** while rows follow below the screen, the last `--space-8` of the sheet fades out; it is whole again once the last row shows. A row reached by the keyboard stops above the fade. Only the Menu has it: a form in a sheet never fades its buttons.
- **Search pickers:** the parts of the "what I understood" sentence stay native `<select>` elements and the custom date range stays two native date inputs, at least `--hit-target` tall under `(pointer: coarse)` and `max-width: 60rem`, so each phone uses its own system picker sheet.
- **Shortcut hints:** `.kbd-hint` hints inside controls are hidden under `(pointer: coarse)`.

## Add screen

- **Heading row:** "Add" (`h1`) with the phone theme switch at its right end.
- **Choice of two ("What to add"):** one segmented radio group (`--hit-target` tall, `--radius-control` container on `--color-well`, 1 px `--color-border`) for "A paper" and "A card". The chosen half uses `--color-brand-soft`, `--color-brand` text, `--weight-strong` and a check icon. Keyboard focus on the hidden radio draws the focus ring on its label.
- **Under "A paper":** one `--color-raised` panel (1 px `--color-border`, `--radius-panel`, `--shadow`, rows divided edge to edge by 1 px `--color-border` lines, never a card inside a card) with three row buttons, each at least `calc(var(--hit-target) * 1.5)` tall: a 2.5rem (`--control-height`) square icon well (`--color-brand-soft`, `--radius-control`, icon in `--color-brand`), the title in `--weight-strong`, a muted description (`aria-describedby`), and a chevron at the right.
  - "Take a photo" / "Photograph each page"
  - "Choose from Photos" / "Every page of one paper"
  - "Choose a file" / "PDFs and scans from Files or Drive"
- **Under "A card":**
  - With the Mac reachable: the same panel with one row: the card icon well, "Upload a card", the muted line "Read on the Mac. Its number and security code are never shown here.", and a chevron; it opens the card upload dialog (`aria-haspopup="dialog"`).
  - With the Mac away: "A card needs the Mac. Try again when it is back." with no row. Nothing is kept on the phone.
- **The chosen pages:** one `--color-raised` panel under the ways (`1 px --color-border`, `--radius-panel`, `--shadow`).
  - Page thumbnails on the left (on `--color-well`), each with a remove button that is a 44 px target.
  - Two pages or more: the thumbnails take the width and wrap, so every page shows whole with its remove button, and the count and Send go on a line under them.
  - With one page, on the right, the count above Send: "3 pages, one paper". A mixed pick reads as what it will become ("3 papers").
  - Send is the screen's one primary button.
- **"Recent":** one row per paper inside a `--color-raised` sheet panel (1 px `--color-border`, `--radius-panel`, `--shadow`): its title, then its state in words with an icon.
  - "Waiting on this phone"
  - "Sending"
  - "Reading"
  - "Filed in <person> / <area>", with Open
  - "Needs your answer", with Answer
  - "Waiting for the secrets file", with Unlock
  - "Couldn't be read: <reason>"

  Status colours follow MASTER: Filed is done; Needs your answer and Waiting for the secrets file are answer.
- **Rhythm:** `--space-6` between groups, `--space-7` above the "Recent" heading, `--space-4` inside a group, and no two controls closer than `--space-3`.
- **After Send** the waiting paper is scrolled into view above the bottom bar, so a long reach line cannot hide it.
- **While a paper is being read,** one muted line over the list says "The Mac is at work. A photo can take a minute or two, two hours of sound about nine."
- **Storage full:** "This phone is out of space. The paper wasn't kept; it is still in your Photos or Files."
