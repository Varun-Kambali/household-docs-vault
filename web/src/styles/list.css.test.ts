/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const css = readFileSync(join(import.meta.dirname, 'list.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
)

test('the Search list clips its rows to its rounded corners, and keeps focus rings inside', () => {
  expect(css).toMatch(/\.search-page \.list-rows\s*\{[^}]*overflow:\s*clip/)
  // A ring drawn outside would be cut by the clip at the panel's edge.
  expect(css).toMatch(
    /\.search-page \.list-row:focus-visible\s*\{[^}]*outline-offset:\s*var\(--outline-inset\)/,
  )
  // Only the row itself: the Remind me and Undo buttons inside it keep the ordinary ring.
  expect(css).not.toMatch(/\.list-rows :focus-visible/)
})
