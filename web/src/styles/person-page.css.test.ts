/// <reference types="node" />
// The person page's stylesheet loads on every screen, so a bare class name in it would restyle
// whatever else uses that name. Every selector has to start at the page's root.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const css = readFileSync(join(import.meta.dirname, 'person-page.css'), 'utf8').replace(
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

test('every selector in person-page.css sits under the person page root', () => {
  const list = selectors()
  expect(list.length).toBeGreaterThan(5)
  const loose = list.filter(
    (s) => s !== '.person-page' && !s.startsWith('.person-page ') && !s.startsWith('.person-page.'),
  )
  expect(loose).toEqual([])
})

test('a paper card is narrow, so a detail stacks its label over its value at every width', () => {
  const pair = /\.person-page \.pp-pair \{([^}]*)\}/.exec(css)![1]!
  expect(pair).not.toContain('grid-template-columns')
})

test("the page margin names both classes, so Home's margin cannot win by import order", () => {
  expect(css).toContain('.person-page.home {')
  expect(css).not.toMatch(/^\.person-page \{/m)
})

test("the card overrides beat Home's `.home .file` by specificity, not by import order", () => {
  expect(css).toMatch(/\.person-page\.home \.file,\s*\.person-page\.home \.file:hover\s*\{/)
  expect(css).not.toMatch(/^\.person-page \.file[ ,:{]/m)
})
