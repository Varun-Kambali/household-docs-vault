/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const css = readFileSync(join(import.meta.dirname, 'brand.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
)

test('the theme switch is 32 px like the rest of the toolbar, and 44 px on a phone', () => {
  expect(css).toMatch(/\.theme-switch \{[^}]*width: var\(--control-compact\)/)
  expect(css).toMatch(
    /@media \(max-width: 47\.5rem\)[^{]* \{\s*\.theme-switch \{[^}]*width: var\(--hit-target\)[^}]*height: var\(--hit-target\)/,
  )
})

test('reduced motion also stops the page-wide fade that a morph adds', () => {
  const block = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))
  expect(block).toContain(':root.morphing::view-transition-old(root)')
  expect(block).toContain(':root.morphing::view-transition-new(root)')
})

test('the morph keeps the browser blend for the page cross-fade, so the page does not dim', () => {
  for (const pseudo of ['old', 'new'])
    expect(css).toMatch(
      new RegExp(
        `:root\\.morphing::view-transition-${pseudo}\\(root\\) \\{[^}]*mix-blend-mode: plus-lighter`,
      ),
    )
})
