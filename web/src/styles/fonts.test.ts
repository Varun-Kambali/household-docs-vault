/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(join(import.meta.dirname, 'fonts.css'), 'utf8')
// Prettier may wrap a long declaration, so compare with whitespace collapsed.
const blocks = (css.match(/@font-face\s*{[^}]*}/g) ?? []).map((b) => b.replace(/\s+/g, ' '))

describe('fonts.css', () => {
  it('declares Geist and Geist Mono from the packaged Latin files', () => {
    expect(blocks).toHaveLength(2)
    const sources: Record<string, string> = {
      Geist: '@fontsource-variable/geist/files/geist-latin-wght-normal.woff2',
      'Geist Mono': '@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2',
    }
    for (const [family, file] of Object.entries(sources)) {
      const block = blocks.find((b) => b.includes(`font-family: '${family}';`))
      expect(block).toBeDefined()
      expect(block).toContain(`src: url(${file}) format('woff2-variations')`)
      expect(block).toContain('font-weight: 100 900;')
      expect(block).toContain('font-style: normal;')
    }
  })

  it('never swaps fonts after first paint', () => {
    for (const block of blocks) expect(block).toContain('font-display: optional;')
  })

  it('carries no data URL', () => {
    expect(css).not.toContain('data:')
  })
})
