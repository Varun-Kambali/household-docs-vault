/// <reference types="node" />
// Reduced motion is off, not short (Ruling 48): a 0.01 ms transition still shows the old value for
// a frame, which an accessibility scan can catch mid-way.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const css = readFileSync(join(import.meta.dirname, 'base.css'), 'utf8')
const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))

test('reduced motion turns every transition and animation off', () => {
  expect(reduced).toMatch(/transition:\s*none\s*!important/)
  expect(reduced).toMatch(/animation:\s*none\s*!important/)
  expect(reduced).toMatch(/scroll-behavior:\s*auto\s*!important/)
  expect(reduced).not.toMatch(/0\.01ms/)
})
