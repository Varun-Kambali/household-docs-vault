/// <reference types="node" />
// The motion promise of every stylesheet: a transition moves transform or opacity and nothing else
// (Ruling 38). Colour and shadow changes happen at once; they never glide.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const dir = import.meta.dirname
const sheets = readdirSync(dir).filter((name) => name.endsWith('.css'))

// Splits on commas that sit outside parentheses, so `var(--a, 1)` stays whole.
function splitList(list: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < list.length; i++) {
    if (list[i] === '(') depth++
    else if (list[i] === ')') depth--
    else if (list[i] === ',' && depth === 0) {
      parts.push(list.slice(start, i))
      start = i + 1
    }
  }
  parts.push(list.slice(start))
  return parts.map((part) => part.trim()).filter(Boolean)
}

// Every property a `transition` or `transition-property` declaration names, with its file.
// `visibility` is allowed only as a 0s step: it animates nothing, it only holds a closing sheet
// visible until its slide has finished.
function namedProperties(file: string): string[] {
  const css = readFileSync(join(dir, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const named: string[] = []
  for (const match of css.matchAll(/(?<![\w-])(transition(?:-property)?)\s*:\s*([^;}]+)/g)) {
    for (const item of splitList(match[2]!)) {
      const words = item.split(/\s+/)
      if (match[1] === 'transition-property') named.push(words[0]!)
      else if (words[0] === 'visibility' && words[1] === '0s') continue
      else named.push(words[0]!)
    }
  }
  return named
}

test.each(sheets)('%s transitions only transform and opacity', (file) => {
  const stray = namedProperties(file).filter(
    (name) => !['transform', 'opacity', 'none'].includes(name),
  )
  expect(stray).toEqual([])
})

// The movements the design names, each on its tokens. Their reduced-motion end state is the one
// rule in base.css (base.css.test.ts), which turns every transition and animation off.
function declarations(file: string, selector: string): string {
  const css = readFileSync(join(dir, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const at = css.search(
    new RegExp(`(^|\\n)\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{`),
  )
  if (at < 0) throw new Error(`${file} has no rule for ${selector}`)
  return css.slice(css.indexOf('{', at), css.indexOf('}', at))
}

test.each([
  ['the mark turns once', 'brand.css', '.mark-turn', ['--dur-mark', '--ease', ' 1 ']],
  ['areas unfold 40 ms apart', 'window.css', '.it.sub', ['--dur-short', '--ease', '--stagger']],
  ['one highlight glides between rows', 'window.css', '.glide', ['--dur-micro', '--ease']],
  ['a ticket is flung', 'home.css', '.home .tk', ['--dur-short', '--ease']],
  ['the stamp lands', 'home.css', '.home .stamp', ['--dur-short', '--ease']],
  [
    'the line fades as the space closes',
    'home.css',
    '.home .slot\\[data-closing\\]',
    ['--dur-short'],
  ],
  ['the palette backdrop fades in', 'palette.css', '.pal-scrim', ['--dur-short', '--ease']],
  [
    'the palette rows fade in in turn',
    'palette.css',
    '.pal-row',
    ['--dur-short', '--palette-row-stagger'],
  ],
])('%s on tokens', (_name, file, selector, tokens) => {
  const body = declarations(file, selector.replace(/\\/g, ''))
  for (const token of tokens) expect(body).toContain(token)
})

test('the phone sheet slides by transform over --dur-short and its scrim fades over it', () => {
  const css = readFileSync(join(dir, 'window.css'), 'utf8')
  expect(css).toMatch(
    /transform: translateX\(-100%\);[\s\S]*?transition:\s*transform var\(--dur-short\) var\(--ease\)/,
  )
  expect(css).toMatch(/animation: scrim-in var\(--dur-short\) var\(--ease\)/)
})

test('a flung card that is shown under reduced motion stays in place and opaque', () => {
  const css = readFileSync(join(dir, 'home.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const block = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/.exec(css)
  expect(block).not.toBeNull()
  const rule = /\.home \.tk\[data-fling\]\s*\{([^}]*)\}/.exec(block![1]!)
  expect(rule).not.toBeNull()
  expect(rule![1]).toMatch(/transform:\s*none/)
  expect(rule![1]).toMatch(/opacity:\s*1/)
})
