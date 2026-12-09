/// <reference types="node" />
// A hover look stays on a phone after a tap, so the hover rules of the screens built in the
// redesign sit inside `@media (hover: hover)`, as the reskinned screens already do.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const GUARDED: Record<string, string[]> = {
  'app.css': ['.b.p:hover', '.b.s:hover', '.button-primary:hover'],
  'area.css': [
    '.area-page .vbtn:hover',
    '.area-page .chip:hover',
    '.area-page .area-item:has(.area-row:hover)',
    '.area-page.home .file-item:has(.file:hover)',
  ],
  'home.css': [
    '.home .whob:hover',
    '.home .tk-sum:hover',
    '.home a.tk-thumb:hover .page',
    '.home .lnk:hover',
    '.home .key:hover',
    '.home .left .u:hover',
    '.home .file:hover',
  ],
  'person-page.css': ['.person-page .file-item:has(.file:hover)'],
  'window.css': ['.it:hover .lead .ic'],
}

test('hover rules of the redesigned screens sit inside (hover: hover)', () => {
  const unguarded: string[] = []
  for (const [file, heads] of Object.entries(GUARDED)) {
    const css = readFileSync(join(import.meta.dirname, file), 'utf8')
    for (const head of heads) {
      const at = css.indexOf(`  ${head} {`)
      const before = at < 0 ? '' : css.slice(Math.max(0, at - 40), at)
      if (!before.endsWith('@media (hover: hover) {\n')) unguarded.push(`${file}: ${head}`)
    }
  }
  expect(unguarded).toEqual([])
})

test('the filled brand button has one hover colour', () => {
  const css = readFileSync(join(import.meta.dirname, 'app.css'), 'utf8')
  expect(css).toMatch(/\.button-primary:hover \{\s*background: var\(--color-brand-hover\)/)
  expect(css).toMatch(/\.b\.p:hover \{\s*background: var\(--color-brand-hover\)/)
})

test('the Coming up queries leave no gap between 60rem and the wide layout', () => {
  const css = readFileSync(join(import.meta.dirname, 'coming.css'), 'utf8')
  expect(css).toContain('@media (width > 60rem)')
  expect(css).not.toContain('60.0625rem')
})

test('a ticket button is 32 px on a wide screen and 44 px on a phone', () => {
  const css = readFileSync(join(import.meta.dirname, 'app.css'), 'utf8')
  expect(css).toMatch(/\n\.b \{[^}]*height: var\(--control-compact\);/)
  expect(css).toMatch(
    /@media \(max-width: 47\.5rem\)[^{]* \{\s*\.b \{\s*height: var\(--hit-target\);/,
  )
})
