/// <reference types="node" />
// The token file is the design system's one source of values. These tests read it as text, so a
// token that goes missing in one theme, or a person colour that drifts from the spec, fails here.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'

import { AREAS } from '../app/areas.ts'

const css = readFileSync(join(import.meta.dirname, 'tokens.css'), 'utf8')

function block(opening: string): Map<string, string> {
  const start = css.indexOf(opening)
  if (start < 0) throw new Error(`tokens.css has no block ${opening}`)
  const end = css.indexOf('\n}', start)
  const values = new Map<string, string>()
  for (const [, name, value] of css.slice(start, end).matchAll(/(--[\w-]+):\s*([^;]+);/g))
    values.set(
      name!,
      value!
        .trim()
        .replace(/\s+/g, ' ')
        .replace(/^#[0-9a-f]{6}$/i, (hex) => hex.toUpperCase()),
    )
  return values
}

const rootBlock = block(':root {')
const darkBlock = block(":root[data-theme='dark'] {")
const systemDark = block(":root:not([data-theme='light']) {")

const light = (name: string) => rootBlock.get(name)
// A dark value that the dark block does not repeat is the light one, as the cascade has it.
const dark = (name: string) => darkBlock.get(name) ?? rootBlock.get(name)

const STATUSES = ['answer', 'due', 'expired', 'missing', 'done']
const PERSONS = [1, 2, 3, 4, 5, 6]

const themed = [
  '--color-bg',
  '--color-sidebar',
  '--color-raised',
  '--color-well',
  '--color-border',
  '--color-line-strong',
  '--color-text',
  '--color-text-muted',
  '--color-text-faint',
  '--color-brand',
  '--color-brand-hover',
  '--color-brand-soft',
  '--color-brand-tint',
  '--color-on-person',
  '--color-hover',
  '--color-press',
  '--band-opacity',
  ...STATUSES.flatMap((s) => [`--color-${s}`, `--color-${s}-ink`, `--color-${s}-soft`]),
  ...PERSONS.map((n) => `--color-person-${n}`),
  ...AREAS.flatMap((a) => [`--color-area-${a.id}`, `--color-area-${a.id}-ink`]),
]

const fixed = [
  '--color-paper',
  '--color-page',
  '--color-page-line',
  '--ease',
  '--dur-micro',
  '--dur-short',
  '--shadow',
  ...PERSONS.flatMap((n) => [`--color-person-${n}-deep`, `--color-person-${n}-lite`]),
]

describe('tokens.css', () => {
  test('every person, status and area token is defined in light and in dark', () => {
    const missing = themed.filter((name) => !light(name) || !darkBlock.get(name))
    expect(missing).toEqual([])
    const drifted = themed.filter((name) => systemDark.get(name) !== darkBlock.get(name))
    expect(drifted).toEqual([]) // the system-dark block repeats the dark block
    expect(fixed.filter((name) => !light(name))).toEqual([])
  })

  test('person colours match the spec', () => {
    expect(light('--color-person-1')).toBe('#3E3EB3')
    expect(light('--color-person-2')).toBe('#873041')
    expect(light('--color-person-3')).toBe('#067971')
    expect(light('--color-person-4')).toBe('#7D6622')
    expect(light('--color-person-5')).toBe('#7D2A79')
    expect(light('--color-person-6')).toBe('#7D68A2')
    expect(dark('--color-person-1')).toBe('#B4B0E8')
    expect(dark('--color-person-2')).toBe('#FB9892')
    expect(dark('--color-person-3')).toBe('#31A5A4')
    expect(dark('--color-person-4')).toBe('#B0A11B')
    expect(dark('--color-person-1-deep')).toBe('#3E3EB3') // pins stay deep on paper
  })

  test('the lite colours are the dark-mode person colours, the same in both themes', () => {
    for (const n of PERSONS) {
      expect(light(`--color-person-${n}-lite`)).toBe(dark(`--color-person-${n}`))
      expect(dark(`--color-person-${n}-lite`)).toBe(light(`--color-person-${n}-lite`))
      expect(light(`--color-person-${n}-deep`)).toBe(light(`--color-person-${n}`))
    }
  })

  test('motion and shape follow the system', () => {
    expect(light('--dur-micro')).toBe('160ms')
    expect(light('--dur-short')).toBe('240ms')
    expect(light('--ease')).toBe('cubic-bezier(0.16, 1, 0.3, 1)')
    expect(light('--radius-control')).toBe('6px')
    expect(light('--radius-panel')).toBe('10px')
    expect(light('--radius-round')).toBe('50%')
  })

  test('--radius-mark is 2px in both themes', () => {
    expect(light('--radius-mark')).toBe('2px')
    expect(dark('--radius-mark')).toBe('2px')
    expect(darkBlock.has('--radius-mark')).toBe(false)
    expect(systemDark.has('--radius-mark')).toBe(false)
  })

  test('the window is 248 px of sidebar and a 52 px toolbar, with rows on a 28 px grid', () => {
    expect(light('--sidebar-width')).toBe('15.5rem')
    expect(light('--toolbar-height')).toBe('3.25rem')
    expect(light('--toolbar-bottom')).toBe('calc(var(--toolbar-height) + var(--space-2))')
    expect(light('--row-height')).toBe('1.75rem')
    expect(light('--row-height-sub')).toBe('1.625rem')
    expect(light('--count-width')).toBe('1.75rem')
    expect(light('--lead-width')).toBe('1.25rem')
    expect(light('--stagger')).toBe('40ms')
    expect(light('--action-slot-done')).toBe('4.75rem')
    expect(light('--action-slot-snooze')).toBe('4.625rem')
    expect(light('--action-slot-calendar')).toBe('8rem')
    expect(light('--color-scrim')).toBeDefined()
  })

  test('the palette is 620 px wide, 96 px down, and opens in 280 ms with rows 24 ms apart', () => {
    expect(light('--palette-width')).toBe('38.75rem')
    expect(light('--palette-top')).toBe('6rem')
    expect(light('--dur-palette')).toBe('280ms')
    expect(light('--dur-palette-out')).toBe('180ms')
    expect(light('--palette-row-delay')).toBe('60ms')
    expect(light('--palette-row-stagger')).toBe('24ms')
    expect(light('--shadow-palette')).toContain('0 24px 60px')
  })

  test('Home sizes: a 304 px band, 232 px columns, a 0.32 fade, and a quieter photo in dark', () => {
    expect(light('--band-height')).toBe('19rem')
    expect(light('--column-min')).toBe('14.5rem')
    expect(light('--text-hello')).toBe('2.75rem')
    expect(light('--opacity-dim')).toBe('0.32')
    expect(light('--band-opacity')).toBe('0.85')
    expect(dark('--band-opacity')).toBe('0.75')
    // The swipe, the stamp and the line a ticket leaves behind.
    expect(light('--fling-distance')).toBe('27.5rem')
    expect(light('--fling-turn')).toBe('8deg')
    expect(light('--stamp-turn')).toBe('-8deg')
    expect(light('--stamp-scale')).toBe('1.5')
    expect(light('--tracking-stamp')).toBe('0.08em')
    expect(light('--line-min-height')).toBe('5.75rem')
    for (const name of ['--preview-height', '--thumb-height', '--size-chip', '--bar-height'])
      expect(light(name)).toBeDefined()
  })

  test('the window tokens added with the Finder shell keep their values', () => {
    expect(light('--search-width')).toBe('18.75rem')
    expect(light('--control-compact')).toBe('2rem')
    expect(light('--icon-row')).toBe('1rem')
    expect(light('--icon-tile')).toBe('0.75rem')
    expect(light('--icon-chevron')).toBe('0.75rem')
    expect(light('--stroke-tree')).toBe('1.5px')
    expect(light('--tree-offset')).toBe('1.0625rem')
  })

  test('the sizes, lines and fades the redesign added keep their values', () => {
    expect(light('--size-section')).toBe('1.5rem')
    expect(light('--line-tight')).toBe('1')
    expect(light('--stamp-text-max')).toBe('60%')
    expect(light('--page-line-short')).toBe('60%')
    expect(light('--opacity-grow')).toBe('0.4')
    expect(light('--opacity-disabled')).toBe('0.55')
  })

  test('the focus ring on the page image is fixed, the same in both themes', () => {
    expect(light('--color-focus-on-page')).toBe('#2B6553')
    expect(dark('--color-focus-on-page')).toBe(light('--color-focus-on-page'))
    expect(darkBlock.has('--color-focus-on-page')).toBe(false)
    expect(light('--color-focus-on-page')).toBe(light('--color-focus')) // the light focus colour
  })

  test('state colours are named: hover and press lighten in dark, selected is the soft brand', () => {
    expect(light('--color-hover')).toBe('rgb(23 32 28 / 0.05)')
    expect(light('--color-press')).toBe('rgb(23 32 28 / 0.1)')
    expect(dark('--color-hover')).toBe('rgb(255 255 255 / 0.05)')
    expect(dark('--color-press')).toBe('rgb(255 255 255 / 0.11)')
    expect(light('--color-selected')).toBe('var(--color-brand-soft)')
    expect(darkBlock.has('--color-selected')).toBe(false) // soft brand already differs by theme
    expect(light('--shadow-hover')).toBe('0 0 0 1px var(--color-line-strong)')
  })

  test('in dark mode the palette has no drop shadow, only its edge', () => {
    expect(dark('--shadow-palette')).toBe('0 0 0 1px var(--color-border)')
    expect(systemDark.get('--shadow-palette')).toBe(dark('--shadow-palette'))
    expect(light('--shadow-palette')).toContain('0 24px 60px')
  })

  test('the two dark blocks hold the same values', () => {
    expect([...systemDark.entries()].sort()).toEqual([...darkBlock.entries()].sort())
  })

  test('the type scale is 12, 13, 14, 15, 17, 22 and 30 px, each with a line height', () => {
    const scale: [string, string, string][] = [
      ['cap', '0.75rem', '1.4'],
      ['sm', '0.8125rem', '1.4'],
      ['body', '0.875rem', '1.5'],
      ['md', '0.9375rem', '1.4'],
      ['lg', '1.0625rem', '1.3'],
      ['xl', '1.375rem', '1.25'],
      ['xxl', '1.875rem', '1.1'],
    ]
    for (const [name, size, line] of scale) {
      expect(light(`--text-${name}`)).toBe(size)
      expect(light(`--text-${name}-line`)).toBe(line)
    }
    expect(light('--text-field')).toBe('1rem')
    expect(light('--weight-count')).toBe('700')
    // The old names point at the new sizes.
    expect(light('--text-caption')).toBe('var(--text-sm)')
    expect(light('--text-heading')).toBe('var(--text-lg)')
    // Page titles and Home's day name are sharper than the scale's 22 and 30 px (glass design).
    expect(light('--text-title')).toBe('2.125rem')
    expect(light('--text-title-line')).toBe('1.15')
    expect(light('--text-hello-line')).toBe('1.1')
    expect(light('--tracking-title')).toBe('-0.025em')
    expect(light('--tracking-hello')).toBe('-0.03em')
    expect(light('--weight-title')).toBe('var(--weight-strong)')
    expect(light('--weight-strong')).toBe('600')
    expect(light('--text-answer')).toBe('var(--text-xxl)')
  })

  test('the body is 16 px on a phone, and every text field is at least 16 px there', () => {
    expect(css).toMatch(/@media \(max-width: 47\.5rem\)[^{]* \{\s*:root \{\s*--text-body: 1rem;/)
    const phone = block('@media (max-width: 47.5rem), (pointer: coarse) and (max-height: 32rem) {')
    expect(phone.get('--text-title')).toBe('1.75rem')
    expect(phone.get('--text-hello')).toBe('2.25rem')
    expect(phone.get('--toolbar-bottom')).toBe('0px')
    const base = readFileSync(join(import.meta.dirname, 'base.css'), 'utf8')
    expect(base).toMatch(
      /@media \(max-width: 47\.5rem\)[^{]* \{\s*input:not\(\[type='checkbox'\]\)[^{]*textarea \{\s*font-size: var\(--text-field\)/,
    )
  })

  test('the wordmark face, the switch icon and the press keep their values', () => {
    expect(light('--font-serif')).toBe("ui-serif, 'New York', Georgia, serif")
    expect(light('--tracking-wordmark')).toBe('-0.005em')
    expect(light('--icon-switch')).toBe('1.125rem')
    expect(light('--stroke-icon')).toBe('2')
    expect(light('--press-scale')).toBe('0.94')
  })

  test('the scrim is a veil in light and a darker one in dark, so it reads over #121614', () => {
    expect(light('--color-scrim')).toBe('rgb(23 32 28 / 0.4)')
    expect(dark('--color-scrim')).toBe('rgb(0 0 0 / 0.6)')
    expect(systemDark.get('--color-scrim')).toBe(dark('--color-scrim'))
  })

  test('layers come from the z-index scale, in order', () => {
    const z = (name: string) => Number(light(name))
    expect(z('--z-under')).toBeLessThan(0)
    const scale = ['--z-raised', '--z-lift', '--z-sticky', '--z-toolbar']
    const values = scale.map(z)
    expect(values).toEqual([...values].sort((a, b) => a - b))
    expect(z('--z-skip')).toBeGreaterThan(z('--z-toolbar'))
    expect(z('--z-palette-scrim')).toBeGreaterThan(z('--z-skip'))
    expect(z('--z-palette')).toBe(z('--z-palette-scrim') + 1)
  })

  test('no stylesheet sets a literal z-index, a raw font weight or a raw line height of 1', () => {
    const files = readdirSync(import.meta.dirname).filter(
      (name) => name.endsWith('.css') && name !== 'tokens.css',
    )
    const found: string[] = []
    for (const name of files) {
      const text = readFileSync(join(import.meta.dirname, name), 'utf8')
      for (const m of text.matchAll(/(z-index|font-weight|line-height):\s*(-?\d+)\s*;/g))
        found.push(`${name}: ${m[0]}`)
      // Hover, press and selection are named tokens, not mixes built on the spot.
      for (const m of text.matchAll(
        /color-mix\(in oklch, var\(--color-(text|primary)\) (6|10|12)%/g,
      ))
        found.push(`${name}: ${m[0]}`)
      // A disabled control is faded by the token, so every one fades alike.
      for (const m of text.matchAll(/opacity:\s*0\.55\s*;/g)) found.push(`${name}: ${m[0]}`)
    }
    expect(found).toEqual([])
  })

  test('light neutrals match the approved design', () => {
    expect(light('--color-bg')).toBe('#F2F4F1')
    expect(light('--color-sidebar')).toBe('#EAEEE9')
    expect(light('--color-well')).toBe('#E8ECE7')
    expect(light('--color-raised')).toBe('#FFFFFF')
    expect(light('--color-border')).toBe('#D8DED7')
  })

  test('dark neutrals match the approved design', () => {
    expect(dark('--color-bg')).toBe('#0B0E0D')
    expect(dark('--color-sidebar')).toBe('#0F1211')
    expect(dark('--color-well')).toBe('#101413')
    expect(dark('--color-raised')).toBe('#151A18')
    expect(dark('--color-line-strong')).toBe('rgb(255 255 255 / 0.12)')
  })

  test('the glass tokens are defined in both themes, and the blur and band tokens once', () => {
    for (const name of [
      '--glass',
      '--glass-line',
      '--glass-field',
      '--band-filter',
      '--date-on-band',
      '--page-dim',
    ])
      expect(light(name)).toBeDefined()
    expect(dark('--glass')).toBe('rgb(18 23 21 / 0.55)')
    expect(dark('--band-filter')).toBe('brightness(0.45) saturate(0.9)')
    expect(light('--date-on-band')).toBe('var(--color-text-on-glass)')
    expect(dark('--date-on-band')).toBe('var(--color-text)')
    expect(light('--glass-dim')).toBe('brightness(1)')
    expect(dark('--glass-dim')).toBe('brightness(0.35)')
    expect(systemDark.get('--glass-dim')).toBe('brightness(0.35)')
    expect(light('--color-text-on-glass')).toBe('#3A4540')
    expect(dark('--color-text-on-glass')).toBe('var(--color-text-muted)')
    expect(systemDark.get('--color-text-on-glass')).toBe('var(--color-text-muted)')
    expect(systemDark.get('--band-filter')).toBe('brightness(0.45) saturate(0.9)')
    expect(systemDark.get('--date-on-band')).toBe('var(--color-text)')
    expect(dark('--page-dim')).toBe('brightness(0.82)')
    expect(light('--band-filter')).toBe('none')
    expect(light('--blur-toolbar')).toBe('18px')
    expect(light('--blur-summary')).toBe('24px')
    expect(light('--blur-colh')).toBe('16px')
    expect(light('--band-fade')).toBe('70%')
  })

  test('every text colour passes AA on every surface', () => {
    const luminance = (hex: string) => {
      const channel = (i: number) => {
        const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      }
      return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2)
    }
    const ratio = (a: string, b: string) => {
      for (const value of [a, b]) expect(value).toMatch(/^#[0-9a-f]{6}$/i)
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
      return (hi! + 0.05) / (lo! + 0.05)
    }
    const surfaces = ['--color-bg', '--color-sidebar', '--color-well', '--color-raised']
    const texts = ['--color-text', '--color-text-muted', '--color-text-faint']
    const failures: string[] = []
    for (const [theme, get] of [
      ['light', light],
      ['dark', dark],
    ] as const)
      for (const t of texts)
        for (const s of surfaces)
          if (ratio(get(t)!, get(s)!) < 4.5) failures.push(`${theme} ${t} on ${s}`)
    expect(failures).toEqual([])
  })
})
