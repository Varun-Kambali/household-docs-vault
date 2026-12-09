/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const css = readFileSync(join(import.meta.dirname, 'inbox.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
)

test('each open day panel ends without a hairline on its last paper row, and old row classes are gone', () => {
  expect(css).toMatch(
    /\.inbox-screen \.activity-papers > \.activity-paper:last-child\s*\{[^}]*border-block-end:\s*0/,
  )
  expect(css).not.toContain('.activity-row')
})

test('timeline uses the line, status and chevron colours from tokens and keeps hit targets at 44 px', () => {
  expect(css).toContain('var(--color-answer-ink)')
  expect(css).toContain('var(--color-expired-ink)')
  expect(css).toContain('var(--color-answer)')
  expect(css).toContain('var(--color-expired)')
  expect(css).toContain('var(--hit-target)')
  expect(css).toMatch(
    /\.inbox-screen \.timeline-day-chev\s*\{[^}]*color:\s*var\(--color-text-muted\)/,
  )
  expect(css).toMatch(/@media \(pointer: coarse\)/)
})

test('phone width keeps the timeline line and moves actions under the sentence left-aligned', () => {
  const phone =
    /@media \(max-width:\s*47\.5rem\), \(pointer: coarse\) and \(max-height: 32rem\)\s*\{([\s\S]*?)\n\}/.exec(
      css,
    )
  expect(phone).not.toBeNull()
  expect(phone![1]).toContain('.activity-actions')
  expect(phone![1]).toContain('justify-content: flex-start')
  expect(phone![1]).not.toMatch(/\.activity-timeline::before\s*\{[^}]*display:\s*none/)
})

test('the timeline takes its phone layout on a phone on its side too', () => {
  expect(css).toContain('@media (max-width: 47.5rem), (pointer: coarse) and (max-height: 32rem) {')
  expect(css).not.toMatch(/@media \(max-width: 47\.5rem\) \{/)
})

test('an empty notices slot is hidden so Inbox shows no blank band when idle', () => {
  expect(css).toMatch(/\.inbox-screen \.notices:empty\s*\{\s*display:\s*none;\s*\}/)
})
