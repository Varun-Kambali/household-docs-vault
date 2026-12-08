/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from 'vitest'

import { MANIFEST, PRECACHE_GLOBS } from './pwa.ts'

const root = join(import.meta.dirname, '..', '..')
const tokens = readFileSync(join(root, 'src', 'styles', 'tokens.css'), 'utf8')
const indexHtml = readFileSync(join(root, 'index.html'), 'utf8')

// Every --color-bg in the file, in order: the light default, the system dark block, then the
// [data-theme='dark'] override.
function bgValues(): string[] {
  return [...tokens.matchAll(/--color-bg:\s*(#[0-9a-fA-F]{6})\s*;/g)].map((m) =>
    m[1]!.toLowerCase(),
  )
}

describe('the web app manifest', () => {
  test('id "/", name and short_name "Arca", start_url "/", display standalone, icons 192 512 and maskable, theme and background colours equal the token values', () => {
    expect(MANIFEST.id).toBe('/')
    expect(MANIFEST.name).toBe('Arca')
    expect(MANIFEST.short_name).toBe('Arca')
    expect(MANIFEST.start_url).toBe('/')
    expect(MANIFEST.scope).toBe('/')
    expect(MANIFEST.display).toBe('standalone')
    const [light] = bgValues()
    expect(light).toBeDefined()
    expect(MANIFEST.theme_color?.toLowerCase()).toBe(light)
    expect(MANIFEST.background_color?.toLowerCase()).toBe(light)
    const icons = MANIFEST.icons ?? []
    const has = (sizes: string, purpose: string) =>
      icons.some((i) => i.sizes === sizes && i.purpose === purpose && i.type === 'image/png')
    expect(has('192x192', 'any')).toBe(true)
    expect(has('512x512', 'any')).toBe(true)
    expect(has('512x512', 'maskable')).toBe(true)
  })

  test('there is no share_target: a tailnet-only page is a shortcut, not an installed app (D-049)', () => {
    expect('share_target' in MANIFEST).toBe(false)
  })

  test('every icon the manifest names is a committed file', () => {
    for (const icon of MANIFEST.icons ?? [])
      expect(() => readFileSync(join(root, 'public', icon.src.replace(/^\//, '')))).not.toThrow()
    readFileSync(join(root, 'public', 'icons', 'apple-touch-icon-180.png'))
  })

  test('index.html links the apple icon and has a theme-color per scheme', () => {
    const [light, dark] = bgValues()
    // The manifest link itself is injected by vite-plugin-pwa at build (update.spec checks it).
    expect(indexHtml).toContain('rel="apple-touch-icon"')
    expect(indexHtml).toContain('/icons/apple-touch-icon-180.png')
    expect(indexHtml).toMatch(
      new RegExp(`name="theme-color"[^>]*content="${light}"[^>]*prefers-color-scheme: light`, 'i'),
    )
    expect(indexHtml).toMatch(
      new RegExp(`name="theme-color"[^>]*content="${dark}"[^>]*prefers-color-scheme: dark`, 'i'),
    )
  })
})

describe('what the service worker keeps', () => {
  test('the precache list has no /v1 entry and sw.ts never caches /v1', () => {
    for (const glob of PRECACHE_GLOBS) {
      expect(glob).not.toMatch(/v1|healthz/)
    }
    const source = readFileSync(join(root, 'src', 'sw.ts'), 'utf8')
    // The one place that decides what is kept is swPolicy.ts; sw.ts asks it for every request.
    expect(source).toContain("from './swPolicy.ts'")
    expect(source).not.toMatch(/['"`]\/v1/)
  })
})
