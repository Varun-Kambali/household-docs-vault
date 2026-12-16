/// <reference types="node" />
// Two promises of the sidebar's styles that a component test cannot see.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const css = readFileSync(join(import.meta.dirname, 'window.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
)

// The text of the first block that opens with `head`, braces balanced.
function block(head: string): string {
  const at = css.indexOf(head)
  if (at < 0) throw new Error(`window.css has no ${head}`)
  let depth = 0
  for (let i = css.indexOf('{', at); i < css.length; i++) {
    if (css[i] === '{') depth++
    if (css[i] === '}' && --depth === 0) return css.slice(at, i + 1)
  }
  throw new Error(`${head} never closes`)
}

test("the chevron's 44 px hit area is for phones only, so it cannot cover a long name", () => {
  const phone = block('@media (max-width: 47.5rem), (pointer: coarse) and (max-height: 32rem)')
  expect(phone).toContain('.chev::before')
  expect(css.replace(phone, '')).not.toContain('.chev::before')
})

test('the pin button is in view without hover on a touch screen or a phone', () => {
  const touch = block(
    '@media (hover: none), (max-width: 47.5rem), (pointer: coarse) and (max-height: 32rem)',
  )
  expect(touch).toMatch(/\.pin\s*\{[^}]*opacity:\s*1/)
  expect(touch).toMatch(/\.pin\s*\{[^}]*width:\s*var\(--hit-target\)/)
  expect(css.replace(touch, '')).toMatch(/\.pin\s*\{[^}]*opacity:\s*0/)
})

test('on a touch screen every row ends where a pin row does, so the counts share one edge', () => {
  const touch = block(
    '@media (hover: none), (max-width: 47.5rem), (pointer: coarse) and (max-height: 32rem)',
  )
  // A pin row pads its end by the pin's column; a row without a pin (a place, a sub area, the
  // fold) gets the same space, so its count and the glide's width do not move.
  expect(touch).toMatch(/\.pin-row\s*\{[^}]*padding-inline-end:\s*var\(--hit-target\)/)
  expect(touch).toMatch(
    /\.side-list li > \.it\s*\{[^}]*padding-inline-end:\s*calc\(var\(--space-2\) \+ var\(--hit-target\)\)/,
  )
  expect(css.replace(touch, '')).not.toMatch(/\.side-list li > \.it\s*\{/)
})

test('the toolbar floats: its sticky top is the same gap as its margin, so it stays an island', () => {
  expect(block('.toolbar {')).toMatch(/position: sticky;\s*inset-block-start: var\(--space-2\)/)
})

test('the phone deeper-route toolbar sits in the page flow with safe-area padding and no bar styling', () => {
  const phone = block('@media (max-width: 47.5rem), (pointer: coarse) and (max-height: 32rem)')
  const bar = /\.toolbar\s*\{[^}]*\}/.exec(phone)?.[0] ?? ''
  expect(bar).toContain('position: static')
  expect(bar).toContain('background: none')
  expect(bar).toContain('box-shadow: none')
  expect(bar).toContain('backdrop-filter: none')
  expect(bar).toContain('env(safe-area-inset-top, 0px)')
  expect(bar).toContain('var(--safe-left)')
  expect(bar).toContain('var(--safe-right)')
  expect(phone).not.toContain('.tool-title')
  expect(phone).not.toContain('.tool-button')
})

test('the floating toolbar covers the 8 px band above it with the page background on desktop only', () => {
  const band = block('.toolbar::before {')
  expect(band).toContain('inset-block-start: calc(var(--space-2) * -1)')
  expect(band).toContain('inset-inline: calc(var(--space-3) * -1)')
  expect(band).toContain('height: var(--space-2)')
  expect(band).toContain('background: var(--color-bg)')
  const phone = block('@media (max-width: 47.5rem), (pointer: coarse) and (max-height: 32rem)')
  expect(phone).toMatch(/\.toolbar::before\s*\{[^}]*content:\s*none/)
})
