/// <reference types="node" />
// The area page's stylesheet loads on every screen, so a bare class name in it would restyle
// whatever else uses that name. Every selector has to start at the page's root.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const css = readFileSync(join(import.meta.dirname, 'area.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
)

function selectors(): string[] {
  const found: string[] = []
  for (const match of css.matchAll(/([^{}]+)\{/g)) {
    const head = match[1]!.trim()
    if (head.startsWith('@') || /^(from|to|\d+%)$/.test(head)) continue
    for (const part of head.split(',')) found.push(part.trim())
  }
  return found
}

test('every selector in area.css sits under the area page root', () => {
  const list = selectors()
  expect(list.length).toBeGreaterThan(5)
  const loose = list.filter(
    (s) => s !== '.area-page' && !s.startsWith('.area-page ') && !s.startsWith('.area-page.'),
  )
  expect(loose).toEqual([])
})

// Home's rules start at `.home .X`. A rule here of the same weight (`.area-page .X`) would be
// decided by import order, so any selector that names a class Home styles that way has to name
// both roots (`.area-page.home .X`), unless it is deeper than Home's rule and wins on weight.
const DEEPER = ['.area-page .area-head .tile .ic']

test('every rule that overrides a Home class names both roots, so import order cannot decide it', () => {
  const home = readFileSync(join(import.meta.dirname, 'home.css'), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  )
  const homeClasses = new Set([...home.matchAll(/\.home \.([\w-]+)/g)].map((m) => m[1]!))
  const overriding = selectors().filter((s) =>
    [...s.matchAll(/\.([\w-]+)/g)].some(([, name]) => name !== 'home' && homeClasses.has(name!)),
  )
  expect(overriding.length).toBeGreaterThan(3)
  const loose = overriding.filter((s) => !s.startsWith('.area-page.home ') && !DEEPER.includes(s))
  expect(loose).toEqual([])
  expect(css).toContain('.area-page.home {')
})

test('the reminder line may wrap on this page, so a narrow card never cuts the date off', () => {
  const note = [...css.matchAll(/\.area-page \.remind-note \{([^}]*)\}/g)]
    .map((m) => m[1])
    .join('\n')
  expect(note).toContain('white-space: normal')
  expect(note).not.toContain('nowrap')
  const row = /\.area-page \.list-remind,\s*\.area-page \.remind-note \{([^}]*)\}/.exec(css)![1]!
  expect(row).toContain('flex-wrap: wrap')
})

test('on a wide screen the Who and When pair adds no box; on a phone it is a row for each, the label still and the chips scrolling', () => {
  // The phone queries are the blocks that open with this line; everything outside them is wide.
  const query = '@media (max-width: 47.5rem), (pointer: coarse) and (max-height: 32rem) {'
  const phones: string[] = []
  let wide = css
  for (let at = css.indexOf(query); at >= 0; at = css.indexOf(query, at + 1)) {
    let depth = 0
    for (let i = at + query.length - 1; i < css.length; i++) {
      if (css[i] === '{') depth++
      if (css[i] === '}' && --depth === 0) {
        phones.push(css.slice(at, i + 1))
        break
      }
    }
  }
  for (const block of phones) wide = wide.replace(block, '')
  const phone = phones.join('\n')
  expect(wide).toMatch(/\.area-page \.f-pair\s*\{[^}]*display:\s*contents/)
  expect(phone).toMatch(/\.area-page \.f-pair\s*\{[^}]*display:\s*flex/)
  expect(phone).toMatch(/\.area-page \.f-pair\s*\{[^}]*flex-direction:\s*column/)
  // Tester finding ctx-12: the label used to scroll away with its chips.
  expect(phone).toMatch(/\.area-page \.f-pair \.f-chips\s*\{[^}]*overflow-x:\s*auto/)
  expect(phone).not.toMatch(/\.area-page [^{]*\.f-group\s*\{[^}]*overflow-x/)
})

test("Remind me's and Undo's focus ring is drawn inside the clipped card", () => {
  expect(css).toMatch(
    /\.area-page \.item-remind :focus-visible\s*\{[^}]*outline-offset:\s*var\(--outline-inset\)/,
  )
})

test('the sticky side pane sits below the floating toolbar', () => {
  expect(css).toMatch(
    /\.area-page \.area-pane \{[^}]*inset-block-start: calc\(var\(--toolbar-bottom\) \+ var\(--space-4\)\)/,
  )
})

test('the empty details pane stretches to match the list height and centres its quiet line', () => {
  expect(css).toMatch(/\.area-page \.area-pane\.area-pane-empty \{[^}]*align-self:\s*stretch/)
  expect(css).toMatch(/\.area-page \.area-pane\.area-pane-empty \{[^}]*place-content:\s*center/)
  expect(css).toMatch(/\.area-page \.area-pane\.area-pane-empty \{[^}]*max-height:\s*calc\(/)
  expect(css).toMatch(/\.area-page \.pane-empty \{[^}]*justify-content:\s*center/)
})
