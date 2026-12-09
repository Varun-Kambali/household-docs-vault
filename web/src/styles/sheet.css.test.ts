/// <reference types="node" />
// Shared sheet, tag and status-mark foundations (Task 70b-1). Every value comes from tokens.css,
// and the sheet selectors exclude <dialog> so phone.css's bottom modal sheet keeps its own styles.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'

const read = (file: string) =>
  readFileSync(join(import.meta.dirname, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

describe('sheet.css', () => {
  test('sheet styles use tokens only', () => {
    const css = read('sheet.css')
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i)
    expect(css).not.toMatch(/\b(?:rgb|rgba|hsl|hsla|oklch)\s*\(/i)
    const pxValues = [...css.matchAll(/(?<![\w-])\d*\.?\d+px\b/g)].map((m) => m[0])
    expect(pxValues.filter((value) => value !== '1px')).toEqual([])
    expect(css).not.toMatch(/(?<![\w-])\d*\.?\d+(?:rem|em|ms)\b/)
  })

  test('defines sheet, heading row, icon tile, rows, tag and status mark using the design tokens', () => {
    const css = read('sheet.css')
    expect(css).toContain('.sheet:not(dialog)')
    expect(css).toContain('.sheet:not(dialog) > .sheet-head')
    expect(css).toContain('.sheet-tile')
    expect(css).toContain('.sheet-rows')
    expect(css).toContain('.tag')
    expect(css).toContain('.mark-status')
    expect(css).toContain('var(--radius-panel)')
    expect(css).toContain('var(--radius-control)')
    expect(css).toContain('var(--radius-mark)')
    expect(css).toContain('var(--shadow)')
    expect(css).toContain('var(--size-sheet-tile)')
    expect(css).toContain('var(--size-key)')
    for (const status of ['answer', 'due', 'expired', 'missing', 'done']) {
      expect(css).toContain(`var(--color-${status}-soft)`)
      expect(css).toContain(`var(--color-${status}-ink)`)
      expect(css).toContain(`var(--color-${status})`)
    }
  })

  test('is imported after app.css and before phone.css in main.tsx', () => {
    const main = readFileSync(join(import.meta.dirname, '..', 'main.tsx'), 'utf8')
    const appAt = main.indexOf("import './styles/app.css'")
    const sheetAt = main.indexOf("import './styles/sheet.css'")
    const phoneAt = main.indexOf("import './styles/phone.css'")
    expect(appAt).toBeGreaterThan(-1)
    expect(sheetAt).toBeGreaterThan(appAt)
    expect(phoneAt).toBeGreaterThan(sheetAt)
  })
})

test('.button-danger uses the quiet danger look (expired soft fill and ink, normal border)', () => {
  const app = read('app.css')
  const rule = /\.button-danger\s*\{([^}]*)\}/.exec(app)
  expect(rule).not.toBeNull()
  expect(rule![1]).toContain('background: var(--color-expired-soft)')
  expect(rule![1]).toContain('color: var(--color-expired-ink)')
  expect(rule![1]).not.toContain('border-color')
})
