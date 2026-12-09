/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const css = readFileSync(join(import.meta.dirname, 'palette.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
)

test('on a phone the palette rows are 44 px tall, after the base rule so the phone value wins', () => {
  const phone = css.indexOf(
    '@media (max-width: 47.5rem), (pointer: coarse) and (max-height: 32rem)',
  )
  expect(phone).toBeGreaterThan(css.indexOf('.pal-row {'))
  expect(css.slice(phone)).toMatch(/\.pal-row \{[^}]*min-height: var\(--hit-target\)/)
})
