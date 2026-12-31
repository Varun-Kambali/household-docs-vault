# Design rationale

The tokens are in `design-system/household-docs-vault/MASTER.md`, and the screen rules are in its `pages/` folder. This file says why each choice was made.

## Brief and mood

I redesigned the app after I found the first version crude: no home screen, a flat sidebar of sixteen links, forms on a blank page, lists that read like spreadsheets, and no identity. The app is now called Arca. The brief changed with it.

1. **Who and where:** my family's papers, on my Mac in a browser, and later on my phone. Four people, each with their own papers.
2. **What it is for:** a private safe for a family's important papers. It files each paper under the right person, finds any of them when asked, and warns before something lapses. Every design choice is checked against that sentence.
3. **Feel:** calm, personal and precise. Calm because these papers are stressful (insurance, IDs, medical reports). Personal because every paper belongs to someone, so people get colours. Precise because the answers are numbers, dates and names. Private because nothing leaves the Mac.
4. **Never:** show an answer it cannot point to on the page; hide that it was unsure; let a document vanish without a trace. Card numbers and passwords never reach the screen at all, because they stay in the KeePass file. The architecture handles that, not the design.
5. **Looks like** Finder and Google Drive, re-drawn for a household. **Must not** look like a SaaS dashboard.

What follows from the brief:
- The documents are the content, so the interface stays quiet around them. Finder gives me the window: a sidebar, a toolbar and a main area. Drive gives me the file views.
- Identity comes from a name, a mark and one colour per person, not from decoration. A name, a safe-door mark and forest green say "a safe for papers" without a stock illustration.

## Palette

I write colours as hex in the token file now, because I measure and compare them in tools that read hex, and I keep the OKLCH numbers in my notes. Lightness in OKLCH matches what the eye sees, so I used it to place each pair before I measured it.

- **Brand, forest green `#1F4A3E`:** the Tijori is the Indian family safe, and its door is dark metal. Deep green reads as private, steady and old-fashioned in a good way, and it is far from the blue of every dashboard. It carries actions, selection, links, the wordmark and the citation box. Dark mode lifts it to `#7CC4A6`, lighter and softer, because a deep green is invisible on a dark surface. Brand on the canvas measures 9.01 in light and 9.52 in dark.
- **Neutrals:** about 95% of the pixels are background, text and lines, so they matter more than the brand. They are green-grey, so the page reads as one family instead of a grey frame around a green button. In the glass refresh (below) I moved them a step: light canvas `#F2F4F1`, sidebar `#EAEEE9`, raised white, well `#E8ECE7`, border `#D8DED7`, so the white glass has a grey to sit on. Dark mode is now an obsidian: canvas `#0B0E0D`, sidebar `#0F1211`, raised `#151A18`, well `#101413`, with borders drawn as white at 7% instead of a solid grey. A higher layer is still a lighter surface, because a shadow barely shows on dark.
- **Paper `#F3EEDF`:** the colour of a document thumbnail and of the mark's dial. It stays the same in dark mode, because a scanned page stays white.
- **Five statuses, each with a mid, an ink and a soft:** needs your answer (amber), due soon (slate blue), expired (red), not on file (grey) and done (green). I used to have one amber meaning "not sure" and one red meaning danger, and the rest was plain text. Home needs to sort papers into these five states at a glance, so each got its own colour. The mid colour fills a chip or an icon, the soft colour is the row or panel behind it, and the ink is the only one used for text, because the mids are too light to read as text (amber 3.21 on the canvas, done green 3.99). Every ink on its soft background is 6.4 or better in light and 8.2 or better in dark. A status is still an icon plus words, never colour alone.
- **People, six colours:** I wanted a face, a pin and a dot for each person that tell people apart at a glance, also for the one in twelve men who cannot tell red from green. I searched colour sets by computer and kept the set that maximises the smallest difference between any two people, measured as CIEDE2000 in normal vision and in simulated protan, deutan and tritan vision. The smallest difference between the four people of my family is now 14. The first set I tried (blue, purple, green, brown) had a smallest difference of 4.3, and its green person colour was 5.2 away from the "done" green, so a person could look like a status. With slots 5 and 6 added (magenta `#7D2A79`, grey-violet `#7D68A2`) the smallest difference in light is 8.3 (protan, slots 1 and 5), and in dark 6.3 (deutan, slots 1 and 5); a colour never appears without a name beside it, so that is enough.
- **Deep and lite:** each person colour has a deep value for light surfaces and paper, and a lite value (OKLCH lightness 0.72 to 0.78) for dark surfaces and for the mark's pips. I made the lite twin of slots 5 and 6 by keeping their hue and searching lightness and chroma for the largest smallest difference, with at least 6:1 against the dark canvas and 4.5:1 against the raised surface. The grey-violet's lite twin is nearly neutral (`#BBB2CE`) because anything more saturated at that lightness collapsed into the magenta for protan eyes.
- **Round means person, square means status.** The shape tells the two kinds of colour apart before the eye reads them.
- **Area tiles:** each of twelve areas gets a soft tile and an ink for its icon. I fixed the lightness (tile 0.94, ink 0.45; dark 0.28 and 0.82) and moved only the hue, so the tiles look like one set. I spread the hues away from the status and person hues as far as twelve tiles allow. They are low in chroma and always have an icon and a label, so the tile is never the only signal.
- **Citation, forest green in both modes:** the box is drawn on the page image, and a scanned page stays white in dark mode. A dark-mode brand colour would be too faint on white, so the citation uses the deep brand in both modes.

**Measured pairs (WCAG 2.x ratios; 4.5 for text, 3 for borders, focus and non-text).** The light faint text moved from `#646F68` to `#626D66`, because the old value was 4.38:1 on the new well and the new one is 4.51.

| Pair | Light | Dark |
|---|---|---|
| Text on canvas | 15.07 | 15.78 |
| Text on raised | 16.67 | 14.32 |
| Text on sidebar | 14.21 | 15.32 |
| Muted text on canvas | 5.76 | 8.27 |
| Muted text on sidebar | 5.44 | 8.04 |
| Muted text on raised | 6.38 | 7.51 |
| Faint text on canvas | 4.87 | 6.25 |
| Faint text on sidebar | 4.59 | 6.07 |
| Faint text on raised | 5.39 | 5.68 |
| Brand on canvas | 9.01 | 9.52 |
| Brand on raised | 9.97 | 8.64 |
| Text on a brand button | 9.68 | 8.75 |
| Text on a hovered brand button | 11.78 | 10.31 |
| Brand on the current row (the raised chip) | 9.97 | 8.64 |
| Text on the current row (the raised chip) | 16.67 | 14.32 |
| Focus ring on canvas | 6.15 | 10.94 |
| Focus ring on sidebar | 5.80 | 10.63 |
| Focus ring on raised | 6.80 | 9.93 |
| Control border on canvas | 3.37 | 4.15 |
| Control border on raised | 3.73 | 3.77 |
| Answer ink on its soft | 6.42 | 9.60 |
| Due ink on its soft | 7.81 | 9.79 |
| Expired ink on its soft | 7.06 | 8.25 |
| Missing ink on its soft | 7.26 | 9.09 |
| Done ink on its soft | 6.51 | 9.52 |
| Person colours on raised, light (slots 1 to 6) | 8.25, 8.30, 5.27, 5.53, 8.47, 4.80 | |
| Person colours on paper, light (pins; slots 1 to 6) | 7.11, 7.16, 4.55, 4.77, 7.30, 4.14 | |
| Person colours on canvas, dark (slots 1 to 6) | | 9.53, 9.24, 6.51, 7.35, 7.40, 9.58 |
| Person colours on raised, dark (slots 1 to 6) | | 8.65, 8.39, 5.91, 6.67, 6.71, 8.70 |
| Initial on a face (white on deep; near-black on lite) | 4.80 or better | 6.13 or better |

The sidebar and the selected row exist in both themes, so every pair above has a value in both. The three dark sidebar pairs (text, muted text and the focus ring on `#0F1211`) are worked out from the token values with the same WCAG formula that reproduces the faint-on-sidebar and faint-on-canvas numbers above (6.07 and 6.25), not read from a rendered page.

Every text pair is 4.5:1 or better. The control border passes the 3:1 bar for borders with a small margin: 3.37 in light on the canvas and 3.77 in dark on the raised surface. The area tile pairs (icon ink on tile) are in the table below.

| Area | Ink on tile, light | Ink on tile, dark |
|---|---|---|
| insurance | 8.28 | 6.95 |
| purchases | 6.47 | 8.19 |
| identity | 5.55 | 7.05 |
| vehicle | 5.07 | 7.36 |
| work | 6.06 | 8.53 |
| education | 6.45 | 8.25 |
| tax | 6.21 | 8.39 |
| cards | 6.57 | 8.11 |
| medical | 6.60 | 8.16 |
| property | 6.08 | 8.53 |
| rent | 6.18 | 8.47 |
| utilities | 6.29 | 8.31 |

## Type

- **Geist for the interface** (December 2026). It replaced the system sans, which was SF Pro on the Mac. Geist has more character at large sizes, and the bigger titles of the glass refresh need that. The system stack stays behind it as the fallback.
- **One serif, for the name only.** "Arca" is set in the system serif (New York on the Mac) at weight 600 in the brand colour. A name in a different voice from the interface reads as a signature, like the lettering on a safe door. It is the only serif, so it never competes with the sans text, and it costs no download.
- **Fonts are bundled, never fetched.** Geist and Geist Mono 5.3.0 (Vercel, SIL Open Font License 1.1) come from the Fontsource packages, Latin subset, one variable-weight file each, and are served by the app itself. A font CDN would still add a network request from a private, offline app, so there is none. They use `font-display: optional`: the file loads from this Mac, so it is used if it is ready at first paint, and the text never shifts. I preload the Geist file from the page head at build time. Without the preload, the first visit after every install or update showed the system font. With it, the first paint is already in Geist.
- **Geist Mono** for identifiers only: policy, account, ID and serial numbers. These get read character by character and compared, and a mono face keeps 0 and O, 1 and l apart. The command key glyph in the search hint is not in Geist Mono's Latin subset, so that one glyph falls back to the system mono font.
- **Tabular figures** on every date and amount, so columns of numbers line up like a bank statement.
- **Scale and sizes:** the sizes are 12, 13, 14, 15, 17, 22 and 30 px (`--text-cap`, `--text-sm`, `--text-body`, `--text-md`, `--text-lg`, `--text-xl`, `--text-xxl`), and I do not claim a ratio between them. Body is 14 px on a desktop and 16 px on a phone. I chose 14 on a desktop because the Home design I approved was set at it, and a window like Finder's carries more on screen at that size. I chose 16 on a phone because it is the smallest size iOS does not zoom into when a field takes focus. The answer value at 30 px is the largest body-level thing on Search, because it is what I came for. The filed-this-week number stays at 22 px. The glass refresh made the two display sizes bigger on purpose: `--text-title` is 2.125rem (34 px, line 1.15, was 22 px) and Home's day name `--text-hello` is 2.75rem (44 px, line 1.1, was 30 px). On a phone they are 1.75rem and 2.25rem. A big title next to small body text is the type contrast I wanted, so the title now reads first and the rest stays quiet.
- **Tight titles:** titles use weight 600 (`--weight-title`) with tracking of -0.025em, and the hello -0.03em. Large type looks loose at default spacing, so I pull it in a little. The global `h1` takes both.
- **Line height and weights:** 1.5 for body and 1.15 to 1.3 for headings. The weights are 400 and 600 (`--weight-strong`, which the titles alias), and a count is bold at 700 (`--weight-count`), the one place I allow it. Hierarchy comes from size and weight, not colour.

## Spacing and layout

- **Spacing:** a 4-point scale (4, 8, 12, 16, 24, 32, 48, 64) and nothing outside it. Space inside a group is 8; space between groups is 24 or 32. Space then does the grouping, so I don't need boxes.
- **Shell:** a 248 px sidebar (`--sidebar-width`, 15.5rem) as in Finder, beside the main area, with a 52 px toolbar floating above the screen (`--toolbar-height`). Under 47.5rem (760 px) the sidebar becomes a sheet that slides in from the left, opened by a menu button. A second breakpoint at 60rem (960 px) keeps a 44 px floor under text fields and selects, and the Coming up action buttons sit in three columns only above it. The main area is capped at 1200 px (`--container-max`, 75rem) and centred, so lines don't stretch on a wide screen.
- **Viewer:** uses the full width, because the page image is the content.
- **Text:** left-aligned for easy scanning. Only a short empty-state message is centred.

## Components

- **Radius:** 6 for controls and 10 for panels, both close to macOS. No pills: a pill shape says "badge", and the app has no decorative badges.
- **Buttons:** one primary button per screen at most, so the next step is never in doubt. Labels say verb plus object ("Open page", "File it"). A ticket's buttons are 32 px tall on a desktop, the same as the toolbar (D-039), and 44 px on a phone.
- **Sidebar:** four groups under the brand line, as in Finder's source list: Home, Inbox and Coming up; Pinned; People; Areas. Each person has a face, a name and a count, and a chevron unfolds the areas that person has papers in. Home papers, the household's own page, sit last under People with a house glyph. Areas show their counts and the empty ones fold under "<n> empty areas". Browsing an area still needs no typing and no model, and it works when a prompt is misread. The waiting count sits beside Inbox as plain text ("Inbox 3"), never a badge. Pins are kept in the browser, so they belong to this Mac. Under 47.5rem it is a sheet opened by the Menu button. Search is the toolbar's box at top right on every screen, and Cmd+K opens the palette from it.
- **Rows and cards.** The papers on an area page are rows: a card per row is a box doing the job that space can do. A ticket on Home or on a person's page is a card, because a ticket is one thing to deal with and has its own buttons. The papers on a person's page, and the area page's grid view, are card grids. Panels are one level deep and never nested.
- **Status:** always an icon plus words. The Inbox count is plain text beside its name, not a red dot.
- **Status words for dates (M4a):** expired is red with an X, running out is ordinary text with a clock, not on file is muted with a dashed circle, and on file is a muted tick. On file was green at first. A healthy row is the normal case, and a green tick repeated on every one of them was the loudest mark on a page whose point is "Needs attention", so colour now stays only for what needs action and the tick keeps its icon and words. I kept amber out of it: amber already means "the app is not sure", and if it also meant "due soon" I would have to stop and work out which one a yellow row is. A renewal date is plain information, so it gets plain text, and the clock and the words carry it.
- **Coming up (M4a):** rows are grouped as Overdue, This week, then one heading per month, the way Things 3 shows what is upcoming. The nearest things get the most room and later months shrink to a heading each. Done and Snooze leave a line with Undo for 10 seconds, the same promise the Inbox makes: nothing disappears without a trace. The count beside it in the sidebar is only what needs acting on today, so it can reach zero.
- **The person page (was What we have):** each person has a page at `/people/<id>`, and the household's own papers have one under a house glyph. The sidebar lists the people, so Back works and the sidebar needs no switcher row. "Needs attention" comes first, as tickets, because that is the reason to open the page; the checklist and the PDF are buttons in the header. Then the papers by area. Notes on where the paper and the login are kept are edited only in the viewer: a note with two places to edit it ends up in two versions.
- **One shadow.** Dialogs and the Snooze menu used to carry a large soft drop shadow. They now use the one `--shadow`: a 1 px ring plus a soft drop in both modes (a deeper one in dark). A big blur reads as a floating card, which is the dashboard look I am avoiding, and the ring draws the same edge in both themes. Having one shadow also means I never choose between several. In dark mode a higher layer is a lighter surface, and the ring only marks its edge.
- **Round means a person, square means a status.** It is the rule from the Palette, applied to every mark: a face, a pin and a dot are circles, and a status chip is a rounded square.
- **The theme switch.** It is one button in the DOM, so a keyboard user meets it once, and it sits at the right end of the toolbar. It is 32 px on a desktop, the same as the other toolbar controls, and 44 px on a phone, because a phone tap target needs 44. Its name says what it will do ("Switch to dark mode"), not what the state is.
- **The mark and the wordmark.** The mark's door and fold are the one gradient in the app, because it is a logo and not a surface. The wordmark is the one serif. Both are in the brand line and nowhere else, so the identity does not spread into the screens.
- **States:** every control has all of them (default, hover, focus-visible, active, disabled, loading, error, empty), because a control that only has a hover state feels broken the first time it is used from the keyboard.

## Motion

- **What moves:** feedback, and a few plays that happen once. Hover and press take 160 ms (`--dur-micro`) and an unfold or tuck takes 240 ms (`--dur-short`), on one curve, `cubic-bezier(0.16, 1, 0.3, 1)`: it starts fast and settles slowly, so a control answers at once and then eases in, like something with weight. Only `transform` and `opacity` move, so nothing reflows the page. A test pins this for every stylesheet, and another pins each movement below to its duration and easing tokens.
- **The movements as built:**
  - **The dial** in the mark turns once when the app opens (1.6 s, `--dur-mark`). It says "the safe is opening" and then stays still.
  - **Areas unfold** under a person 240 ms each, 40 ms apart (`--stagger`), when I open the chevron.
  - **The sidebar's hover highlight** is one shape that glides to the row the pointer or the keyboard is on (160 ms). The current row is a raised chip that slides to the new row (240 ms, `--dur-short`, standard ease, transform and opacity only).
  - **A ticket leaving:** a swiped or actioned ticket is flung off to its side and tips (240 ms), leaves a dashed line with a DONE or SNOOZED stamp that lands from 1.5 times its size (240 ms) and an Undo, then the space closes with a fade (240 ms).
  - **The palette** grows out of the search box (280 ms, `--dur-palette`) and shrinks back into it (180 ms). Its backdrop fades in over 240 ms, and its rows fade in 24 ms apart once it has started to grow.
  - **The phone sheet** (the sidebar as a drawer from the left) slides in by `transform` over 240 ms, and its scrim fades in over the same time.
  - **The two morphs:** a paper on a Home card grows into the viewer's page, and a person's face in the sidebar grows into the face on their page. Each is 240 ms with the standard ease, and runs only on a plain click or Enter.
  - **The theme switch** turns the sun into a moon, and the new theme spreads from the button as a circle (480 ms, `--dur-spread`) where the browser supports View Transitions. It shows where the change came from, and the page never flashes through a half-light state. Without that support, the theme just changes.
  The chip and the morphs are described in "Glass and motion (December 2026)" below.
- **What doesn't:** no scroll reveals, no animation library and nothing that pulses. A pulsing dot fakes a "live" signal.
- **Waiting:** a full search takes a median of 3.24 s and 3.84 s at the 95th percentile (`evals/results/2026-11-28_search_test_93a99db.json`, the reading call is most of it). The quick results show at once, and one line of text says it is reading the question.
- **Reduced motion:** with it on, everything above is off and the end state shows at once (one rule in `base.css` turns every transition and animation off). The dial stays at rest, areas appear in place, a ticket's line and stamp are shown without the fling, the palette opens in place, the sheet appears without sliding, the theme switches without the circle, the chip jumps to the new row and the morphs are instant.

## Accessibility results

### Arca results (December 2026)

I measured the finished app on the synthetic household (the Rao family), in light and dark:

- **89 of 89 screens pass axe in each theme.**
- **45 phone-width screens with no sideways scroll**, including a household of six people on Home. With six people the faces drop under the date instead of overflowing.
- **A keyboard walk with a visible ring on every stop**, from the skip link through the sidebar, the toolbar and Home. The ring shows at once, with no fade.
- **The citation focus ring in dark mode moved from 1.76:1 to 6.74:1.** The focus ring in dark mode is a light mint, and the citation box is drawn on a page image that stays light, so the ring nearly vanished. The box now takes a fixed `--color-focus-on-page` (`#2B6553`) for its focus ring in both themes.
- The Arca colour pairs are in the Palette section above, and the glass pairs are in "Measured pairs" below.

### The M3 record: the blue palette

_The contrast table below measured the blue palette that Arca replaced. It stays as the record of the M3 audit._

Checked on the built app, on the synthetic vault, at 1440 px and 375 px, in light and dark, with the keyboard only; the same screens run through an automated accessibility checker in CI (pa11y), which has 0 errors on every screen, and a hand fix for what it cannot see. The pairs below were computed exactly from the OKLCH values after the audit at the end of M3, and the on-screen readings were within 0.06 of them.

**Contrast pairs.** WCAG 2.x ratios. Targets: 4.5:1 for text, 3:1 for borders, focus rings and non-text signals.

| Pair | Light | Dark |
|---|---|---|
| Text on background | 16.57 | 15.03 |
| Text on sidebar (navigation links) | 15.64 | 14.26 |
| Text on raised panel (panels, dialogs, buttons) | 17.06 | 13.20 |
| Muted text on background | 6.53 | 7.45 |
| Muted text on sidebar | 6.16 | 7.07 |
| Muted text on raised panel | 6.72 | 6.54 |
| Text on the primary button | 5.41 | 7.45 |
| Text on the primary button, hovered and pressed (approximate, the mix is in sRGB) | 6.25 and 7.06 | 8.15 and 8.77 |
| Text on a hovered or pressed secondary button | 15.14 and 13.94 | 11.31 and 10.09 |
| Primary (links) on background | 5.33 | 7.45 |
| Primary (links) on raised panel (the skip link) | 5.49 | 6.54 |
| Text on the selected sidebar row | 13.30 | 11.69 |
| Text on the hovered sidebar row | 13.90 | 12.36 |
| Text on a selected choice or size option | 14.43 | 10.72 |
| Text on the selected result row | 14.05 | 12.47 |
| Muted text on the selected result row | 5.53 | 6.18 |
| Text on a hovered result row | 14.72 | 13.19 |
| Muted text on a hovered result row | 5.80 | 6.54 |
| Focus ring on background | 4.14 | 8.01 |
| Focus ring on sidebar | 3.91 | 7.59 |
| Focus ring on raised panel (dialogs, inspector) | 4.26 | 7.03 |
| Focus ring on the grey canvas (viewer, Inbox page) | 3.52 | 8.48 |
| Control border on raised panel | 3.59 | 3.35 |
| Control border on background | 3.48 | 3.81 |
| Doubt text on its own background | 5.42 | 7.26 |
| Doubt text on background | 5.92 | 9.77 |
| Danger text on background | 5.76 | 7.30 |
| Danger on raised panel (the danger button) | 5.93 | 6.42 |
| Success text on background, from the hex values in MASTER.md (M4a). No longer used for On file (muted text is), kept for the Saved and success lines | 5.47 | 9.00 |
| Success on background | 5.46 | 8.98 |
| Success on raised panel (the filed notice icon, non-text) | 5.62 | 7.88 |
| Citation box on white paper | 5.56 | 5.56 |
| Citation box on paper at lightness 0.98 | 5.25 | 5.25 |
| Citation box on grey paper at lightness 0.93 | 4.53 | 4.53 |
| Dark-mode brand blue on white paper (why the citation colour is fixed) | not used | 2.48 |

Every text pair is 4.5:1 or better in both themes. The lowest required pair is the focus ring on the grey canvas at 3.52:1 in light mode, over the 3:1 bar. The dark-mode control border failed at first (2.95:1 on a raised panel), and I fixed it by raising its lightness from 0.52 to 0.55, keeping the hue. Two things are exempt or decorative and are not in the table: a disabled primary button (the disabled state is exempt from the text rule) and the hairline border between regions (1.33:1 in light mode), which only separates and carries no meaning.

**Keyboard and focus.**
- The search box has focus when the app loads. Tab then goes sidebar first, then the main area, and on the search screen the order inside it is the prompt, the answer's buttons, the citation box, then the skip link and the sidebar.
- On a route change, the page's heading takes focus with no outline, so a screen reader starts at the top of the new page.
- Every control shows a 2 px ring in the focus colour with a 2 px offset; the citation box in the viewer has a thicker one.
- Arrow keys move through the quick finder's rows, Enter opens the active row or runs the full search, and Command and Enter shows the file in its folder. On the answer, the cited line is a button, and Enter on it opens the viewer on that page with the line outlined and scrolled into view.
- Opening an area from the sidebar with Enter lists it with no model call, and changing a part of a list's sentence is a select that can be used from the keyboard.
- The phone menu opens with Enter (`aria-expanded` turns true), Escape closes it and puts focus back on the Menu button.
- The Inbox: key 1 and Enter answer a question with its first choice, focus then moves to the next question's heading, and the empty Inbox sentence takes focus. The password and secrets dialogs put focus in the labelled field, and after the dialog closes no password is left in a field, the address, local storage or session storage.
- The search box follows the ARIA combobox pattern (role, `aria-expanded`, `aria-autocomplete`, `aria-controls` and `aria-activedescendant`), so a screen reader announces the active row. The range review found it missing and the fix wave added it.

**Tap targets.** Buttons and sidebar links have a 44 px hit area (a `::before` area on the control). Text inputs and selects are 40 px high, because a native select cannot extend its hit area; 40 px is above WCAG's 24 px minimum for targets, and I accepted it. After the fix wave, the Inbox file button is 44 px on phones too.

**No sideways scroll** at 375 px on any screen, and the inspector sits below the page on a phone.

**Critique checklist** (the cookbook's section 12), on each screen, after the fixes from the audit at the end of M3. The audit found five failures; each is closed:

| # | Question | Result |
|---|---|---|
| 1, 2 | Job clear in 5 seconds, and exactly one focal point | Yes on every screen. At 375 px the Inbox put the image before its question; a CSS order change under 60rem puts the question first |
| 3 | Squint test | Yes. The Inbox's activity log adds noise, and its rows are quieter after the fix |
| 4 | Contrast in both themes | Yes, every pair in the table above |
| 5 | Focus visible on every control | Yes |
| 6 | All control states | Yes. Rows, selects and file inputs were missing hover, pressed and disabled states and now have them; a disabled button now gives its reason |
| 7, 8, 9 | Spacing, sizes and at most two font families, all from the tokens | Yes (Geist and Geist Mono) |
| 10 | Colour never the only signal | Yes. Doubt is an icon and words, status is an icon and words |
| 11 | Reduced motion, and content without JavaScript | Yes for motion. Without JavaScript the app shows a notice, which is right for a local app and is a recorded decision |
| 12 | Phone width, no sideways scroll | Yes |
| 13 | All content real | Yes (synthetic vault data) |
| 14 | Signs of a template look absent | Yes after the fix. List rows had fields joined by middle dots and the Inbox had three equal buttons on every row; rows now wrap their fields and the row actions are quiet until needed |
| 15 | Rationale written down | Yes, this file |

**Coming up (M4a).** The screen uses only colour pairs already in the table above: `--color-text` and `--color-text-muted` for dates, titles and people, `--color-danger` for "Expired on" and "Was due on", and `--color-primary` for the text links, each on `--color-bg`. axe (through pa11y) passes the full list, the empty list, the error, the reminder times dialog and the open Snooze menu at 1440 and 375 px in both themes. Keyboard: Tab reaches every row's title and actions in reading order, the arrow keys move between titles, Enter opens the document, D and S act on the row in focus, Escape closes the Snooze menu and puts focus back on Snooze, and Cmd+Z undoes the last line while it shows. Each of these is a test; the check by hand in the browser is still to do. The status words are an icon and words, so colour is never the only signal. The "Undo" link under a title is a caption-size line with a 44 px hit area drawn by a `::before`, so the reserved line stays compact and rows do not grow.

**M4a close: what the design audit changed, and why.** I audited Coming up, What we have, the viewer's notes and Remind me on list rows, and fixed what it found. Each change is a choice I can explain:

- **A label says what it names.** The checklist's running-out box had a hidden name that differed from the words beside it, so someone speaking to the Mac ("click Count a paper as running out") or hearing the label read aloud met a different name. The visible words now name it, and "(for everyone)" is part of them, because that box changes every person's page.
- **The setting for everyone comes after the checklist.** The dialog used to open with the focus on the window box. Now the checkboxes come first, so the focus lands on the part that belongs to this person.
- **Save stays in view.** Both settings dialogs are long. The action row is stuck to the bottom edge of the dialog, so the one button that makes the dialog worth opening is never two screens away. On a phone each reminder rule keeps its number, unit and Remove on one line.
- **The field you came to check is not hidden.** In the viewer the fields come before the notes, and the chosen field is scrolled into view inside the panel by the least movement (`block: nearest`). Notes are for later, so they sit below.
- **Remind me no longer squeezes the row.** A row with the Remind me column wraps the people, the key fields and the path, so nothing is cut off or sits under the column (the layout lint flagged text painted under it when the path clipped).
- **Two numbers, both said.** Coming up reads "6 in the next 60 days, 5 need you now". The second part is left out when it equals the first or is nothing. The sidebar keeps the count that needs you now. Each is a different question, so each is named.
- **The login note asks for no password.** One muted line under the field: "Say where it is kept, such as your password manager. Never type the password." The text lands in the database and in the PDF, so the box should not invite a secret.
- **A disabled control gives its reason.** The date box in Snooze says "Tomorrow to <date>" and, when a date is wrong, "Choose a date in that range." The last reminder of a rule says "Keep at least one" beside its disabled Remove.
- **Dates are a column, so the digits line up.** What we have uses tabular figures on its dates, numbers and status words, as Coming up and the lists already did.
- **No dashes for nothing.** An empty note is left out. A row with no notes gets one muted "No note yet", and a row with one note shows only that one.
- **Actions stay in their slots.** Done, Snooze and Add to calendar sit in three fixed columns, so a row with no calendar link leaves its slot empty and Done stays under Done.
- **A button that would only make a duplicate is not shown.** With the Google calendar connected every reminder is in it, so "Add to calendar" goes from every row and from the phone's sheet, and its column goes too. Otherwise a wide window kept 138 px of nothing beside Snooze. A row without a link next to a row with one still leaves the slot empty.
- **A past reminder says how long ago.** The date is already in its own column, so "Expired 9 days ago" tells something new where "Expired on 20 Nov 2026" said it twice. Reminders about things that fall due (premium, card payment, checkup) say "Due" or "Was due", not "Runs out". A reminder you added says "Added by you".
- **Renewed is muted.** A document a newer one has replaced shows a refresh icon and the word "Renewed" in muted text: it needs nothing from anyone, so it gets no colour.
- **Remove on your own reminder can be undone.** It is now a done mark on the same key, like Done, so Undo works even once its date has passed. Making it again from a list row is refused for a past date.
- **The arrows visit a document once.** A document listed under Needs attention and again in its area is one stop, not two.
- **Errors say what happened.** A page that could not load says "This could not be read." with a Try again ("nothing was changed" is true but is not the news, and a read changes nothing to begin with), and Change and Edit checklist stay where they were. A failed write keeps "Nothing was changed.", because there the news is that my action did not go through. "Show the PDF" moved up beside "Edit checklist", because the page's own job includes it.
- **Counts in link names.** "Coming up 5" is announced as "Coming up 5 due now", and "Inbox 3" as "Inbox 3 waiting". The visible words stay at the start of the name.
- **The count is fresh.** The sidebar count is read again when the tab comes back to the front and just after midnight, so a tab left open overnight does not show yesterday's number.
- **Empty Coming up gives a next step.** "Add your own from the Remind me link on a list."
- **Remind me names its first reminder** when the custom rule has lead times ("Reminder set for 20 Dec 2026 (first reminder 5 Dec 2026)"). With none, it says only the date: I do not invent a lead.

Left for M4b: a reminder is five stacked lines on a phone (P3), and the shortcuts are not shown on screen (P4). The field buttons in the photo viewer wrap a long value and grow; I judged that right, not a defect (P15).

## Glass and motion (December 2026)

### What changed

I gave the app depth and continuity without changing its layout, copy, routes or features. The forest green, the amber "needs your answer", the status colours and the four person colours are untouched. What moved:

- **Fonts:** Geist and Geist Mono, bundled (see Type).
- **Type:** bigger, tighter titles (see Type).
- **Neutrals:** a slightly greyer light page, and an obsidian dark (see Palette).
- **Glass:** exactly three frosted surfaces: the floating toolbar, Home's summary and Home's column heads. A taller photo band sits behind them. The toolbar stays 8 px (`--space-2`) from the top edge even when the page scrolls, and the column heads stick to its bottom (`--toolbar-bottom`).
- **Motion:** a raised chip that slides between sidebar rows, and two morphs.

### Why: three mechanisms

I recorded designs that I find premium and modern, and I looked for what they share. I said at the time that there is an underlying layer that shows the user the product is modern and exciting, and I wanted to name that layer. Across 40 examples the shared things were restraint with one accent (35 of them), contrast between serif and sans (26), texture behind a sharp foreground (24), frosted surfaces (19) and morphing motion (17). I turned that into three mechanisms:

1. **Depth behind sharp surfaces.** A photo with a soft grain behind a crisp, frosted surface gives the eye two layers to tell apart. The flat white-on-grey of the old Home had one. The band is taller now (`--band-height` 19rem, 304 px, was 168 px) and fades into the page at 70% (`--band-fade`). The grain is a small file, `public/grain.svg`.
2. **Type contrast with one accent.** Big, tight, semibold titles over small quiet text, and forest green as the only accent. The recording's serif and sans contrast became size and weight contrast inside one family, because I do not want a serif display headline in this app (see below).
3. **Nothing teleports.** When something changes place, the eye should be able to follow it. The chip slides to the new row. A paper on a Home card grows into the viewer's page, and a person's face in the sidebar grows into the face on their page.

### The three glass surfaces

Glass is a translucent fill with a hairline ring, blurred over what is behind it. Browsers without `backdrop-filter` get a solid `--color-raised`, so the surface is never see-through and unreadable.

| Token | Light | Dark | Where |
|---|---|---|---|
| `--glass` | white at 58% | `#121715` at 55% | the fill of all three |
| `--glass-line` | `#17201C` at 10% | white at 10% | the 1 px ring (the toolbar and the column heads add nothing else; the summary adds the one shared `--shadow`) |
| `--glass-field` | white at 50% | white at 4% | the search field inside the toolbar |
| `--blur-toolbar` | 18px | same | the floating toolbar |
| `--blur-summary` | 24px | same | Home's summary |
| `--blur-colh` | 16px | same | Home's column heads |

I limited glass to three on purpose. Frosting is cheap to add and it stops meaning anything when everything has it. These three are the ones that sit over something: the toolbar over the page, the summary over the photo, the column heads over the cards that scroll under them.

### Why B and not A

I had mocked up two directions. Both added the three mechanisms.

- **A, "Paper and ink":** Instrument Serif titles, warm paper and grain. I did not take it. It brings back a serif display headline, which I rejected on 2 December 2026, and cream, which has been on my Avoid list since 18 October 2026.
- **B, "Glass and hairline":** Geist, frosted surfaces, hairline rings and an obsidian dark. It brings depth, type contrast and continuity without reopening either rejection. Forest green stays the one accent, and the person colours, the layout and the structure stay.

Two other options lost quickly. Motion alone on today's look would have left the flat white-on-grey surfaces. A saffron accent is a trap: it collides with the amber of "needs your answer" and the ochre person colour, so a status could look like decoration. I chose B plus motion on 5 December 2026. One idea is parked as a stretch: the Home photo's light following the time of day.

### The glass contrast rule

Text on glass has to pass AA over the worst thing that can be behind it, not over the screens I happened to sample. The summary only ever sits over the photo, which I control. The toolbar and the sticky column heads are different: they float over content that Arca does not control, which is my household's own document scans and paper thumbnails. A scan can be a pure black page in light mode, or a pure white page in dark mode. If the muted text passes only over the photo, the first odd scan breaks it. So the rule is that the toolbar and the column heads must pass over a pure black scan in light and a pure white page in dark. Three tokens came out of it:

- **`--color-text-on-glass`:** `#3A4540` in light, and the muted text colour in dark. It is the muted text for things that sit on glass: the toolbar's icon buttons, the search field's text and its key hint, and the summary's small labels. The date over the photo uses it too in light, because the photo shows a different part at each phone width. It is darker than the ordinary muted colour in light, because the photo shows through the glass.
- **`--glass-dim`:** `brightness(1)` in light and `brightness(0.35)` in dark. It is part of the backdrop filter on the toolbar and the column heads only. In light it does nothing; in dark it darkens what shows through, so a white page behind the toolbar cannot wash the text out. The summary scrolls with the page and only sits over the photo, so it keeps the clear glass.
- **Dark `--date-on-band`:** now the full text colour, with dark `--band-filter` at `brightness(0.45) saturate(0.9)`, so the date over the photo passes. In light, `--date-on-band` is the muted text colour and `--band-filter` is `none`.

### The sidebar chip and the morphs

- **The chip.** The current row is a raised chip (`--color-raised` with `--shadow`). It slides to the new row in 240 ms with the standard ease. On first paint it is placed with no slide, it hides when no row is current (on search and the viewer), and it is placed again when the phone sheet opens. Under reduced motion it moves instantly.
- **Two morphs**, using same-document View Transitions, each 240 ms with the standard ease: a paper on a Home card into the viewer's page, and a person's face in the sidebar into the face on their page. They run only on a plain click or Enter, and focus ends on the new screen's heading, as before. They are instant under reduced motion and without View Transitions support. A morph whose target never appears gives up after 300 ms and leaves nothing behind, so a slow or failed read cannot leave the page stuck in a half state.

### Measured pairs

Every pair below is the worst pixel behind each text run, sampled from the rendered page. The Home table is at 1440 x 900, and the phone and tablet table below it is at the widths it names. The day name is large text and needs 3:1. Everything else needs 4.5:1, except the icon buttons, which are non-text and need 3:1.

Home over the photo and glass (0 failures in 68 samples):

| Theme | Day name | Date | Summary's small text | Column-head count | Toolbar text |
|---|---|---|---|---|---|
| Light | 16.39 | 9.81 | 5.62 | 6.87 | 9.37 |
| Dark | 5.64 | 5.64 | 7.93 | 9.63 | 6.76 |

The photo is cropped to fit the band, so each width shows a different part of it. Home at four narrower widths (0 failures in 172 samples: 38 at 375, 38 at 390, 42 at 430 and 54 at 768):

| Width | Light day name | Light date | Light summary | Dark day name | Dark date | Dark summary |
|---|---|---|---|---|---|---|
| 375 x 812 | 15.65 | 7.23 | 8.89 | 5.64 | 5.64 | 7.98 |
| 390 x 844 | 15.82 | 7.42 | 8.99 | 5.64 | 5.64 | 7.98 |
| 430 x 932 | 16.01 | 8.05 | 9.37 | 5.64 | 5.64 | 7.98 |
| 768 x 1024 | 15.84 | 8.06 | 6.39 | 5.64 | 5.64 | 7.92 |

The toolbar over the worst backdrop (0 failures in 14 samples):

| Theme | Title | Search text and key hint | Icon buttons (3:1) |
|---|---|---|---|
| Light, over black | 5.5 | 6.09 | 3.29 |
| Dark, over white | 10.08 | 4.74 | 5.29 |

I also sampled the toolbar across five screens at five scroll positions per theme (0 failures in 132) and the Home column heads at five scroll positions (0 failures in 122).

### Design audit of the refresh

- **Code scan:** pass, 0 blockers and 0 tells. It raised one note about glass surfaces: check contrast while content scrolls under them. The worst-backdrop table above is the answer to it.
- **Manual pass,** keyboard only, at 1440 and 375 px, in light and dark, with motion on and reduced: every focus stop shows a ring; Enter on a paper link opens the viewer with focus on its heading; the morph runs, and is instant under reduced motion; the search palette opens with Cmd K, closes with Escape and returns focus to the search box; the phone sheet places the chip on first open.
- **Slow network:** under Slow 3G the day name already renders in Geist at first paint, because that file is preloaded. Geist Mono is not preloaded, so it arrives late and the search hint stays in the system mono for that visit. With `font-display: optional`, a font that arrives late is never swapped in, so nothing jumps.
- **Empty data and an unreadable column:** Home reads correctly in both themes, with "Nothing is waiting for your answer." and "This could not be read." plus Try again.
- **Verdict:** pass.

## Critique checklist and design audit (the redesign, December 2026)

I ran the fifteen questions on Home, a person's page and an area page, at 1440 px and 375 px in both themes. The evidence comes from the accessibility run, a keyboard walk and the rendered audit on the final code. The numbers in it are on the demo household, the synthetic Rao family.

| # | Question | Answer | Evidence |
|---|---|---|---|
| 1 | Is the job of each screen clear in five seconds? | Yes | Home opens on how many things need me today and the board, a person's page on their name and what needs attention, and an area page on its name, the filters and the list |
| 2 | Is there exactly one focal point? | Yes | Home: the board. Person page: Needs attention. Area page: the list |
| 3 | Does it pass the squint test? | Yes | Squinting, Home reads as four columns told apart by their status chips. On the other two screens, the heading and the first row of papers stand out |
| 4 | Does every text and background pair meet contrast in light and dark? | Yes | 89 of 89 screens pass axe in each theme. The focused citation box in dark mode moved from 1.76:1 to 6.74:1 |
| 5 | Is focus visible on every control? | Yes | A keyboard walk from the skip link through the sidebar, the toolbar and Home found a ring on every stop. The ring shows at once, with no fade |
| 6 | Do all controls have their states? | Yes | Each has default, hover (only on devices that hover), focus, pressed, disabled (one look everywhere), busy (a button stays put and ignores a second press; a loading area says what it is loading) and error (it says what happened, with Try again on a read) |
| 7 | Are all spacings from the scale? | Yes | Every length is a token on the 4-point scale, apart from 1 px hairlines. The rendered lint scan passes |
| 8 | Are all font sizes from the type scale? | Yes | 12, 13, 14, 15, 17, 22 and 30 px, plus 34 px for page titles and 44 px for Home's day name; the body is 14 px on a desktop and 16 px on a phone |
| 9 | At most two font families? | No, three, on purpose | Geist does all the work. The system serif sets only the name "Arca", like lettering on a safe. Geist Mono sets only identifiers (policy and ID numbers), so 0 and O stay apart |
| 10 | Is colour never the only signal? | Yes | Every status has an icon and words, and every person colour sits beside a name. Round marks are people and square marks are statuses |
| 11 | Does it respect reduced motion and show content without JavaScript? | Reduced motion: yes. Without JavaScript: no, on purpose | Under reduced motion, nothing moves and the end state shows at once. Arca is a local app that runs its own script and has no public pages, so a no-script version would serve nobody; without JavaScript the page says "The vault needs JavaScript to run." |
| 12 | Does it work at 375 px with no sideways scroll? | Yes | The accessibility run measures 45 phone-width screens, including a household of six on Home |
| 13 | Is all content real? | Yes | Real screens on a synthetic household (the Rao family). No invented numbers |
| 14 | Are the signs of a template look absent, or justified? | Justified | See "Kept on purpose" below: one middle dot between two facts, white raised surfaces in light mode, and cards on the board |
| 15 | Is the rationale written down? | Yes | This file |

### Kept on purpose

- **One middle dot between two facts** ("Rao family · 11 papers", "Due in 3 days · 9 Dec 2026"). A line of facts joined by dots can read as template punctuation. One dot between two facts reads cleanly, it is in the design I approved, and I chose to keep it after the audit raised it.
- **White raised surfaces in light mode.** Panels and cards are white on a green-grey canvas. The canvas carries the tint, and the white is what makes a card read as paper.
- **Initials on a person's face.** In light mode they are white on the deep colour, at 4.80:1 or better; in dark mode they are near-black on the lite colour, at 6.13:1 or better. The person colours were chosen so that both pass.
- **Cards on Home and the person page.** A ticket is one thing to deal with, with its own buttons, so it gets a card. The papers on an area page are rows by default, with a grid view one click away.
- **The stamp's date at 12 px.** It is the smallest size in the scale, and a smaller one is too small to read comfortably.

### What the audit changed

- The type scale moved to the approved design: 14 px body on a desktop.
- The ticket buttons are 32 px tall on a desktop, the same as the toolbar (D-039).
- Copy fixes:
  - type names are lower case inside a sentence ("Check lease deed");
  - a failed read says "This could not be read." instead of "Nothing was changed.";
  - a duplicate paper is named by its title, not its path in Drive.
- On a phone, the controls on Home (the summary's keys, the face buttons, Undo and "Show everyone") grew to 44 px, and Home's header wraps for a large household.

### The audit's verdict

The code scan passes. The manual pass covered 375 and 1440 px, the keyboard only, reduced motion, a slow network, and empty and error data, in both themes. What it found is fixed (the list above) or kept on purpose (the list before it). The glass refresh had its own pass, under "Glass and motion" above.

### The serve warning (M4b)

One line at the top of the Mac's screens when Tailscale is no longer serving Arca, so the phones cannot reach it. It uses the answer status (amber ink on its soft fill, with the shield icon and words), because it asks the person to do something and nothing is broken on the Mac itself; red is kept for expired and destructive. It sits in the page's own width, takes the small text size, and shows the command to run in the mono face, since a command is read character by character. It is a status element (`output`), not an alert, and it carries a text label and an icon, so colour is not the only signal. It never shows on a phone, and `no-tailscale` shows nothing: a Mac that does not use phones has nothing to fix. The code scan passed (0 blockers; the only notes are the existing glass surfaces). Contrast pairs: amber ink `#7E4C00` on `#FCF1DC` in light and `#F2C778` on `#2E2412` in dark, both already measured under Measured pairs. pa11y scans the warning at 1440 and 375 px in both themes.

Manual pass: I looked at Home at 375 and 1440 px in the dark theme, and at Inbox at 375 px and Coming up at 1440 px in the light theme. The line sits above each screen's title with the token gap below it. At 375 px the command wraps before the address, and the address stays on one line. Measured contrast is 9.6:1 in the dark theme (242, 199, 120 on 46, 36, 18) and 6.42:1 in the light theme (126, 76, 0 on 252, 241, 220), both above 4.5:1. By keyboard, the warning has no focusable content, so the tab order is the same as without it. It has no motion, so reduced motion changes nothing. In the default scenario (serve is on) no warning shows. Verdict: pass.

### The Mac-away and update lines (M4b)

Two one-line notices at the top of a screen, in the page's own width and the small text size. The first says the phone cannot get an answer from the Mac, and why: the phone has no connection, the Mac is asleep or out of reach, or the Mac is on but Arca is not running. It uses the answer status (amber ink on its soft fill), the same as the serve warning, because it asks the person to wait or to start something and nothing on the phone is broken. It carries an icon, words and a Try again button, so colour is never the only signal. The second says "Update ready" with a Reload button, on the brand's soft fill, because it is good news and the person decides when to take it. Neither moves or animates, so reduced motion changes nothing. Both are status elements (`output`), not alerts.

Manual pass, with the built app and the fixture scenarios:
- **375 px, light:** the Mac-away, app-stopped and phone-offline lines show above the Home heading with Try again, and the update line shows with Reload. Under a coarse pointer both buttons are 44 px tall.
- **Keyboard:** Skip, Menu, Search, the theme button, then Try again (or Reload). The focus outline is 2 px solid.
- **Contrast, light:** the Mac-away text is 6.42:1 (126, 76, 0 on 252, 241, 220), the button text 23, 32, 28 on white, and the update line 13.35:1 (23, 32, 28 on 221, 233, 225).
- **Contrast, dark (375 px):** the Mac-away text is 9.60:1 (242, 199, 120 on 46, 36, 18), its button 14.32:1, and the update line 10.01:1 (228, 233, 229 on 31, 58, 48). Every pair is above 4.5:1.
- **1440 px, light:** one row across the main column (1144 by 56), the text on the left and the button on the right.
- **Motion:** none on either line.
- **theme-color metas:** light `#f2f4f1`, dark `#0b0e0d`, the page background in each theme.

What the pass found: on the Mac itself the line would have read "The Mac is asleep or out of reach" (or "This phone has no connection"). With the service worker keeping the page, a stopped app on the Mac still shows the page and a failed check, so the Mac would have told itself it was away. The fix is that the line never shows when the page's own address is a loopback name (`localhost`, `127.0.0.1`, `[::1]`). That is the page's version of the server's check for a request from the Mac, and it works when the API cannot answer, which is exactly when the app is stopped. The cost is that the Mac shows no line when its own app is stopped, and the page cannot work then anyway. The checks that scan this line load the fixture through `phone.localhost`, which is not one of those names but still reaches this machine, so they keep testing the phone's view.

Two things I noticed and left for the final review:
- The two `theme-color` metas follow the system theme only, so a theme picked inside the app leaves the status bar on the other colour.
- The line mounts with its text already in it, so a screen reader may not announce it (the serve warning has the same limit).

Verdict: pass.

### The phone shell (M4b)

The phone is for three things: look something up, add a paper, and see what is coming up. Before building it, I compared four directions for the bottom bar, the Add screen and the line that says the Mac cannot be reached. Each was drawn over today's Home:
- a quiet tab bar docked to the bottom edge;
- a floating dock with Add raised in the middle;
- a ledger strip with thin rules between the places, like Finder's columns;
- Add as a sheet that rises over the current screen.

I chose the docked tab bar, with two parts from the ledger strip: its compact page tray on the Add screen, and its slim line at the top when the Mac is away. The rules are in `design-system/household-docs-vault/pages/phone.md`.

**Why the docked bar:**
- Both phones use this layout for their own apps, so nobody has to learn it.
- It marks the current place with a soft brand box and a heavier word, so colour is not the only signal.
- It is solid, not glass. It sits over moving content all the time, and a solid surface keeps its words at full contrast without the glass contrast rule.
- Add is one place among five, not a raised button. Adding a paper is one of three equal uses, and a raised middle button is the look of a template app.

**Why the ledger's tray on Add:** the page count and Send sit beside the thumbnails in one row. The list of recent papers then starts higher, so a paper can be seen going from Sending to Filed without scrolling.

**Why the line at the top:** it is the first thing read when the app opens, it says which link is down, and it never covers the bar or the page.

**Papers waiting on the phone** show as a small count on Add, not as an amber row above the bar. In Arca amber means "needs your answer", and a waiting paper needs nothing: it goes by itself when the Mac is back. The full sentence is in the top line.

**The words:** I shortened the Mac-away line's last sentence to "Filed papers are still in Drive.", because at phone width the line ran to five lines. The other sentences, the held-paper count and the Add states are fixed in `pages/phone.md`.

**Rejected:**
- **The floating dock:** with the Mac away it stacks a tall cluster at the bottom, and the raised Add reads as a template.
- **The ledger strip's bar:** the column rules read as a table, and its words felt cramped at 360 px.
- **Sheet first:** Add sits in a box that always looks selected, so it reads as a second current place. Its rows carry arrows that promise a new screen, when they really open the camera or a picker. It also blurs whether Add is a place or an overlay.
- **An amber "papers waiting" row** (in three of the four): the wrong meaning, as above.

**Checked by hand** on the built app, at 360 and 393 px, at 1440 px, with the keyboard alone and with reduced motion:
- At 360 px in dark mode each place is 64 by 51 px and no word wraps. The current place's word is 6.04:1 on its box and the others are 7.51:1 on the bar. At 393 px in light mode they are 7.98:1 and 6.38:1.
- The Menu sheet closes with Escape, with Close or with a tap outside it, and focus goes back to Menu. It holds only what the bar does not: Inbox, Pinned, People, Areas and signed-in devices.
- Search opens with its field focused at 16 px, so the iPhone does not zoom in, and a phone shows one search field there, not two. A document opened from the results shows Back, which returns to the same results.
- The keyboard goes Skip, the toolbar, the page, then the bar, and a 2 px outline marks focus. With reduced motion the sheet appears without sliding.
- At 1440 px there is no bar and no Back. With the Mac away, the top line reads in full and the bar stays below the page.
- The code scan found no blockers.
- Left for later: between 760 and 1024 px wide, a phone on its side, the Home band runs 8 px past the window. It was like that before the bar.

### The Activity timeline (M4b)

Activity used to be one row per event, newest first. With 56 papers over three days that was 224 rows, and the question it has to answer ("what happened, and does anything need me?") was lost in the scroll. It is now a vertical line of days, newest first. Each day says how many papers it touched; today is open, and any other day opens with a click.

**One row per paper, not per event.** A paper's story is Found, Read, Checked, then Filed or a question. Showing each step as its own row is what made the list four times longer than the number of papers. An open day lists each paper once, with its last step: the status icon, the sentence, where the file went, and its actions in one aligned column. The earlier steps fold under a quiet "3 earlier steps" for when I want to see how a paper got there.

**The day's counts.** The papers count is always there. "Need you" and "failed" show only when they are not zero, and they count each paper's state now, not when it happened. So a day's mark clears once I answer its question, and an old day does not stay amber forever.

**Colour on the line.** A plain day is a small muted point. A day with a question has a hollow amber point; a day with a failure has a hollow red one. Colour shows only where it means something, so scanning the line shows which dates need a look without opening them. Hollow keeps the point quiet next to the filled status icons in the rows.

**Why not other groupings:** grouping a day by outcome (Filed, Needs you) splits one paper's story across headings; grouping by person counts a shared paper twice; one lane per paper, like a git graph, is busy for a screen that should be calm.

**Phone:** the same line, narrower. Each paper stacks into one column (time and step, then the sentence, then the actions), the layout also applies to a phone on its side, and on a touch screen the day buttons, the earlier-steps toggle and the actions are at least the touch-target height.

**Open for the design pass:** the rule says round marks mean a person and square marks a status, but a 10 px mark with a 6 px corner draws as a circle, so the summary key on Home and these day points are round in practice. Either a small-corner token for status squares or a note in the rule settles it.

### Touch targets for cited lines (phone bug fixes)

A cited line on a page image can be 4 px tall, so on a touch screen its button grows to 44 px around the line's centre, and the exact box is drawn by a separate mark. Where two cited lines sit close together in the same column, 44 px each would overlap and a later button would cover an earlier one. Each target therefore grows only as far as the midpoint between its centre and the centre of the nearest cited line above or below it that it overlaps sideways, so a tap goes to the line whose centre is nearest. It is worked out once per page from the boxes, not on the tap. A target squeezed under 44 px by a close neighbour is the WCAG 2.5.8 spacing case: the neighbours' targets are what keep it from being mis-tapped, and there is no way to give two lines 11 px apart 44 px each.

### One design language: sheets (M4b)

After using the redesigned screens side by side, four things stood out as unfinished:
- **Text thrown on the screen with no clear edge:** the person page had no dividers between Needs attention, Insurance and Identity, and Signed-in devices was plain text with underlined Rename and Sign out links.
- **Boxes inside boxes:** Home put raised ticket cards inside bordered columns, with frosted column heads inset inside those columns.
- **Too many filled buttons:** several screens let secondary or row actions look as heavy as the main action, or left actions as underlined text links that looked like navigation.
- **Repeated status words and round status marks:** rows repeated the same status text on every item, while 10 px status keys with a 6 px radius drew as circles instead of squares (contradicting the rule that round means a person only).

**What each rule fixes and why:**
- **Sheets:** every group is one `--color-raised` panel with a 1 px `--color-border`, `--radius-panel` and the shared `--shadow`. Its heading row spans edge to edge (icon tile, title, count at the inline end) above a 1 px hairline, and rows sit inside divided by 1 px hairlines with no box of their own. That replaces cards inside cards and unboxed lists with one container pattern across Home, Person, Area, Inbox and Devices.
- **Icon tiles (28 px, `--radius-control`):** filled with `--color-<status>-soft` and `--color-<status>-ink`, sitting only in a sheet's heading row. Soft tiles anchor each group without shouting across the page.
- **Squared status tags (`--radius-mark` 2 px) and status marks (10 px in `--radius-mark`):** a 2 px corner keeps status marks and tags visibly square so they never look like people (who stay round) or interactive controls (`--radius-control` 6 px). Tags use `--color-<status>-soft`, `--color-<status>-ink`, `--text-sm` and an icon before the words.
- **Buttons, not links, for actions:** at most one filled primary button per screen (and on Home only inside an open ticket), secondary buttons for ordinary actions, and a quiet danger style (`--color-expired-soft` fill, `--color-expired-ink` text, normal control border) for Sign out and Discard. Underlined links stay links only when they go to a place (a paper, a person, an area).
- **Tickets and layout:** Home uses native `<details>`/`<summary>` rows so each ticket starts as one scannable line and opens to show a small paper picture, the full sentence and its actions without repeating the summary, animating through `details::details-content` with `interpolate-size: allow-keywords` only when motion is allowed. Above `64rem`, Home places Needs your answer at about three fifths on the left and Due soon, Expired and Missing stacked on the right; Devices keeps a readable `40rem` measure on the Mac.

**The two directions not taken:**
- **Ledger and Line:** flat sections separated by thin horizontal lines without panels. It was calm, but too close to the ungrouped "no design language" look on the person page and Devices.
- **Paper and Stub:** Coming up's ticket stub carried across the whole app. It had the most character, but thirteen amber stubs together read heavy and felt tight on a phone.
- **Why Finder Sheet:** it gives every group a clear edge, carries across all screens without introducing per-screen inventions, and carries the lowest implementation risk.

**Contrast check (light and dark tokens):**

Computed from the token definitions in `web/src/styles/tokens.css` (alpha-compositing dark hairlines over `--color-raised` `#151A18`; target is 4.5:1 for text and 3:1 for standalone non-text boundaries):

| Pair | Light ratio | Dark ratio | Pass or fail |
|---|---|---|---|
| `--color-answer-ink` on `--color-answer-soft` | 6.42:1 | 9.60:1 | Pass (4.5:1) |
| `--color-due-ink` on `--color-due-soft` | 7.81:1 | 9.79:1 | Pass (4.5:1) |
| `--color-expired-ink` on `--color-expired-soft` | 7.06:1 | 8.25:1 | Pass (4.5:1) |
| `--color-missing-ink` on `--color-missing-soft` | 7.26:1 | 9.09:1 | Pass (4.5:1) |
| `--color-done-ink` on `--color-done-soft` | 6.51:1 | 9.52:1 | Pass (4.5:1) |
| `--color-answer-ink` on `--color-raised` | 7.19:1 | 11.08:1 | Pass (4.5:1) |
| `--color-due-ink` on `--color-raised` | 9.29:1 | 11.13:1 | Pass (4.5:1) |
| `--color-expired-ink` on `--color-raised` | 8.34:1 | 8.92:1 | Pass (4.5:1) |
| `--color-missing-ink` on `--color-raised` | 8.32:1 | 10.51:1 | Pass (4.5:1) |
| `--color-done-ink` on `--color-raised` | 7.55:1 | 11.03:1 | Pass (4.5:1) |
| `--color-border` on `--color-raised` | 1.37:1 | 1.21:1 | Fail at 3:1 (rows also divided by spacing) |
| `--color-line-strong` on `--color-raised` | 1.59:1 | 1.42:1 | Fail at 3:1 (decorative hairline only) |

Every status text pair passes 4.5:1 in both themes (from 6.42:1 to 11.13:1). The hairlines (`--color-border` and `--color-line-strong`) are below 3:1 against `--color-raised`; so a hairline is never the only thing that tells two things apart: rows inside a group also have padding between them, and each group has its own heading row. I left the colours as they are; a stronger line would be a new colour, and that is a separate choice.

**Checks before it shipped (December 2026):**
- **Scan:** no blockers and no tells. The one note is the glass top bar, already explained above.
- **Rendered audit** at 375, 1280, 1440 and 1920 px on Home, Inbox, Coming up, Add, Devices, a person and an area. What I dismissed and why: "Unlock" is the literal action on a locked PDF, not a buzzword; the parts it called hidden at rest (the theme icon's rays, a ticket flung away, the toolbar title, the sidebar arrow) are states that show on a toggle, a swipe, a scroll, or hover and keyboard focus, not content waiting for a script; a recently filed card it flagged as overflowing measured clean when I checked it. What I kept on purpose: the light theme's raised panels are plain white, because the page behind them carries the tint and the paper look depends on white; the person filter on Home stays at 28 px on the Mac (44 px on a phone), because it is a row of faces, not a row of buttons; Add's three choices are 68 px tall because they are the screen's whole job; the Activity step toggles are text-sized on the Mac and 44 px on touch.
- **Keyboard on the Mac:** Enter on a ticket's line opens it and keeps focus on the line; Tab goes to its button and then to the next line; the focus ring shows in full at each stop.
- **Phone walk** on an Android preset (Chromium) and an iPhone preset (WebKit), light and dark, on the sample household: nothing scrolls sideways, nothing under 44 px, no page errors, and an open ticket shows one filled button. The walk found two slips in the one-line tickets and both are fixed: four guessed owners' names squeezed the title to a few letters on a phone (owners now show as their dots there, with the names kept for a screen reader), and a long title could cut the date beside it ("in 24 ..."), so a date no longer shrinks.
- **Left for the phone screens task:** Coming up still shows each reminder as its own card with a filled Done, so a month with three reminders has three filled buttons. That screen's phone layout is the next task, and it moves the row actions into a sheet.

### The card details sheet (M4b)

A payment card's front is filed like any other document, but its number and CVV stay inside `Secrets.kdbx`. I show them in their own sheet rather than in the page inspector, so that a person who switches apps, or someone looking over their shoulder, never finds them sitting in the document view.

- **Asks every time, with its own autofill name.** Every time someone opens "Show card details", I start on an empty password step. The right password opens `Secrets.kdbx` for one read and leaves the filing unlock alone. I count wrong master passwords per tailnet login, and on the Mac separately, across this sheet and the unlock dialog. The form carries a hidden username, "Arca secrets file", next to Sign in's "Arca household", so a password manager keeps the two passwords apart. Saving the master password stays the person's choice at the browser's prompt.
- **A centred panel on the Mac, a bottom sheet on a phone.** The sheet was built for phones, and Card details is the first one the Mac reaches. On a wide screen I draw it as a centred panel the width of the unlock dialog, with the same border, corners and shadow, because a full-width sheet on a 1440 px screen left the values pinned to the left with empty space beside them. A phone keeps the bottom sheet, in landscape too, and its rows run the full width so each Copy button lines up with Close.
- **Mono figures grouped in fours.** I set the card number, expiry and CVV in `--font-mono` with `tabular-nums`. A number in blocks of four is easy to read across into another app, and the number's Copy button copies it without spaces or dashes. "Show card details" stays a secondary button in the inspector; the sheet's "Show" is its one filled button.
- **A countdown with no motion.** One caption line counts down in whole seconds ("Hidden again in 30 seconds.") with no bar and no animation, and the digits keep their width so nothing moves. At zero I remove the values from the page rather than hiding them with CSS, put focus back in the password field, and announce "Card details hidden." through one status line that stays in the sheet the whole time. A Copy leaves focus on the button that was pressed.
- **Gone when the page is put away.** I also clear the values, and any typed password, when the page is hidden or put away, not only at 30 seconds. iOS pauses timers in the background and keeps a snapshot for the app switcher, so waiting for the timer is not enough. If the answer arrives while the page is already hidden, I do not show it; the person asks again when they come back.
- **Clearing the clipboard.** I do not read the clipboard before clearing it, because `readText` asks for permission on Chromium and shows a Paste button on Safari. Safari lets a page write to the clipboard only during a tap or key press, so when the timed clear is refused, Arca clears at the next tap or key press in Arca. The line after a copy says so: "Copied. Arca clears the clipboard after 30 seconds, or at your first tap in Arca after that." Closing the sheet or moving to another screen in Arca keeps the clear armed; a reload or a closed tab within those 30 seconds drops it, and that is a known limit. On my Galaxy S24 the Samsung keyboard still offered the number after the clear, from its own clipboard history. A page can neither clear that history nor mark a copy as sensitive. I kept Copy, because pasting a card number is far easier than typing 16 digits, and on Android the line now says what to do instead: "Copied. Your keyboard may keep this in its clipboard history. Delete it there after you paste it."

### Private calendar links on Signed-in devices (M4b)

A phone's calendar app fetches a private `.ics` address over Tailscale with no browser cookie. I put the secret token in the address and bind it to that device's Tailscale login.

- **Shown once, only on the phone that made it.** I hash the random token before saving it and return the full address only when the link is made. It opens in a focused group with a Copy button and a warning that anyone with both the address and that Tailscale login can read reminders. Showing it once stops another signed-in browser from reading the address later. Refusing link creation from the Mac avoids handing out a tailnet address that the Mac cannot use.
- **One-tap Cancel here, confirm for every other link.** Cancelling a link on the row marked This device takes one tap, because the person is holding that phone. Cancelling a link on another signed-in device or in the "Calendar links from earlier sign-ins" section asks first ("Cancel \<device\>'s calendar link?"). Stopping another phone's feed silently would leave its calendar stale with no warning.
- **Earlier sign-ins stay on the screen.** Sessions end at 30 days, while a calendar subscription should keep working after a phone signs in again. I keep those links live and list them in their own "Calendar links from earlier sign-ins" sheet below the device list, so every working link can still be found and cancelled.
- **A plain Cancel on each link.** Red stays for Sign out and for the confirm step. A phone with three links would otherwise show three red buttons in one row and read as a warning.
- **Its own calendar name and ring time for the alarm test.** I set `X-WR-CALNAME:Arca alarm test` on the test link while the real feed uses `Arca`, so the test calendar is not mistaken for the reminders calendar on a phone. Its single event sits 30 minutes after creation with a 15-minute `VALARM`. I show the exact ring time in the once-only box and on each alarm row, with the subscribe window in minutes.

### No top bar on a phone, and Add as a list (2026-12-16)

After using Arca on my phone, two things stood out: the docked top bar was taking up room for almost nothing, and the Add screen felt crammed.

- **Why the top bar went:** on Home, the bar spent an entire band across the top of the screen just to hold the theme button. On Search, Add and Coming up, it held a Back button that a tab in the bottom bar does not need. I removed the bar from the four tab screens, kept one plain in-flow row (Back on the left, theme switch on the right, scrolling away with the page) on deeper screens (`person`, `area`, `doc`, `inbox`, `devices`, `notfound`), and set the phone's top padding to `max(env(safe-area-inset-top), var(--space-4))` so an installed app never puts a heading under the status bar.
- **Why the theme switch sits on the heading row:** a floating button pinned to the top-right corner would sit over the Mac-away or Update-ready line when one appears at the top of `<main>`. Putting the switch at the right end of each tab screen's heading row keeps those notices first and lines the button up with the screen title. On Home it sits over the photo band and keeps `--color-raised` with a 1 px `--color-border`, so it stays readable in both themes. Because the switch takes the right end of the first row, Home's faces on a phone always drop to the row under the date, even with two people. I kept that: one rule for every household is calmer than faces that jump rows as people are added.
- **Why Add became "Ways as a list":** the old screen packed two separate choice boxes, three side-by-side tiles, a separate card note and Recent tight together. Rebuilding Add as one segmented control ("What to add") over one `--color-raised` Finder Sheet panel of row buttons gives each way room for an icon well, a clear title and a one-line explanation ("Take a photo" / "Photograph each page", "Choose from Photos" / "Pictures you already took", "Choose a file" / "PDFs and scans from Files or Drive"). "A card" uses the exact same panel row when the Mac is reachable, so a card looks like a paper, and `--space-6` between groups with `--space-7` above "Recent" lets the screen breathe.
- **How I checked it:** the vibe-check scan passed (only the glass notes from the earlier refresh). I walked every screen on a Galaxy S24 and an iPhone 15 size, light and dark, with reduced motion, in landscape and at 150% text: no sideways scroll, the switch 16 px from the right edge on every tab screen, Back on every deeper screen, and the Mac-away and Update-ready lines still first. The kind choice is a native radio group, so arrow keys move between A paper and A card, and on the Mac Tab goes from it to Take a photo with a visible ring. In dark mode the group outline is faint, but the chosen option carries the green border and a check, so its state never rests on the outline.
- **The other two directions:**
  - **Camera first:** a full-width tall tile for "Take a photo" above two side-by-side tiles for Photos and Files. It favoured the camera, but kept the cramped split-tile rhythm under it.
  - **Thumb zone:** the segmented control and three picker tiles docked just above the bottom bar, with Recent scrolling above. It kept controls near the thumb, at the cost of splitting the screen between top and bottom and crowding the tray above the bar.

### The reminders switch on Coming up (M4b)

- **What it is:** one quiet line on Coming up that turns the daily reminder note on or off for this phone. It shows only in the installed app on a phone. The Mac never shows it, because the Mac is where the notes come from, not where they arrive.
- **Why it sits under the summary, not under the title:** my first placement put it straight under "Coming up". It pushed the page's own summary ("6 in the next 60 days, 5 need you now") down and read as the page's main point. The summary belongs right under the title, and the switch is a setting about being told, so it follows the summary and Change and stays above the list.
- **Why these words:** the hint "One note a day when something is due soon. It never says what." answers the two questions a person has before allowing notifications: how often, and whether a lock screen will show their papers. It never will; the note carries only a count.
- **Why a secondary button, then a plain link:** turning reminders on is optional, so it uses the existing secondary button, not the primary one. Once on, the state is a sentence with a plain "Turn off" link, so a switch that is on does not compete with the list below it. A failed turn-off keeps the "on" sentence and says what failed, because the phone may still get the note.
- **How I checked it:** the vibe-check scan passed. I walked every state (off, on, blocked in settings, a failed turn-on, a failed turn-off, not installed) at a Galaxy S24 and an iPhone 15 size and on the Mac at 1440 px, light and dark, with reduced motion. The buttons are 44 px tall on phones and show the 2 px focus ring. After Turn on or Turn off, focus moves to the button that replaced the one tapped, so a keyboard or screen reader user keeps their place. Nothing is wider than the screen.
- **Contrast** (measured from the tokens, since the automated accessibility run does not open the installed app, so it never sees the switch): the hint 5.76:1 in light and 8.27:1 in dark; the error line 7.54:1 and 9.83:1; Turn off 6.15:1 and 10.94:1.

### Fixes from the iPhone walk (M4b)

I walked the app on an iPhone simulator against the sample vault and changed what a person on that phone would trip over.

- **Add to Calendar beside Copy.** Copying a long address and pasting it into a settings screen is the hardest step in the whole setup, so the box now has a button that opens the phone's own calendar app with the address filled in: Calendar on an iPhone. It sits before Copy because it is the step most people want, but it uses the same secondary button as Copy: neither is the screen's main action. A browser with no calendar app that opens such links (a laptop) gets only Copy, because a button that does nothing is worse than no button.
- **One line about Remove Alerts on an iPhone.** iOS subscribes with Remove Alerts on, hidden under Subscription Details, and then the reminders never ring. I put the fix in the box, in the muted note style, since without it the iPhone half of the feature fails silently. Android does not see the line.
- **A quiet note instead of a red error when the Mac is away.** With papers waiting on the phone, a red "This could not be read." under them read as if those papers had failed. The page's banner already says the Mac is away, so the Recent list keeps its rows under one muted caption, and an empty list says when papers will show. Red stays for failures the person can act on.
- **The viewer opens at the top of the paper, and the Search key drops the keyboard.** Both are about the first second on a small screen: the title and the theme button stay in view, and the answer is not hidden under the keyboard.
- **How I checked it:** vibe-check scan PASS (the six glass lines are the ones justified above). A walk on Galaxy S24 (Chromium) and iPhone 15 (WebKit), light and dark, reduced motion: no sideways scroll, the new buttons 44 px tall, focus on the paper's title after opening it, the highlight in the Menu sheet unmoved by a touch and moved by a mouse. The new text uses the muted text token: 5.76:1 (light) and 8.27:1 (dark) on the page for the Recent note, 5.34:1 and 7.92:1 on the well behind the calendar address for the Remove Alerts line.

### The Home Screen icon is the mark (M4b)

The installed app's icons were early placeholders: a green square with a cream disc. On the phone's Home Screen that read as a generic blob, while the sign-in screen showed the real mark. The icon is the first thing a person taps every day, so it now is the mark.

- **The "any" icons (192 and 512) are the mark exactly:** the door gradient, the paper dial with its hub and red pointer, one pip per household colour and the folded corner, on transparent corners. Browsers and Android launchers that place an icon as it is show the same shape as the sign-in screen.
- **The iPhone and maskable icons fill the square with the door and leave out the fold.** iOS rounds the corners itself and fills transparency with black, and Android cuts its own shape from a maskable icon, so both have to be full-bleed. A fold drawn in a corner the phone then cuts away would be clipped to a sliver, so those two keep the dial, pointer and pips, scaled from the mark's 112-unit door to the full square. The pips reach 35.75 of 50 from the centre, inside the maskable safe zone of 40.
- **Light values only.** The app ships one set of icons whatever the phone's theme, and the mark's own square is dark in both themes, so the light token values are the right ones on any Home Screen. A test reads `tokens.css` and fails if an icon source's colours drift from the tokens.
- **The favicon stays simple.** At 16 px the pips and fold turn into noise, so the browser tab keeps the door and dial only.
- **How I checked it:** vibe-check scan PASS (no blockers, no tells; the glass lines are the ones justified above). No screen changed, so the look step was the icons themselves: all four on a light and a dark background next to the sign-in mark, and the iPhone icon under an iOS-like rounded square and the maskable icon under a circle, a rounded square and a teardrop. No pip or pointer is clipped under any of them.

### What the testers changed (M4b)

Two testers used the app on both phones, one of them told only why it exists, and two more judged the recordings. All 68 points and what I did with each are in `docs/testing/m4b-findings.md`. The design choices behind the fixes:

- **The answer and its paper stay together.** Four menus used to sit between "8 Sep 2035" and the page that proves it. The line under an answer now names the field, the paper and the person, then comes the page, and the sentence that adjusts the search goes last. The proof is worth more than the controls.
- **The app says whose fault a silence is.** On a phone every failed read blamed the vault. Now one line at the top says the Mac is asleep, and what failed is read again when it is back.
- **A row says what it asks.** At 360 px a ticket's question was cut before its title was. Both may now take a second line, because a cut question is a question nobody can answer.
- **Who wraps, When and Sort scroll.** A date range cut at the edge invites a swipe. A person off the edge looks like a person who is not there.
- **Two letters when two people share one.** Kavita and Kiran were both K, told apart by colour alone. They are now Ka and Ki, and everyone else keeps one letter. The circles on Home no longer overlap on the Mac, because the overlap covered the second letter.
- **Actions look like buttons.** Undo, Remove and Add a reminder were underlined words. An underline now means a place to go.
- **The tray shows every page.** Thumbnails wrap, each with its remove button, and the tray moves up so Send stays above the bottom bar.
- **How I checked it:** vibe-check scan PASS, with no blockers and no tells (the glass lines are the ones justified above). I walked the changed screens on a Galaxy S24 and an iPhone 15 size, light and dark, and on the Mac at 1440 px with reduced motion: no sideways scroll anywhere. On the Mac, keyboard only, all 52 stops I tabbed through on the Inbox and in Reminder times show a focus ring, and Escape closes the dialog and returns to Change. Slow, empty and failed states are covered by the tests named in the findings list.

### What the code review changed on screen (M4b)

- **The discard question tells the truth about a phone's paper.** It said Drive keeps the file for 30 days, but a paper sent from a phone waits on the Mac and is not in Drive until it is filed. It now says "it cannot be brought back". A warning that promises a way back is worse than none.
- **A reminder opens Coming up without a reload.** Pages picked on Add are still there afterwards.
- **One message when the Mac is away.** Signed-in devices showed two error boxes for one cause. It shows one, and reads again by itself when the Mac is back.
- **How I checked it:** vibe-check scan PASS. I walked the changed flows on a Galaxy S24 size in light and an iPhone 15 size in dark: no sideways scroll, two fast taps on Sign out send one request, and a press that starts in the Menu sheet and ends outside no longer closes it.

### After my own phone run (M4b)

- **The number on a birth or marriage certificate is hidden until tapped.** These papers were shown in full while the five ID papers were not. A person looking over my shoulder does not care which kind of paper a number came from, so all seven follow one rule: dots, the last four characters, and Show.
- **An Android phone is not offered a calendar link.** It used to be, with a line about the extra app it needs. I made a link, waited for the alarm, and nothing rang, because I never installed that app and did not want to. Its reminders come through the Google calendar, so two buttons and two paragraphs about something I had turned down were only in the way.
- **A paper with several pages says where I am in it.** The pages are one long scroll. On a phone the panel is below the last page, so its "Page 1 of 3" was never on the screen at the right moment and never changed. Now each page has its number under it, close to its own page and away from the next one, and the panel gives only the total. On a wide window the panel stays beside the pages, so its number follows the scroll. The zoom buttons act on the page in the middle of the screen, not always on the first.
- **How I checked it:** vibe-check scan PASS. I walked both certificates, a search for the number and Signed-in devices on a Galaxy S24 size in light and an iPhone 15 size in dark: the full number is not in the page before the tap, Hide puts the dots back, search never shows it, and nothing scrolls sideways.

### The Google Calendar line on Signed-in devices

When the Mac keeps a Google calendar, one line above the devices says so.

- **Quiet when it works.** "Google Calendar: up to date, 9:12 am" is muted text with no colour or icon, because there is nothing to do.
- **A band only when it does not.** A failure uses the amber band the app already has for "the phones cannot reach the Mac". It says since when, whether the reminders already sent still ring, and what happens next: either the app tries again by itself, or there is one command to run on the Mac.
- **It never promises what is not true.** If the Arca calendar was deleted, the line says its reminders no longer ring.
- **Nothing when it is not connected.** Someone who does not use it never learns of a feature they have to dismiss.
- **How I checked it:** Galaxy S24 (Chromium) and iPhone 15 (WebKit) sizes, light and dark, and 1440 px: no sideways scroll and nothing cut off. The accessibility run covers both states at both widths.

### Turning on reminders, after my own phone run (M4b)

- **The reminders line is never silently missing on a phone.** I looked for the Turn on button in a browser tab and it was not there, with no reason given. The line now says how to install the app on Android and on an iPhone.
- **Working, blocked and on are three different sentences.** My phone put its Allow in the notification panel, so I saw a button that did nothing. The waiting line now says where Allow may be, and the blocked line says which settings to open.
- **Brave gets its own sentence.** I had installed Arca from Brave without noticing, and Chrome's settings do nothing for that copy. Arca now names Brave and says to install it from Chrome.
- **A tapped note goes to the app, never to a tab.** I had left Arca open in a Chrome tab after installing, and the note took me there, address bar and all. The installed app now tells the service worker which window is its own, and only that one is brought back.
- **Arca waits a minute for the first registration, not 10 seconds.** On a fresh Chrome the phone's push service took between 6 and 31 seconds to answer.

### Two things I could not find on my phone (M4b)

- **The Menu now shows that it goes on.** On my Galaxy S24 the sheet ended exactly on a whole row, so it looked finished, and I reported that Cards was missing. While more rows follow, the last 64 px now fade out. I chose a fade over a shadow because nothing sits below the sheet for a shadow to belong to, and a row dissolving says "more of the same". Only the Menu has it: in a form the same fade would make a button look switched off.
- **It is not an animation.** A scroll-driven animation needs no script, but the app turns every animation off for people who ask for less motion, and they need the hint too. A small observer watches a marker at the end of the list instead, which works the same on both phones.
- **"Show card details" sits above the picture on a narrow window.** A card is mostly opened for its number, and the button was 930 px down a 780 px screen. Beside the pages on the Mac it is already in view, so there it stays in the panel. It is still a secondary button: the sheet's "Show" is the one filled one.
- **How I checked it:** Galaxy S24 (Chromium) and iPhone 15 (WebKit) sizes, light and dark: the button's top edge is at 124 px on both, no sideways scroll, and the fade is gone once the last row shows, also under reduced motion and with the phone on its side. A row reached by the keyboard stops above the fade. The accessibility run passes on 138 of 138 pages, and the vibe-check scan passes.

### Putting a mistake right (M4c)

- **Discard is on every question, and it asks once more.** The second question says whether this is the only copy and whether it can come back. The focus lands on those words and not on a button, so they are read before anything can be pressed.
- **Change is one sheet, not steps.** The kind and the person both stay in view while the Mac reads. The cost is a longer sheet.
- **Nothing moves while the Mac reads.** The sheet says "Reading it again", what is ahead of it, and then shows the new details with one filled button, Move it. Leaving the sheet keeps the reading, so a slow model never holds the screen.
- **"Whose phone is this?" is a list of faces and names, and one tap answers it.** The colours are the ones each person has everywhere else, so people look for theirs before they read. "Not now" is there because looking needs no answer, and it is not asked again until the next sign-in.
- **What a phone may not change is not offered.** A greyed button makes a person tap it to find out why. The sentence that says whose paper it is stands where the buttons would be, and it is the same sentence the Mac answers with. Notes are shown as text and not as locked boxes.
- **Remove is a plain button, and the red one is in the question.** On the page it sits last, after the things people do more often. The question says what happens to the file and for how long it can come back, and it opens with the focus on Keep it.
- **A removed paper leaves a page and not an error.** The address is still the paper's, so the page says it is gone and where to go next.
- **Activity puts the name under the sentence.** What happened is read first, and who did it is there for the person who looks for it. Steps that Arca takes by itself have no name, so a name always means a person.
- **The Household page counts papers "in their folder".** The menu counts every paper that names a person, so the two numbers can differ, and the words say why.
- **A rename says what it will do before it is saved:** "12 papers will move to a folder with the new name". While they move, the same line counts down. There is no progress bar, because the number is the progress.
- **The old name can be kept with one tap.** After a marriage, old papers still print the old name. The sheet offers "Add Kavita Rao to the other names" as soon as the name changes. As a full-width outlined button it looked like another text box, so it is only as wide as its words.
- **Removing someone who has papers is not a dead end.** The sheet first asks who gets the papers, shows them going, and only then offers Remove in the danger colour.
- **Buttons say what is happening.** Save becomes Saving, Remove becomes Removing. A greyed button alone looked broken on a slow connection.
- **The kind filter appears only when an area has two or more kinds.** A menu with one choice is noise. On a phone it scrolls inside one row, like When: wrapped, five kinds took five rows and pushed the first paper off the screen. A chosen kind is always scrolled into view, so a filter that is on is never hidden.
- **"Not sure which is the newest" instead of "No direct answer".** When a bill is there and only its date could not be read, the person still wants that bill. The heading says what is unsure, and the bill stands first below.
- **Close never leaves the screen.** A long name in a title used to push it off a 360 px phone. When the title does not fit beside it, Close keeps the top row and the title goes under it in whole words.
- **The bottom bar grows with the text only as far as it fits.** At twice the text size its five words ran into each other and Menu was off the screen. Each place now keeps a fifth of the width, and the word stops growing where "Coming up" still fits, as the tab bars of both phones do.
- **A slow filter says so.** The chosen kind lit up at once while the old rows and their count stayed, so for three seconds the screen was wrong. After 300 ms the count now says "Updating the list" and the old rows fade. A quick answer shows neither, so the page does not blink.
- **A screen that could not be read comes back by itself.** The Inbox kept "The Mac did not answer" after the Mac was back, with nothing to tap. Lists, the Inbox, Activity and a paper's page now read again on their own, as Home and Search already did.
- **An answer comes where the tap was.** Undo used to answer at the top of Activity, off the screen, so it looked as if nothing had happened. The row itself now says what came of it, and a paper that was undone has "File it again" in place of "Retry".
- **"Move it" stays in view while the details are read.** On a phone the list of details is longer than the sheet, and the sentence "then move it" pointed at a button nobody could see. The buttons, and the reason when they cannot be pressed, stay at the end of the sheet, as they do in the app's other long forms. On a phone held sideways they scroll with the rest, because there they would cover half of it.
- **A row says what became of the paper.** Activity is a log, so the row of the day a paper was filed stays. Its green "Filed" was read as where the paper is now, so once it has been taken back the row says "Filed, then undone", in grey.
- **Two people never share a circle's letters if their names allow it.** One letter is enough until two people share it, then two: Kavita and Kiran are Ka and Ki, and Ramesh and Rakesh, who also share a surname, are Rm and Rk. Colour alone would leave out anyone who cannot tell the two colours apart.
- **A crowded row counts people.** With nine people, nine dots left no room for the title of a paper. A row shows three and "+6", and a screen reader hears every name.
- **How I checked it:** Galaxy S24 (Chromium) and iPhone 15 (WebKit) sizes in light and dark, on their side, with reduced motion, with text at twice the size, on a connection where every answer takes three seconds, and with the Mac going away in the middle of each change. On the Mac at 1440 px I used only the keyboard: every control is reached, the focus is always visible, and Escape gives it back to the button that opened the sheet. I also took everyone out of a sample household: their 45 papers went to Home and every screen still made sense. The vibe-check scan passes with no blockers and no tells.

### Recordings of a visit (M5)

- **A recording is a row in the tray, not a thumbnail.** It has nothing to show a picture of, and the one thing to decide about it, whose visit it was, belongs on the same row as its name. The row has the name, Remove, and "Whose visit?".
- **The phone's own person is already chosen.** Most recordings are of the person holding the phone, so sending stays one tap. A phone that has not said whose it is has nothing chosen, and Send says beside it what is missing. A guess here would put one person's visit in another's history. The choice stays on a shared recording when a second share replaces the page.
- **With no list to choose from, nobody is named.** When the Mac is away or the household is empty there is nothing to pick, so the row says the Mac will ask, and the phone sends no person, even its own. A name the person cannot see or change would file a parent's visit as theirs. If the list comes back before Send, the choice appears as usual. Holding the recording back would risk losing it.
- **A refused recording says what may be wrong and what to do.** "This recording is damaged, or is of a kind Arca cannot open. Send it again from the recorder, or as an M4A or MP3." The Mac cannot tell a file cut short from a whole one of a kind it cannot open, so it names both. A file of a kind Arca does not take is told that first, whatever its size, so nobody is sent off to make a video smaller.
- **A phone takes recordings up to 120 MB, about two hours.** A phone browser keeps a waiting paper as one stored value, and Chromium refuses one much larger. A longer recording is refused before it is held, and the sentence names the other way in: the Inbox folder on the Mac, which takes up to 200 MB.
- **The list of held papers never carries their bytes.** A recording can be 120 MB. The phone reads one paper's bytes only while it is being sent, so a long recording does not slow or close the app.
- **An update never takes away what is waiting.** Until Reload is tapped, the old app is still in charge when the Mac is away. So both keep waiting papers in the one place the old app already knows: each lists, sends and discards the other's, and either sign-out asks about all of them. What the list shows is kept beside that place, so a 120 MB recording is not read to draw a row. If the phone cannot check what is waiting at sign-out, it says so and asks, instead of signing out in silence.
- **"Ask the doctor before you record." sits above Send,** in ordinary text. It is a reminder, not a gate, so it has no tick box.
- **The browser's own player.** It already works with a keyboard and a screen reader, and on each phone it looks like the player the person knows. It loads only the length until Play is pressed, and stops when the page is left. A player of my own would be more to get wrong for no gain.
- **What is not there.** No page number, page size or zoom for a recording, and no choice of kind: a recording stays a recording, so the button says "Change person". There is no "Where the paper is" or "Where the login is" either, because there is no paper to put away.
- **The player is at least as tall as anything else to be tapped.** A browser's own audio player can be thinner than a finger.

## Checking a visit

The harm I am designing against is a wrong medicine, strength or stop that gets saved because the screen made it easy not to look.

- **The page is the note, in the order it prints.** One column, parts as sheets with hairline rows. Checking and reading the note are then the same walk, and nothing sits off to the side where it can be skipped.
- **One row is open at a time.** The open row is the only place with buttons, so an answer cannot land on the wrong medicine. Answering opens the next row that asks and puts the keyboard focus on it.
- **A button says the fact.** "Telma 80" or "Stopped", never Yes or Confirm. Nothing is chosen beforehand and no answer is green, so agreeing takes reading.
- **The printed row is shown as printed.** It is cut from the prescription's page, starts at the name, is never smaller than a readable size, scrolls sideways if long, and stays light in the dark theme because it is paper.
- **State is words and an icon, never colour alone.** A question is amber with a warning icon, a settled row is green with a tick, a row that needs nothing is muted.
- **What is left is named, not counted by a bar.** "4 answers left: Telma (2), Glycomet, the tests" sits beside the disabled button.
- **Every button is a full target, with a mouse too.** A slip on this page is a wrong note.
- **The only motion is the row opening,** and there is none when motion is reduced.
- **A row never says more than is known.** After "Stopped" I show no printed strength, because the stop may have been about another one. An open row with two strengths names both.
- **Each of two strengths says where it is from,** "printed" or "heard", so the choice is between two records and not between two numbers. I add no unit to what was heard.
- **A tap has to be meant.** When the page moves under a finger, by itself or because somebody else changed the visit, whatever lands there was not chosen, so for half a second nothing answers, ticks, saves or opens. A row the person opened is free, and a double tap counts once. Enter does not pick between "Taking it" and "Stopped".
- **What I sent or typed is in the note, in sight as not yet in it, or dropped by my own tap.** While anything is in between, Save saves nothing and takes me there. All of it is in one list beside Save, and the rows, the taps and Save ask that list and nothing else: as long as each of them decided for itself what was still waiting, one of them was always wrong. A row can be replaced under my hands, a reply can be lost, and an answer can be refused on a row that already looks settled. It is held in memory only. A test walks the page at random against this rule.
- **An open question does not look like an answer.** The fill is for what is in the note; a button whose form is open has a strong edge and a down arrow instead. When it had the fill, a tapped "Stopped" looked done although nothing had been said.
- **A warning has to be true.** A reason that does not fit the row teaches a person to skip all of them, so each sentence checks the row before it is shown.
- **What needs the person is where the person looks.** A message above the screen is no message, so I scroll to it, without animation.
- **A stop goes with a name.** Where the paper and the recording name a row differently, "Stopped" asks which one. The link for a wrong name shows only beside a stop, because a wrong name on a medicine still taken is "Something else". Its form asks for the strength too and fills in nothing: a number that is already there gets sent without being read, and here it could stop the wrong one of two.
- **Only the person ends a stop.** A stop that is lost is the worst thing this page could do, so words typed for one stay with the button that was tapped, wherever they have to go on. A refused stop stays an open question until the note has it or the person says "Not stopped" or "Leave it out". That can cost one more tap. A form that would put a medicine taken in the place of a stop says "Taking it" on its button.
- **The page reads the note back before it is saved.** I tried to catch every way a doctor ends a medicine with rules, and each new set of sentences had one that no rule knew. So the last thing on the page is a question to the person who was there. I do not ask "Is this right?", because everybody says yes to that. The title asks, and the first line under it, "So far, the note says:", tells me what I am reading: before it stood there I asked the question twice and never said that the lines under it are the note. Then the page says what the note will say, "Taking" with its names, "Stopped" with "None", since a wrong fact is noticed and a missing line is not. "Stopped" is always there: it is the claim that has to be true. What is on the prescription and was never said is read back too, under words of its own. It goes into the note, and it is the medicine a doctor may have stopped by pointing at the strip, so its row can be answered, though it asks nothing.
- **What belongs together stands together.** The names are links, and each is as high as a thumb needs. As sentences, "Taking: ...", a wrapped line stood as far from its own sentence as from the next one, so a name could be read under the wrong word. Now each part has a label above its names, and the space between two parts is clearly larger than between two lines of one. The label is the small grey one that the open row has, so nothing new has to be learned.
- **That question has one answer.** "Nothing else was stopped or changed" is a sentence a person can stand behind. A second button for yes would only be a detour, because a yes has a name: each name is a link to its row, and "Add another medicine" opens the form. Going there does not answer the question, so nobody settles it by looking.
- **The lines that matter come first, the rest is one tap away.** A medicine that was talked about in ten lines buried its own question on a phone. Now the lines the question is about are open, and a button says how many more there are. I say the number because a line that is folded without a word is a line that is hidden. They open below the button, so what was already read stays where it is.
- **Two names are asked, never joined.** A chemist's box and a doctor can call one tablet by two names. The page cannot know that, so it asks on both rows, and the answer names the other one: "Same as Amlong 5 mg". Two such answers could each point at the other and leave the medicine out of the note. Then Save waits and says which medicine may be missing. It may stop somebody whose answers were right, which costs a tap; the other mistake costs a medicine.
- **A form for something new does not make a second row of something that is there.** "Telma" as taken with "Telma" as stopped under it is a note that says two things. The form leads to the row instead, with the words in it. With another strength it adds, because two strengths can both be right.

Contrast, measured in the browser at 375 px (text needs 4.5:1, control edges 3:1):

| Pair | Light | Dark |
|---|---|---|
| Text on the page | 15.07 | 15.78 |
| Muted text on the page | 5.76 | 8.27 |
| Text on a sheet | 16.67 | 14.32 |
| Muted text on a sheet | 6.38 | 7.51 |
| A question (amber) on a sheet | 7.19 | 11.08 |
| Brand text on a sheet | 9.97 | 8.64 |
| Settled (green) on a sheet | 7.55 | 11.03 |
| Error text on the page (from the tokens) | 7.54 | 9.83 |
| Button edge on the page | 3.37 | 4.15 |
| Button edge on a sheet | 3.73 | 3.77 |

Keyboard: a whole visit is answered and saved with Tab and Enter in the browser tests, on Chromium and WebKit. Still to do by a person: a real phone, and a screen reader.

## Tried and rejected

- **A first draft of the design system:**
  - a landing-page layout (product demo, call to action) for what is an app, not a marketing page;
  - teal with an orange accent on a mint background;
  - a font described as friendly and SaaS-like;
  - scroll-reveal animations.

  Each one pulled toward the dashboard look the brief rules out, so I dropped them all.
- **A second draft:** a blue with an amber accent. I kept the blue and moved amber to one meaning only, doubt, because as a general accent it would have made every "not sure" note look like decoration.
- **Inter from a font CDN:** dropped because a private, offline app should make no network requests. I used the system font until the glass refresh, which bundles Geist instead.
- **The blue palette (hue 255) and its blue-tinted neutrals, replaced by Arca.** The brand was macOS selection blue, with amber for doubt, red for danger and green for success. It was calm but anonymous: it looked like any app on the Mac, and with one accent and three states it could not give each person or each state its own colour. Its first four person colours (blue `#3A72C0`, purple `#93579F`, green `#2C7F5B`, brown `#8C6E4A`) had a smallest colour-blind difference of 4.3, and the green was 5.2 from the "done" green. I replaced the whole set with the forest-green brand, the five statuses and the searched person colours.
- **A bold palette for Arca** (an indigo sidebar and five festival colours): too much. A coloured sidebar is a common sign of a template, so colour stays in small places that carry meaning: a status chip, a count, a person's mark.
- **Person colours picked by eye.** The first set had a pair that merged for colour-blind eyes, and a person who looked like a status. The searched set replaced it (see Palette).
- **Keeping Search as the opening screen.** It was fast for a question but hid what needed doing, so Home is a board of what needs me and Search is the toolbar's box.
- **Direction A, "Paper and ink"**, for the glass refresh: it brings back a serif display headline and cream, which I had already rejected (see "Why B and not A").
