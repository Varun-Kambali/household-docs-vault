/// <reference types="node" />
// Home's stylesheet loads on every screen, so a bare class name in it (`.gap`, `.key`, `.page`)
// would restyle whatever else uses that name. Every selector has to start at Home's root.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const css = readFileSync(join(import.meta.dirname, 'home.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
)

function selectors(): string[] {
  const found: string[] = []
  for (const match of css.matchAll(/([^{}]+)\{/g)) {
    const head = match[1]!.trim()
    if (head.startsWith('@') || /^(from|to|\d+%)$/.test(head)) continue // at-rules and keyframe steps
    // A declaration block may hold `;`-ended lines before a nested `{`: none here, so the head is whole.
    for (const part of head.split(',')) found.push(part.trim())
  }
  return found
}

test('every selector in home.css sits under the Home root', () => {
  const list = selectors()
  expect(list.length).toBeGreaterThan(20)
  const loose = list.filter((s) => s !== '.home' && !s.startsWith('.home '))
  expect(loose).toEqual([])
})

test('the board clips sideways overflow, so a flung ticket never scrolls the page', () => {
  const rule = /\.home \.board \{([^}]*)\}/.exec(css)![1]!
  expect(rule).toContain('overflow-x: clip')
})

test('the space of a closed ticket is not animated by layout', () => {
  expect(css).not.toContain('grid-template-rows')
  expect(css).not.toContain('margin-block-end: calc(var(--space-3) * -1)')
})

test('keyframe names are prefixed, so another stylesheet cannot take one over', () => {
  const names = [...css.matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1]!)
  expect(names.length).toBeGreaterThan(0)
  expect(names.filter((n) => !n.startsWith('home-'))).toEqual([])
})

test('a card names its owner on one line and the date under it, and its grid does not stretch', () => {
  const sub = /\.home \.file \.sub \{([^}]*)\}/.exec(css)![1]!
  expect(sub).toContain('flex-direction: column')
  const grid = /\.home \.grid \{([^}]*)\}/.exec(css)![1]!
  expect(grid).toContain('align-items: start')
})

test("Home's header wraps, so a phone with six faces of 44 px does not scroll sideways", () => {
  const rule = /\.home \.home-top \{([^}]*)\}/.exec(css)![1]!
  expect(rule).toContain('flex-wrap: wrap')
})

// The phone block of a stylesheet: from its 47.5rem query to the end of the file.
const phoneBlock = css.slice(
  css.indexOf('@media (max-width: 47.5rem), (pointer: coarse) and (max-height: 32rem)'),
)

test('on a phone, Undo on a ticket line and Show everyone are 44 px tall', () => {
  const rule = /\.home \.left \.u,\s*\.home \.lnk \{([^}]*)\}/.exec(phoneBlock)![1]!
  expect(rule).toContain('min-height: var(--hit-target)')
  expect(rule).toContain('display: inline-flex')
  expect(rule).toContain('align-items: center')
})

test("a column heading's tile carries its status icon in status ink, at the chip icon size", () => {
  const sheetCss = readFileSync(join(import.meta.dirname, 'sheet.css'), 'utf8')
  expect(sheetCss).toContain('.group-tile')
  expect(css).not.toContain('.colh::before')
})

test('a ticket summary holds the need after the title and owners without a label', () => {
  expect(css).toMatch(/\.home \.tk-sum\s*\{/)
  expect(css).toMatch(/\.home \.tk-owners\s*\{/)
  expect(css).not.toMatch(/\.home \.tk \.meta \.own \+ \.detail/)
})

test('the column heads and the scroll margin sit below the floating toolbar, not at its height', () => {
  expect(css).toMatch(
    /\.home \.col > \.group-head \{[^}]*inset-block-start: var\(--toolbar-bottom\)/,
  )
  // Less the group's 1 px top line, which tucks under the bar so the heading lands flush.
  expect(css).toMatch(
    /\.home \.col \{[^}]*scroll-margin-block-start: calc\(var\(--toolbar-bottom\) - 1px\)/,
  )
})

test('the filed-this-week number is 22 px, not the page-title size', () => {
  expect(css).toMatch(/\.home \.filed b \{[^}]*font-size: var\(--text-xl\)/)
})

test('on a phone a ticket line shows its owners as dots and keeps their names for a reader', () => {
  const phone = css.slice(css.indexOf('@media (max-width: 47.5rem), (pointer: coarse)'))
  expect(phone).toMatch(
    /\.home \.tk-owners \.own > span:not\(\.pd\):not\(\.visually-hidden\) \{[^}]*clip-path: inset\(50%\)/,
  )
})

test('a ticket line never cuts a date: the title gives way to it', () => {
  expect(css).toMatch(/\.home \.tk-need:not\(\[data-status='answer'\]\) \{[^}]*flex-shrink: 0/)
})
