/// <reference types="node" />
// The house glyph and the person dot in NamedDot share the same outer box so Home and a person's
// name sit on the same baseline wherever NamedDot renders.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const css = readFileSync(join(import.meta.dirname, 'person.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
)

function block(head: string): string {
  const at = css.indexOf(head)
  if (at < 0) throw new Error(`person.css has no ${head}`)
  let depth = 0
  for (let i = css.indexOf('{', at); i < css.length; i++) {
    if (css[i] === '{') depth++
    if (css[i] === '}' && --depth === 0) return css.slice(at, i + 1)
  }
  throw new Error(`${head} never closes`)
}

test('the dot and the house share the same box and baseline', () => {
  const pd = block('.pd {')
  expect(pd).toContain('width: var(--size-pin)')
  expect(pd).toContain('height: var(--size-pin)')
  const dot = block('.pd::before {')
  expect(dot).toContain('position: absolute')
  expect(dot).toContain('width: var(--size-dot)')
  expect(dot).toContain('height: var(--size-dot)')
  const home = block('.pd-home {')
  expect(home).not.toMatch(/\b(?:width|height):/)
  expect(block('.pd-home::before {')).toContain('content: none')
})
