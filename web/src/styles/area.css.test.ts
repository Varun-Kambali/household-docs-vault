/// <reference types="node" />
// The area page's stylesheet loads on every screen, so a bare class name in it would restyle
// whatever else uses that name. Every selector has to start at the page's root.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const css = readFileSync(join(import.meta.dirname, 'area.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
)

function selectors(): string[] {
  const found: string[] = []
  for (const match of css.matchAll(/([^{}]+)\{/g)) {
    const head = match[1]!.trim()
    if (head.startsWith('@') || /^(from|to|\d+%)$/.test(head)) continue
    for (const part of head.split(',')) found.push(part.trim())
  }
  return found
}

test('every selector in area.css sits under the area page root', () => {
  const list = selectors()
  expect(list.length).toBeGreaterThan(5)
  const loose = list.filter(
    (s) => s !== '.area-page' && !s.startsWith('.area-page ') && !s.startsWith('.area-page.'),
  )
  expect(loose).toEqual([])
})

test('rules that override Home name both classes, so import order cannot decide them', () => {
  expect(css).toContain('.area-page.home {')
})

test('the reminder line may wrap on this page, so a narrow card never cuts the date off', () => {
  const note = [...css.matchAll(/\.area-page \.remind-note \{([^}]*)\}/g)]
    .map((m) => m[1])
    .join('\n')
  expect(note).toContain('white-space: normal')
  expect(note).not.toContain('nowrap')
  const row = /\.area-page \.list-remind,\s*\.area-page \.remind-note \{([^}]*)\}/.exec(css)![1]!
  expect(row).toContain('flex-wrap: wrap')
})
