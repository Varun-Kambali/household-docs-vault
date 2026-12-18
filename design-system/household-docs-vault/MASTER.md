# Design system: Arca (household-docs-vault)

> When building a screen, read `pages/<screen>.md` first. Its rules override this file. Otherwise follow this file exactly. Components use the semantic tokens only, never raw values; the values live in `web/src/styles/tokens.css` and `web/src/styles/tokens.test.ts` pins them. The reasons for each choice are in `docs/design-rationale.md`. The screen files in `pages/` still describe the screens as they were before the redesign and are rewritten one by one as each screen is rebuilt on these tokens.

**Brief:** a private safe for a family's papers, on one Mac and later on the phone. It files each paper under the right person, finds it when asked and warns before something lapses. It feels calm, personal and precise. It never shows an answer it cannot point to on the page, never hides that it was unsure, and never lets a document vanish without a trace. It looks like Finder and Drive, built for a household. It must not look like a SaaS dashboard.

## Identity

- **Name:** Arca. **Mark:** `web/src/app/Mark.tsx`, a safe door in forest green with a paper dial, a red pointer, four pips in the first four person colours (their lite values, because the door is dark in both themes) and a folded corner. The dial turns once at launch (`--dur-mark`), skipped with reduced motion.
- **Wordmark:** the system serif (`ui-serif, "New York", Georgia`), weight 600, `--color-brand`. It is the only serif in the app.
- **Type, icon and press tokens:** `--font-serif` and `--tracking-wordmark` are for the wordmark only; `--icon-switch`, `--stroke-icon` and `--press-scale` size the theme switch's icon and its press. The remaining numbers in `brand.css` are viewBox coordinates inside the mark and the sun, which are drawing geometry, not layout.
- **Theme switch:** `web/src/app/ThemeSwitch.tsx`, a sun that turns into a moon, 32 px at the right end of the toolbar on a desktop, and 44 px on a phone (at the right end of the heading row on tab screens, or at the right end of the in-flow Back row on deeper screens). The choice is kept in `localStorage['arca.theme']`; with none, the system setting decides. `data-theme` on `<html>` carries it.

## Colour

One brand hue, forest green, for actions, selection, focus and the citation box. Neutrals are tinted green-grey. Five statuses each own a colour, and people own six more. No colour carries meaning alone: each state also has an icon and words, and a person colour always sits beside a name or initial.

### Neutrals and brand

| Token | Light | Dark | Job |
|---|---|---|---|
| `--color-bg` | `#F2F4F1` | `#0B0E0D` | window background (canvas) |
| `--color-sidebar` | `#EAEEE9` | `#0F1211` | sidebar (source list) |
| `--color-raised` | `#FFFFFF` | `#151A18` | panels, cards, dialogs, the theme switch |
| `--color-well` | `#E8ECE7` | `#101413` | a recessed area: a board column, the grey around a page image (`--color-canvas` is an alias) |
| `--color-border` | `#D8DED7` | white at 7% | dividers and panel edges |
| `--color-line-strong` | `#C7CFC8` | white at 12% | a hover edge, the tree line |
| `--color-control-border` | `#7C8780` | `#6B7770` | input and checkbox borders (3:1 or more) |
| `--color-text` | `#17201C` | `#E4E9E5` | body text |
| `--color-text-muted` | `#56625B` | `#A1ACA5` | secondary text, metadata |
| `--color-text-faint` | `#626D66` | `#8A958E` | counts, section labels, hints (4.5:1 or more; light is 4.51 on `--color-well`) |
| `--color-text-on-glass` | `#3A4540` | the muted text colour | muted text on glass: the toolbar's icon buttons, the search field's text and key hint, the summary's small labels |
| `--color-brand` | `#1F4A3E` | `#7CC4A6` | actions, selection, links, the wordmark (`--color-primary` is an alias) |
| `--color-brand-hover` | `#183C32` | `#93D2B7` | a hovered brand button |
| `--color-brand-soft` | `#DDE9E1` | `#1F3A30` | the selected row in a list (inbox, search, the palette, the viewer), a focus halo |
| `--color-brand-tint` | `#E8F0EA` | `#1A2B24` | a faint brand wash |
| `--color-on-primary` | `#FBFCF9` | `#0E1A15` | text on a brand button |
| `--color-focus` | `#2B6553` | `#8FD0B4` | the focus ring |

`--color-paper` `#F3EEDF` is the page colour of a document thumbnail and the dial of the mark. It does not change in dark mode, because a scanned page stays white.

### Status

Each status has a mid colour for fills and icons (`--color-<name>`), an ink for text (`--color-<name>-ink`) and a soft background (`--color-<name>-soft`). Text always uses the ink. The old names stay as aliases of the inks: `--color-doubt` is the answer ink, `--color-doubt-bg` the answer soft, `--color-danger` the expired ink, `--color-success` the done ink.

| Status | Mid, light | Ink, light | Soft, light | Means |
|---|---|---|---|---|
| answer | `#C27A06` | `#7E4C00` | `#FCF1DC` | needs your answer (and "not sure") |
| due | `#4E6A86` | `#34495E` | `#E6ECF2` | due soon |
| expired | `#C4402E` | `#8F2A1D` | `#FBE8E4` | expired, overdue, destructive |
| missing | `#6C7570` | `#48504B` | `#EEF0EE` | not on file |
| done | `#2E8A57` | `#1C6038` | `#E2F2E8` | done, filed, saved |

Dark:

| Status | Mid | Ink | Soft |
|---|---|---|---|
| answer | `#E59F2E` | `#F2C778` | `#2E2412` |
| due | `#8AA5C2` | `#BCD0E4` | `#1C2530` |
| expired | `#E5654F` | `#F3A597` | `#32191A` |
| missing | `#8C958F` | `#C2CAC4` | `#212723` |
| done | `#4DB57C` | `#99DBB5` | `#152A1E` |

Round marks mean a person, square marks a status.

### People

Six slots in household order (the order `/v1/people` returns); a seventh person reuses slot 1. `--color-person-N` is the deep value in light and the lite value in dark. `--color-person-N-deep` and `--color-person-N-lite` hold each value in both themes: a pin on a page thumbnail uses deep (the paper stays light), and the mark's pips use lite. `--color-on-person` is the initial on a face: `#FFFFFF` in light, `#121614` in dark.

| Slot | Deep | Lite |
|---|---|---|
| 1 | `#3E3EB3` | `#B4B0E8` |
| 2 | `#873041` | `#FB9892` |
| 3 | `#067971` | `#31A5A4` |
| 4 | `#7D6622` | `#B0A11B` |
| 5 | `#7D2A79` | `#CF88C8` |
| 6 | `#7D68A2` | `#BBB2CE` |

### Area tiles

Each of the twelve areas has a soft tile (`--color-area-<id>`) and an ink for its icon (`--color-area-<id>-ink`). Light soft tiles sit at OKLCH lightness 0.94 and inks at 0.45; dark tiles at 0.28 and 0.82.

| Area | Tile, light | Ink, light |
|---|---|---|
| insurance | `#E1EDE5` | `#1F4A3E` |
| purchases | `#FFE5D8` | `#873D02` |
| identity | `#EFE5F1` | `#7C4688` |
| vehicle | `#E3ECF7` | `#2F63A8` |
| work | `#D1F3F4` | `#026266` |
| education | `#E9E9FF` | `#504994` |
| tax | `#ECEED3` | `#595901` |
| cards | `#FEE2F1` | `#823564` |
| medical | `#FEE4E5` | `#8B333F` |
| property | `#E3F0D8` | `#3E6102` |
| rent | `#D3F1FD` | `#045E78` |
| utilities | `#F8E9D2` | `#714E04` |

Dark values are in `tokens.css`.

### Same in both modes

`--color-cite` (`#1F4A3E`) and `--color-cite-fill` draw the citation box on the page image, which stays light in dark mode. The mark has its own tokens (`--color-mark-*`) and the switch has `--color-sun`, `--color-sun-ray` and `--color-moon`.

### Layers

`--shadow` is the one shadow: `0 0 0 1px rgb(23 32 28 / 0.07), 0 8px 20px -14px rgb(23 32 28 / 0.35)` in light, and `0 0 0 1px rgb(255 255 255 / 0.07), 0 10px 24px -16px rgb(0 0 0 / 0.8)` in dark: a one-pixel ring plus a soft lift. A higher layer in dark is also a lighter surface. The toolbar and the column heads carry only the 1 px `--glass-line` ring; the summary carries that ring plus the one shared `--shadow`.

### Glass

Exactly three surfaces are frosted: the floating toolbar, Home's summary and Home's column heads. Nothing else is. The toolbar stays inset `--space-2` from the top edge even when the page scrolls; `--toolbar-bottom` (its height plus that gap) is where sticky heads and side panes start. Each is a translucent fill with a hairline ring over a blurred backdrop. Without `backdrop-filter` support, the fill is a solid `--color-raised`.

| Token | Light | Dark | Used for |
|---|---|---|---|
| `--glass` | white at 58% | `#121715` at 55% | the fill of all three |
| `--glass-line` | `#17201C` at 10% | white at 10% | the 1 px ring |
| `--glass-field` | white at 50% | white at 4% | the search field inside the toolbar |
| `--glass-dim` | `brightness(1)` | `brightness(0.35)` | part of the backdrop filter on the toolbar and the column heads only; it is for dark, since light is `brightness(1)`, which does nothing. The summary does not use it: it scrolls with the page and only sits over the photo |
| `--blur-toolbar` | 18px | 18px | the toolbar's backdrop blur |
| `--blur-summary` | 24px | 24px | the summary's |
| `--blur-colh` | 16px | 16px | the column heads' |

**The contrast rule.** The toolbar and the column heads float over content Arca does not control, a household's own scans. Their text must pass AA over the worst backdrop: a pure black scan in light, a pure white page in dark. That is why `--color-text-on-glass` and `--glass-dim` exist. The summary only sits over the photo, so it has the clear glass.

**The photo band** behind Home: `--band-height` 19rem (304 px), `--band-fade` 70% (where it starts to fade into the page), `public/grain.svg` for the grain, `--band-opacity` 0.85 in light and 0.75 in dark. `--band-filter` is `none` in light and `brightness(0.45) saturate(0.9)` in dark. `--date-on-band` is the muted text colour in light and the full text colour in dark.

### The sidebar chip

The current row is a raised chip: `--color-raised` with `--shadow`. It slides to the new row in `--dur-short` with `--ease`, is placed without a slide on first paint, hides when no row is current, and is placed again when the phone sheet opens. It moves instantly under reduced motion.

## Type

- **Text:** Geist, then the system sans stack as the fallback: `'Geist', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`.
- **Identifiers:** Geist Mono, then the system mono stack, `'Geist Mono', ui-monospace, "SF Mono", Menlo, Consolas, monospace`, for ID, policy, account and serial numbers only. The command key glyph in the search hint is not in Geist Mono's Latin subset and falls back to the system mono.
- **Fonts are bundled, never fetched.** Geist and Geist Mono 5.3.0 by Vercel, SIL Open Font License 1.1, from the Fontsource packages: Latin subset, one variable-weight file each (`web/src/styles/fonts.css`), `font-display: optional`. The Geist file is preloaded from the page head at build time, so the first visit renders in Geist and text never shifts. No font CDN: the app is private and must work offline.
- `font-variant-numeric: tabular-nums` on every date, amount and number column.

| Token | Size / line height | Weight | Use |
|---|---|---|---|
| `--text-cap` | 12 / 1.4 | 400 | section labels, dates under a name |
| `--text-sm` (`--text-caption`) | 13 / 1.4 | 400 | metadata, captions, buttons, the part labels of the "what I understood" sentence |
| `--text-body` | 14 / 1.5; 16 on a phone | 400 | body, list rows, inputs |
| `--text-md` | 15 / 1.4 | 400 | a ticket's title, the summary sentence |
| `--text-lg` (`--text-heading`) | 17 / 1.3 | 600 | panel and section headings |
| `--text-xl` | 22 / 1.25 | 600 | the filed-this-week number |
| `--text-title` | 34 (2.125rem) / 1.15; 28 (1.75rem) on a phone | 600 (`--weight-title`) | screen title (one per screen), tracking `--tracking-title` -0.025em |
| `--text-hello` | 44 (2.75rem) / 1.1; 36 (2.25rem) on a phone | 600 | Home's day name, tracking `--tracking-hello` -0.03em |
| `--text-xxl` (`--text-answer`) | 30 / 1.1 | 600 | the answer value on Search, the focal point |

The sizes are the ones in `tokens.css`, not a ratio; a text field is 16 px on a phone so nothing zooms. The two display sizes (title and hello) are larger on purpose, for type contrast. The global `h1` takes the title weight and tracking. Sentence case for every heading and button. At most three text emphasis levels on a screen. No all-caps labels, no labels above headings, no italic emphasis words.

## Space and layout

- **Spacing scale (4-point):** `--space-1` 4, `--space-2` 8, `--space-3` 12, `--space-4` 16, `--space-5` 24, `--space-6` 32, `--space-7` 48, `--space-8` 64. Nothing outside it.
- **Proximity:** 8 inside a group, 24 or 32 between groups.
- **Shell:** a sidebar of 248 px (`--sidebar-width`, a source list as in Finder) and the main area, with a 52 px toolbar floating above the screen. The sidebar's groups are Home, Inbox and Coming up; Pinned; People (each person opens their page, with their areas under a chevron, and Home papers last); and Areas with counts, the empty ones folded. Search is the toolbar's box, and Cmd+K opens the palette. Under 47.5rem the sidebar is a sheet opened by the Menu button.
- **Main area:** `max-width: 1200px` (`--container-max`), centred, padding 24 (16 on phones). The Viewer is the exception: its page canvas uses the full width.
- **Inbox widths:** `--measure-bar` 30rem (the progress bar), `--question-width` 26rem (the question beside the page image), `--dialog-width` 32rem (a password dialog), `--activity-time-width` 5rem (the clock time) and `--activity-step-width` 7rem (the first two columns of an activity row; the day is a heading over its rows). The 60rem breakpoint stays a literal, as media queries cannot read tokens.
- **Other named layout values:** `--inspector-width` 20rem (320 px: the viewer's inspector and the answer's page image), `--finder-type-width` 9rem and `--finder-people-width` 11rem (finder row columns), `--list-date-width` 7rem, `--list-type-width` 9rem and `--list-people-width` 11rem (list row columns), `--page-max-height` 70dvh (the Inbox page image), `--number-width` 5rem (a number box in the reminder times dialog), `--action-slot-done` 4.75rem, `--action-slot-snooze` 4.625rem and `--action-slot-calendar` 8rem (the three action slots in a Coming up row on a screen wider than 60rem), `--dialog-wide-width` 48rem (the checklist dialog) and `--check-column-width` 14rem (a column of one area's kinds in it), `--outline-offset` 2px (the gap between a control and its focus ring), `--outline-inset` -2px (a ring drawn inside a row), `--outline-width` 2px and `--outline-width-strong` 3px (the active-row marker and the focused citation box). The measure of the loading skeleton is `--measure-bar`.
- **Alignment:** text is left-aligned. Only short empty-state messages are centred.

## Components

- **Radius:** `--radius-control` 6 (buttons, inputs, selected row), `--radius-panel` 10 (panels, dialogs, popovers), `--radius-mark` 2 (status marks and tags only). Round (`--radius-round`) still means a person. Page images have no radius. No pill shapes.
- **Buttons, not links, for actions:** actions are buttons, never underlined links; links stay links only where they go to a place (a paper, a person, an area). Primary (filled `--color-brand`, text `--color-on-primary`) at most one per screen, and on Home only inside an open ticket. Secondary (`--color-raised` with `--color-control-border`). Quiet danger for Sign out and Discard (`--color-expired-soft` fill, `--color-expired-ink` text, `--color-control-border`). Labels are verb plus object ("Open at page", "File it").
- **Rows and cards:** the papers on an area page are rows separated by space or a 1 px `--color-border` line, as in Things, with no card per row. A ticket on Home or a person's page is a row in its group's sheet: one line that opens in place, with its buttons inside the open row, and no card of its own (see Sheets). A selected row in a list gets `--color-selected` (an alias of the soft brand, `--color-brand-soft`) behind it, and the selection is shown by the row's text weight as well as the colour. The sidebar's current row is the raised chip instead (see The sidebar chip).
- **Panels:** one level of panel. A panel never holds another panel.
- **Status:** shown as an icon plus words, never a coloured badge alone. Date statuses (expired, running out, not on file, on file) use the table in `pages/coming-up.md`, on Coming up and What we have alike; amber is never one of them. Two doubts, both amber with an icon: "Not sure: <what>" is for a value the app read but doubts (the name on a file), and "Couldn't read: <words>" is for a part of the prompt that code could not turn into a person or a date ("Couldn't read: before Diwali"). A disabled primary button says why in a line beside it ("Choose who this belongs to").
- **Row actions:** actions on a row (such as Rename, Sign out, Remove or Snooze) are buttons too (secondary or quiet danger), not underlined text links. Links stay links only where they go to a place.
- **Hit targets:** on phones (under 47.5rem; text fields and selects from 60rem down) every control, select, date input and row is at least `--hit-target` (44 px) tall, and a radio or checkbox row is one label, so the whole row is the target. Native file inputs take the `.button` look through `::file-selector-button`, which is also `--hit-target` tall on phones.
- **Phone menu:** under 47.5rem the Menu button opens the sidebar as a sheet from the left, with a scrim, and carries `aria-expanded`.
- **Icons:** one SVG set (Lucide), stroke 1.5 px, 16 or 20 px, always with a text label or an `aria-label`.
- **Every control has every state:** default, hover, focus-visible (`--outline-width` `--color-focus` ring, `--outline-offset`), active, disabled, loading, error, empty. Rows, selects and date inputs have `:active` and `:disabled` rules too. The citation box adds a second ring (box-shadow) when it has focus, so focus differs from rest.
- **Layers:** `--shadow` for floating layers only. In dark it is a white ring at 7% plus a deep soft drop, and a higher layer is also a lighter surface.

### Sheets

- **Sheet:** a group on a page is one panel: `--color-raised`, 1 px `--color-border`, `--radius-panel`, the existing `--shadow` and nothing heavier. Its heading row spans the panel edge to edge (icon tile, title, count at the inline end) and is divided from the rows by 1 px `--color-border`. Rows sit inside, divided by 1 px lines, with no box of their own. Never a card inside a card, and never a column heading inset inside its column.
- **Icon tile:** a 28 px square in `--radius-control`, filled with `--color-<status>-soft`, holding the status icon in `--color-<status>-ink`. It sits only in a sheet's heading row.
- **Tag:** a squared status tag (`--radius-mark`), `--color-<status>-soft` fill, `--color-<status>-ink` text, `--text-sm`, an icon before the words. Status is always an icon plus words.
- **Status mark:** a 10 px square in `--radius-mark`. Round still means a person only.
- **Readable width:** Devices keeps a readable width (about `40rem`) on the Mac.

## Motion

- Ease `--ease` (`cubic-bezier(0.16, 1, 0.3, 1)`). `--dur-micro` 160 ms for hover and press, `--dur-short` 240 ms for an unfold, a tuck or the theme switch. Only `transform` and `opacity` move; colour changes may transition. Never `transition: all`.
- Two longer plays, both once: the mark's dial at launch (`--dur-mark` 1.6 s) and the theme spread (`--dur-spread` 480 ms, a circle growing from the switch through the View Transitions API where the browser has it).
- Continuity morphs use same-document View Transitions, each `--dur-short` (240 ms) with `--ease`: a paper on a Home card into the viewer's page, and a person's face in the sidebar into the face on their page. They run only on a plain click or Enter, and focus ends on the new screen's heading. A morph whose target never appears gives up after 300 ms and leaves no `view-transition-name` behind. The sidebar chip slides in the same 240 ms. Without View Transitions support, every change is instant.
- No scroll reveals, no animation library, no looping or pulsing motion.
- `prefers-reduced-motion: reduce` turns every transition and animation off and shows the end state; the chip jumps and the morphs are instant.
- Waiting for the full reading (a median of 3.24 s, `evals/results/2026-11-28_search_test_93a99db.json`) shows the quick results at once and a text line ("Reading your question"). Nothing pulses.

## Anti-patterns (do not use)

- A dashboard home of stat tiles, charts and KPI cards. Home is a board of tickets to deal with, not a report.
- Cards inside cards, a card for every row, badges or pills as decoration.
- Labels above headings, display or italic serif headlines, one coloured word in a heading. The wordmark is the one serif.
- Cream with terracotta or acid green, gradients, glow, a frosted surface beyond the three listed under Glass. The mark's door and fold are the one gradient, and it is a logo, not a surface.
- Pulsing or "live" dots, emoji, stock illustrations.
- Any font or asset fetched from a CDN. Fonts are bundled and served by the app.
- Colour as the only signal of a state.
- An answer without its page and line, or a doubt shown only in colour.

## Before a screen ships

Run the critique checklist in `docs/design-rationale.md` ("Critique checklist and design audit"), at 1440 and 375 px, in light and dark, keyboard only.
