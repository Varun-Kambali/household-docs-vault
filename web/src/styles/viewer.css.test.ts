/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const css = readFileSync(join(import.meta.dirname, 'viewer.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
)

test('the viewer side panel is measured from the bottom of the floating toolbar', () => {
  expect(css).toContain('inset-block-start: calc(var(--toolbar-bottom) + var(--space-2))')
  expect(css).toContain('max-height: calc(100dvh - var(--toolbar-bottom) - var(--space-4))')
  expect(css).not.toContain('--toolbar-height')
})
