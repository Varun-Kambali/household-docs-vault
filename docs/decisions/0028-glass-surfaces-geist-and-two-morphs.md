# 0028. Glass surfaces, Geist and two morphs
Date: 2026-12-05 · Status: accepted

## Context
After the Arca redesign (ADR 0027) the app was calm and clear, but it still read as plain: flat white panels on a grey page, system type, and screens that cut from one to the next. I wanted it to feel modern without changing its layout, copy, routes or features. I had collected examples of interfaces I find premium and modern, and they shared one layer: quiet texture behind a sharp foreground, strong type contrast, and motion that carries the eye.

## Decision
**Exactly three frosted surfaces:** the floating toolbar, Home's summary and Home's column heads. Each is a translucent fill with a hairline ring over a blurred backdrop, and a taller photo band sits behind them on Home. Nothing else is frosted, because frosting stops meaning anything when everything has it.

**Geist and Geist Mono.** Geist replaces the system sans for the interface, and Geist Mono for identifiers. They are bundled, never fetched, with one variable-weight Latin file each. I preload the Geist file from the page head and use `font-display: optional`, so the first paint is already in Geist and the text never shifts. The page titles are bigger and tighter (34 px, and 44 px for Home's day name) for the type contrast.

**A sliding chip.** The current sidebar row is a raised chip that slides to the new row in 240 ms, instead of a flat fill that jumps.

**Two same-document View Transitions**, each 240 ms with the standard ease, run only on a plain click or Enter:
- a paper on a Home card grows into the viewer's page;
- a person's face in the sidebar grows into the face on their page.

Forest green stays the one accent, and the layout, the structure and the person colours do not change.

## Alternatives considered
- **Direction A, "Paper and ink":** an editorial serif for titles, warm paper and grain. I rejected it because it brings back a serif display headline, which I had rejected on 2 December 2026, and cream, which has been on my Avoid list since 18 October 2026.
- **Motion alone on the existing look.** It would have left the flat white-on-grey surfaces.
- **A saffron accent.** It collides with the amber of "needs your answer" and the ochre person colour, so a status could look like decoration.

## Consequences
- Text on glass must pass AA over the worst page that can be behind it: pure black in light mode and pure white in dark mode. The toolbar and the column heads float over a household's own scans, which I do not control. That rule added three tokens: `--color-text-on-glass`, `--glass-dim` and a dark `--date-on-band`. The measured pairs are in `docs/design-rationale.md`.
- There is no motion under reduced motion: the chip jumps and the morphs are instant. They are also instant where the browser has no View Transitions.
- A browser without `backdrop-filter` gets a solid raised surface, so the surfaces are never see-through and unreadable.
- A morph whose target never appears gives up after 300 ms and leaves nothing behind, so a slow read cannot leave the page half changed.
