/// <reference types="node" />
// signin.css loads on every screen, so a bare class name in it would restyle whatever else uses
// that name. Every selector has to start at one of its two roots.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const css = readFileSync(join(import.meta.dirname, 'signin.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
)

test('every selector in signin.css sits under .signin or .devices', () => {
  const found: string[] = []
  for (const match of css.matchAll(/([^{}]+)\{/g)) {
    const head = match[1]!.trim()
    if (head.startsWith('@')) continue
    for (const part of head.split(',')) found.push(part.trim())
  }
  expect(found.length).toBeGreaterThan(10)
  const loose = found.filter((s) => !/^\.(signin|devices)(\s|$|:|\.)/.test(s))
  expect(loose).toEqual([])
})

test('the sign-in form and its button are 44 px targets on a phone and under a coarse pointer', () => {
  expect(css).toMatch(/@media \(max-width: 47\.5rem\), \(pointer: coarse\)/)
  expect(css).toMatch(/\.signin \.button,\s*\.signin \.prompt \{\s*min-height: var\(--hit-target\)/)
})

test('the show-password toggle sits inside the field, so the field keeps the whole row', () => {
  expect(css).toMatch(
    /\.signin \.signin-control \.signin-reveal \{[^}]*position: absolute;[^}]*width: var\(--hit-target\)/,
  )
  expect(css).toMatch(
    /\.signin \.signin-control \.prompt \{\s*padding-inline-end: var\(--hit-target\)/,
  )
})
