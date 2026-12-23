/// <reference lib="dom" />
// A paper with several pages, at both phone presets and on a wide window: one long scroll that says
// where the reader is, and zoom buttons that act on the page in front of them. The sample paper has
// one page, so its picture stands in for all three.
import type { Page } from '@playwright/test'

import { expect, test } from './fixtures.ts'

test.use({ serviceWorkers: 'block' })

async function threePages(page: Page): Promise<void> {
  await page.route('**/v1/documents/doc-photo', async (route) => {
    const doc = (await (await route.fetch()).json()) as Record<string, unknown>
    return route.fulfill({ json: { ...doc, page_count: 3 } })
  })
  await page.route('**/v1/documents/doc-photo/pages/*.png*', async (route) => {
    const url = route
      .request()
      .url()
      .replace(/pages\/\d+/, 'pages/0')
    return route.fulfill({ response: await route.fetch({ url }) })
  })
  await page.goto('/doc/doc-photo')
  await expect(page.getByRole('img', { name: 'Page 1 of 3' })).toBeVisible()
}

const frame = (page: Page, n: number) => page.getByTestId(`page-${n}`)
const read = (page: Page, n: number) =>
  frame(page, n).evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }))
const drawn = (page: Page, n: number) =>
  frame(page, n)
    .locator('img')
    .evaluate((e) => Math.round(e.getBoundingClientRect().width))

test('on a phone every page says its number, and zoom acts on the page above the buttons', async ({
  page,
}) => {
  await threePages(page)
  for (const n of [1, 2, 3]) {
    await read(page, n)
    await expect(frame(page, n).locator('img')).toBeVisible()
    const caption = page.locator('.viewer-page-number', { hasText: `Page ${n} of 3` })
    await caption.scrollIntoViewIfNeeded()
    await expect(caption).toBeInViewport()
  }
  const panel = page.getByRole('complementary', { name: 'About this file' })
  await expect(panel.getByText('3 pages')).toBeVisible()
  const [first, last] = [await drawn(page, 1), await drawn(page, 3)]
  await panel.getByRole('button', { name: 'Zoom in' }).tap()
  await expect.poll(() => drawn(page, 3)).toBeGreaterThan(last * 1.2)
  expect(await drawn(page, 1)).toBe(first)
})

test('on a wide window the panel follows the scroll, and so do the arrow keys', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await threePages(page)
  const says = (words: string) => page.locator('.inspector').getByText(words, { exact: true })
  await expect(says('Page 1 of 3')).toBeVisible()
  await expect(page.locator('.viewer-page-number')).toHaveCount(0)
  await read(page, 3)
  await expect(says('Page 3 of 3')).toBeVisible()
  await page.keyboard.press('ArrowLeft')
  await expect(says('Page 2 of 3')).toBeVisible()
  await expect(frame(page, 2)).toBeInViewport({ ratio: 0.4 })
  await expect(page).toHaveURL(/page=2/)
})
