/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from 'vitest'

const root = join(import.meta.dirname, '..', '..')
const tokens = readFileSync(join(root, 'src', 'styles', 'tokens.css'), 'utf8')
const source = (name: string) => readFileSync(join(root, 'icons-src', name), 'utf8')

// The light value of a token: the first definition in tokens.css is the light default.
function token(name: string): string {
  const match = tokens.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})\\s*;`))
  if (!match) throw new Error(`no token --${name}`)
  return match[1]!.toLowerCase()
}

// The mark as Mark.tsx draws it: door gradient, paper dial, hub, red pointer and four pips.
const MARK = [
  'color-mark-top',
  'color-mark-bottom',
  'color-paper',
  'color-mark-hub',
  'color-mark-pointer',
  'color-person-1-lite',
  'color-person-2-lite',
  'color-person-3-lite',
  'color-person-4-lite',
]
const FOLD = ['color-mark-fold-top', 'color-mark-fold-bottom']

// Every circle and line end in an SVG source, as distances from the centre of a 100 box.
function reach(svg: string): number[] {
  const num = (s: string, attr: string) => Number(s.match(new RegExp(`\\b${attr}="([\\d.]+)"`))![1])
  const circles = [...svg.matchAll(/<circle\b[^>]*>/g)].map(
    ([el]) => Math.hypot(num(el, 'cx') - 50, num(el, 'cy') - 50) + num(el, 'r'),
  )
  const lineEnds = [...svg.matchAll(/<line\b[^>]*>/g)].flatMap(([el]) => {
    const cap = num(el, 'stroke-width') / 2
    return [
      Math.hypot(num(el, 'x1') - 50, num(el, 'y1') - 50) + cap,
      Math.hypot(num(el, 'x2') - 50, num(el, 'y2') - 50) + cap,
    ]
  })
  return [...circles, ...lineEnds]
}

describe('the app icon sources', () => {
  test.each(['icon-any.svg', 'icon-apple.svg', 'icon-maskable.svg'])(
    '%s draws the whole mark in the token colours',
    (name) => {
      const svg = source(name).toLowerCase()
      for (const t of MARK) expect(svg, `${name} lacks --${t}`).toContain(`"${token(t)}"`)
    },
  )

  test('the "any" icon keeps the folded corner the sign-in mark has', () => {
    const svg = source('icon-any.svg').toLowerCase()
    for (const t of FOLD) expect(svg, `icon-any.svg lacks --${t}`).toContain(`"${token(t)}"`)
  })

  test.each(['icon-apple.svg', 'icon-maskable.svg'])(
    '%s fills its whole square, because the phone cuts the shape',
    (name) => {
      expect(source(name)).toMatch(/<rect width="100" height="100" fill="url\(#door\)"\s*\/>/)
    },
  )

  test('everything on the maskable icon sits inside the safe zone (radius 40 of 100)', () => {
    const distances = reach(source('icon-maskable.svg'))
    expect(distances.length).toBeGreaterThanOrEqual(7) // face, hub, four pips, pointer
    for (const d of distances) expect(d).toBeLessThanOrEqual(40)
  })
})
