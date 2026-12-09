/// <reference types="node" />
// Every stylesheet loads on every screen, so a bare class name in one would restyle whatever else
// uses that name. Each screen's stylesheet may only name its own root (or, where a part is shared by
// design, that part's own name, listed here with the reason).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'

function selectorsOf(file: string): string[] {
  const css = readFileSync(join(import.meta.dirname, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const found: string[] = []
  for (const match of css.matchAll(/([^{}]+)\{/g)) {
    const head = match[1]!.trim()
    if (head.startsWith('@') || /^(from|to|\d+%)$/.test(head)) continue
    for (const part of head.split(',')) found.push(part.trim())
  }
  return found
}

// A selector sits under a root when it is the root, or the root followed by a space, a dot, a
// colon, a bracket or a combinator.
const under = (selector: string, root: string): boolean =>
  selector === root ||
  new RegExp(`^${root.replace(/[.\\[\]()]/g, '\\$&')}[\\s.:\\[>+~]`).test(selector)

const SCREENS: { file: string; roots: string[]; why?: string }[] = [
  { file: 'inbox.css', roots: ['.inbox-screen'] },
  { file: 'add.css', roots: ['.add-page'] },
  { file: 'coming.css', roots: ['.coming-page'] },
  { file: 'search.css', roots: ['.search-page'] },
  { file: 'viewer.css', roots: ['.viewer'] },
  {
    file: 'list.css',
    roots: ['.search-page', '.sentence-select', '.list-remind', '.remind-note', '.remind-error'],
    why: 'the sentence select is also in the reminder times dialog; Remind me is also on the area page',
  },
  {
    file: 'page.css',
    roots: ['.page-frame', '.outline', '.outline-mark', '.outline-probe'],
    why: 'a page image with outlines is drawn by both the search answer and the viewer',
  },
  {
    file: 'checklist.css',
    roots: ['.check-areas', '.check-area', '.dialog:has(.check-form)'],
    why: 'the checklist dialog',
  },
  {
    file: 'card-upload.css',
    roots: ['.card-file-choice', '.card-file-name'],
    why: 'the card upload dialog, opened from Inbox or Add',
  },
]

describe('a screen stylesheet only names its own root', () => {
  for (const { file, roots } of SCREENS) {
    test(`${file} starts every selector at ${roots.join(' or ')}`, () => {
      const list = selectorsOf(file)
      expect(list.length).toBeGreaterThan(3)
      expect(list.filter((s) => !roots.some((root) => under(s, root)))).toEqual([])
    })
  }
})

describe('the shared parts live in app.css, not in a screen', () => {
  const app = selectorsOf('app.css')
  test.each([
    '.visually-hidden',
    '.button-primary',
    '.link-button',
    '.link-button:disabled',
    '.actions',
    '.field-row',
    '.check-row',
    '.dialog',
    '.dialog-body',
  ])('%s', (name) => {
    expect(app).toContain(name)
  })
})

test('have.css is gone: its checklist rules are in checklist.css', () => {
  expect(() => readFileSync(join(import.meta.dirname, 'have.css'))).toThrow(/ENOENT/)
})

describe('shared rules a screen root would otherwise hide', () => {
  const app = selectorsOf('app.css')
  test.each(['.inbox-screen', '.coming-page', '.search-page'])(
    'the h1 under %s keeps the heading gap `.main > h1` gives',
    (root) => {
      expect(app).toContain(`${root} > h1`)
    },
  )
  test('the days input is shared: the checklist dialog uses it outside the Coming up page', () => {
    expect(app).toContain('.lead-number')
    expect(
      selectorsOf('coming.css').filter((s) => /^\.coming-page \.lead-number(?!:)/.test(s)),
    ).toEqual(['.coming-page .lead-number'])
  })
  test.each(['.b', '.b.p', '.b.s'])(
    'the ticket button %s is shared by Home and Coming up',
    (name) => {
      expect(app).toContain(name)
      expect(selectorsOf('home.css').filter((s) => /^\.home \.b(?![\w-])/.test(s))).toEqual([])
    },
  )
})

test('Coming up rows have three fixed action slots above the phone breakpoint, from a token', () => {
  const css = readFileSync(join(import.meta.dirname, 'coming.css'), 'utf8')
  const wide = /@media \(width > 60rem\) \{\s*\.coming-page \.reminder-actions \{([^}]*)\}/.exec(
    css,
  )
  expect(wide).not.toBeNull()
  expect(wide![1]).toContain('display: grid')
  // Each slot is at least its token wide and grows to its button, so a wider font (another
  // system's) pushes the next column along instead of letting a button overlap its neighbour.
  const grid = wide![1]!.replace(/\s+/g, ' ')
  for (const slot of ['done', 'snooze', 'calendar'])
    expect(grid).toMatch(
      new RegExp(`minmax\\(\\s*var\\(\\s*--action-slot-${slot}\\s*\\)\\s*,\\s*max-content\\s*\\)`),
    )
  // The dead margin rule for the actions' link-buttons is gone: only the snooze menu has any.
  expect(css).not.toMatch(/\.reminder-actions \.link-button\s*\{\s*margin-inline-start/)
})
