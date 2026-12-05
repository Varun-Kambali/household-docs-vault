/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const css = readFileSync(join(import.meta.dirname, 'inbox.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
)

test("each day's activity panel ends without a hairline, whichever day it is and whatever follows it", () => {
  expect(css).toMatch(
    /\.inbox-screen \.activity > \.activity-row:last-child\s*\{[^}]*border-block-end:\s*0/,
  )
  expect(css).not.toContain('.activity-day:last-child .activity-row')
})
