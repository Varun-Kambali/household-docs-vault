// Draws the app icons (public/icons/*.png) from the three SVG sources in icons-src/, with the
// Chromium that Playwright already installed (`npx playwright install --only-shell chromium`).
// Run it by hand (`node scripts/make-icons.ts`) when a source changes, and commit the PNGs: the
// build does not draw them, so it needs no browser. The "any" icons keep transparent corners; the
// maskable and iPhone icons are opaque and full-bleed.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { chromium } from '@playwright/test'

const root = path.resolve(import.meta.dirname, '..')
const OUT = path.join(root, 'public', 'icons')

const ICONS: { source: string; file: string; size: number; transparent: boolean }[] = [
  { source: 'icon-any.svg', file: 'icon-192.png', size: 192, transparent: true },
  { source: 'icon-any.svg', file: 'icon-512.png', size: 512, transparent: true },
  { source: 'icon-maskable.svg', file: 'icon-maskable-512.png', size: 512, transparent: false },
  { source: 'icon-apple.svg', file: 'apple-touch-icon-180.png', size: 180, transparent: false },
]

await mkdir(OUT, { recursive: true })
const browser = await chromium.launch()
try {
  for (const { source, file, size, transparent } of ICONS) {
    const svg = await readFile(path.join(root, 'icons-src', source), 'utf8')
    const page = await browser.newPage({ viewport: { width: size, height: size } })
    await page.setContent(
      `<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
    )
    const png = await page.screenshot({ omitBackground: transparent, type: 'png' })
    await writeFile(path.join(OUT, file), png)
    await page.close()
    console.log(`${file} ${size}x${size}`)
  }
} finally {
  await browser.close()
}
