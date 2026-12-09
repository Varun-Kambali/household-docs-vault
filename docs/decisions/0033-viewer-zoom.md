# 0033. Viewer zoom on a phone: Panzoom layer, touch-action switch, and outline hit boxes
Date: 2026-12-09 · Status: accepted

## Context
A scanned receipt or policy page shown fit-to-width on a phone is too small to read small print without zooming. Disabling or replacing browser zoom on the whole viewport breaks accessibility across the app, while zooming the entire page hides the inspector and bottom bar off-screen. The viewer needs to pinch-zoom, double-tap-zoom, and one-finger pan each page image inside its own frame, keep cited-line outlines aligned and tappable while zoomed, and still let a one-finger vertical swipe scroll down the document at rest.

## Decision
- **Use `@panzoom/panzoom` 4.6.2 (MIT).** Measured bundle cost is 10.1 KB minified (`dist/panzoom.min.js`) and 3.9 KB gzipped. Its `pointerdown` handler calls `preventDefault()` and `stopPropagation()`, which does not cancel synthetic or browser `click` events, so tapping a cited-line `<button className="outline">` inside the zoomed layer still selects that line. Focal-point pinch zoom and `contain: 'outside'` bounds come built in.
- **`<ZoomLayer min={1} max={4}>` wraps each page's `<img>` and `<Outlines>`.** Keeping the outlines inside the transformed container means they scale and pan with the page image without recalculating coordinates, and the 44 px coarse-pointer hit areas from `hitBoxes.ts` scale proportionally (so a tap near a line becomes easier, not harder, to hit).
- **Dynamic `touch-action` on the layer only.** At scale `1`, Panzoom is configured with `touchAction: 'pan-y'` so a one-finger vertical swipe scrolls the viewer normally while two-finger pinch gestures reach Panzoom. Whenever `panzoomchange` or an imperative zoom call moves the scale above `1`, `ZoomLayer` calls `setOptions({ touchAction: 'none' })` so one finger pans the zoomed image; returning to scale `1` switches it back to `'pan-y'`. The viewport meta in `web/index.html` keeps allowing browser zoom (`width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content`, never `user-scalable=no` or `maximum-scale`).
- **Double-tap and drag slop.** Two primary taps within 300 ms and 24 px on the layer (ignoring taps on `.outline` buttons and drags beyond 8 px) toggle between scale `1` and scale `2` at the tap point via `zoomToPoint` (or `reset` when already zoomed). A pan drag beyond 8 px suppresses any trailing `click` on release so panning across a cited line does not accidentally open it.
- **Inspector buttons and reduced motion.** A group of three `.button` controls ("Zoom out", "Reset zoom", "Zoom in", at least 44 px under `(pointer: coarse)`) sits in the inspector after the Page size control and acts on the current page's `ZoomLayer`. "Zoom out" and "Reset zoom" are disabled at `1`, and "Zoom in" is disabled at `4`. Changing the document, current page, or Page size resets zoom to `1`. Imperative zooms pass `animate: false` when `prefers-reduced-motion: reduce` matches.

## Alternatives considered
- **Own Pointer Events implementation.** Would save a few kilobytes, at the cost of writing, testing, and maintaining custom two-pointer pinch focal-point maths, inertial/bounds clamping (`contain: 'outside'`), and `zoomToPoint` transforms.
- **`react-zoom-pan-pinch` 4.4.0.** Ships 190 KB of unminified ESM (40 KB gzipped), roughly ten times the size of `@panzoom/panzoom` for a feature needed on one screen.
- **Rely on full-page browser pinch zoom only.** Zooming the whole viewport scales the inspector, toolbar, and bottom bar out of reach and requires horizontal scrolling across the shell to read one line.

## Consequences
- Every page frame mounts one Panzoom instance and destroys it on unmount, leaving `document` and `body` free of `touch-action` overrides.
- Cited-line hit boxes keep their existing `hitBoxes.ts` layout math unchanged.
- Playwright (`viewer.spec.ts`) exercises double-tap, touch-emulated pinch/pan, zoom buttons, and outline taps at phone sizes; real-phone verification covers physical two-finger pinch and Safari scroll handoff on Android and iPhone.
