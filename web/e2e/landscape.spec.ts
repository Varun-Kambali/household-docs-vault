/// <reference lib="dom" />
// A phone on its side keeps the phone layout (Ruling R47): a touch screen with little height is
// still a phone. The Mac layout needs a wide window with a pointer, or at least a tall one.
import type { Page } from '@playwright/test'

import { expect, test } from './fixtures.ts'

test.use({ serviceWorkers: 'block' })

// Wider than the phone width rule (760 px) and low: a Galaxy S24 and a full-screen iPhone on their sides.
const SIDES = [
  { width: 780, height: 360 },
  { width: 852, height: 393 },
]

for (const side of SIDES) {
  test(`a phone on its side (${side.width} x ${side.height}) has the bottom bar and no sidebar`, async ({
    page,
  }) => {
    await page.goto('/')
    await page.setViewportSize(side)
    await sideChecks(page, side.width)
  })
}

async function sideChecks(page: Page, width: number): Promise<void> {
  await expect(page.locator('#main h1')).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Vault' })).toBeHidden()
  const main = await page.locator('.window-main').boundingBox()
  expect(main!.x).toBe(0)
  expect(Math.round(main!.width)).toBe(width)
}

test('the Menu is still a sheet on its side', async ({ page }) => {
  await page.goto('/')
  await page.setViewportSize(SIDES[0]!)
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Menu' }).click()
  await expect(page.locator('dialog.sheet[open]')).toBeVisible()
  const sheet = await page.locator('dialog.sheet[open]').boundingBox()
  expect(sheet!.height).toBeLessThanOrEqual(page.viewportSize()!.height)
})
