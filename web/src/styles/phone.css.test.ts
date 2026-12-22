/// <reference types="node" />
// What the phone shell's styles promise, read as text: a component test cannot see CSS.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const read = (file: string) =>
  readFileSync(join(import.meta.dirname, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const phone = read('phone.css')
const tokens = read('tokens.css')

// The text of the first block that opens with `head`, braces balanced.
function block(source: string, head: string): string {
  const at = source.indexOf(head)
  if (at < 0) throw new Error(`no ${head}`)
  let depth = 0
  for (let i = source.indexOf('{', at); i < source.length; i++) {
    if (source[i] === '{') depth++
    if (source[i] === '}' && --depth === 0) return source.slice(at, i + 1)
  }
  throw new Error(`${head} never closes`)
}

test('bottom-anchored parts pad by safe-area-inset-bottom with safe-area-max-inset-bottom where supported', () => {
  // One helper holds both: the larger of the live inset and the static maximum, which is 0 where the
  // maximum is not known. The bar, the sheet and the page's end all read the helper.
  expect(tokens).toMatch(
    /--safe-bottom:\s*max\(\s*env\(safe-area-inset-bottom, 0px\),\s*env\(safe-area-max-inset-bottom, 0px\)\s*\)/,
  )
  expect(block(phone, '.bottom-bar {')).toMatch(/padding-block-end:\s*var\(--safe-bottom\)/)
  expect(block(phone, '.sheet-body {')).toMatch(/var\(--safe-bottom\)/)
  expect(phone).toMatch(/\.main\s*\{[^}]*var\(--phone-bar-height\)[^}]*var\(--safe-bottom\)/)
})

test('inputs are 16 px at the phone width', () => {
  // base.css sets the size for every text field at the phone width; the shell adds no field of its
  // own, and the sheet must not override it.
  const base = read('base.css')
  const small = block(
    base,
    '@media (max-width: 47.5rem), (pointer: coarse) and (max-height: 32rem)',
  )
  expect(small).toMatch(/font-size:\s*var\(--text-field\)/)
  expect(tokens).toMatch(/--text-field:\s*1rem/)
  expect(phone).not.toMatch(/(input|select|textarea)[^{]*\{[^}]*font-size/)
})

test('coarse pointers get 44 px targets', () => {
  const coarse = block(phone, '@media (pointer: coarse)')
  for (const target of ['.bar-place', '.back-control', '.sheet-close'])
    expect(coarse).toContain(target)
  expect(coarse).toMatch(/min-(height|block-size):\s*var\(--hit-target\)/)
  expect(coarse).toMatch(/min-(width|inline-size):\s*var\(--hit-target\)/)
})

test('the bar is solid, with a hairline edge: no shadow, no glass, no corners', () => {
  const bar = block(phone, '.bottom-bar {')
  expect(bar).toMatch(/background:\s*var\(--color-raised\)/)
  expect(bar).toMatch(/border-block-start:\s*1px solid var\(--color-border\)/)
  expect(bar).not.toMatch(/shadow|backdrop|blur|radius/)
})

test('the bar is for the phone width only', () => {
  expect(phone).toMatch(/@media \(max-width: 47\.5rem\)[^{]*\s*\{[\s\S]*\.bottom-bar/)
})

test('the sheet rises over --dur-short on --ease, and the fade of the page behind uses the scrim', () => {
  const sheet = block(phone, '.sheet[open] {')
  expect(sheet).toMatch(/animation:\s*sheet-rise var\(--dur-short\) var\(--ease\)/)
  expect(phone).toMatch(/\.sheet::backdrop\s*\{[^}]*var\(--color-scrim\)/)
})

test('the current-place box wraps only the icon at 3.5rem by 2rem, and bar icons use stroke 2', () => {
  expect(tokens).toMatch(/--bar-box-width:\s*3\.5rem/)
  expect(tokens).toMatch(/--space-6:\s*2rem/)
  expect(tokens).toMatch(/--stroke-icon:\s*2/)
  const iconBox = block(phone, '\n  .bar-icon {')
  expect(iconBox).toMatch(/width:\s*min\(var\(--bar-box-width\), 100%\)/)
  expect(iconBox).toMatch(/height:\s*var\(--space-6\)/)
  expect(iconBox).toMatch(/border-radius:\s*var\(--radius-panel\)/)
  const icon = block(phone, '.bar-icon .ic {')
  expect(icon).toMatch(/width:\s*var\(--icon-bar\)/)
  expect(icon).toMatch(/height:\s*var\(--icon-bar\)/)
  expect(icon).toMatch(/stroke-width:\s*var\(--stroke-icon\)/)
  const current = block(phone, ".bar-place[data-current='true'] {")
  expect(current).toMatch(/color:\s*var\(--color-brand\)/)
  expect(current).toMatch(/font-weight:\s*var\(--weight-strong\)/)
  expect(current).not.toMatch(/background:/)
  const currentBox = block(phone, ".bar-place[data-current='true'] .bar-icon {")
  expect(currentBox).toMatch(/background:\s*var\(--color-brand-soft\)/)
})

test('page top padding clears safe-area-inset-top and deeper toolbar row adds a space-4 gap', () => {
  // One token says where a phone page starts, so the page, the top row, the sheet and Home's band
  // all meet the same edge.
  expect(tokens).toMatch(
    /--page-top:\s*max\(\s*env\(safe-area-inset-top,\s*0px\),\s*var\(--space-4\)\s*\)/,
  )
  expect(phone).toMatch(/\.main\s*\{[^}]*padding-block-start:\s*var\(--page-top\)/)
  expect(phone).not.toContain('safe-area-inset-top')
  expect(phone).toMatch(/\.toolbar \+ \.main\s*\{[^}]*padding-block-start:\s*var\(--space-4\)/)
  expect(phone).not.toContain('.toolbar > :last-child')
  const sheet = block(phone, '.sheet {')
  expect(sheet).not.toContain('--toolbar-bottom')
  expect(sheet).toContain('var(--page-top)')
  const back = block(phone, '.back-control {')
  expect(back).toContain('color: var(--color-brand)')
})

test('on a wide screen a sheet is a centred panel the width of a password dialog, not a bottom sheet', () => {
  // The complement of the phone media: wider than 47.5rem, and taller than 32rem or a fine pointer.
  const wide =
    /@media \(width > 47\.5rem\) and \(height > 32rem\),\s*\(width > 47\.5rem\) and \(pointer: fine\)\s*\{/
  expect(phone).toMatch(wide)
  const at = phone.search(wide)
  const media = block(phone.slice(at), '@media')
  const sheet = block(media, '.sheet {')
  expect(sheet).toMatch(/inset:\s*0/)
  expect(sheet).toMatch(/margin:\s*auto/)
  expect(sheet).toMatch(/max-width:\s*var\(--dialog-width\)/)
  expect(sheet).toMatch(/border-radius:\s*var\(--radius-panel\)/)
  expect(block(media, '.sheet[open] {')).toMatch(/animation:\s*none/)
})
