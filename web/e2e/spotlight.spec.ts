/// <reference lib="dom" />
// The Home spotlight answers a mouse pointer only. A tap on a person in the Menu sheet, on Home
// in the bar or on a count in the summary never fades a ticket, and nothing stays faded after it.
import type { Page } from '@playwright/test'

import { expect, test } from './fixtures.ts'

test.use({ serviceWorkers: 'block' })

const faded = (page: Page) => page.locator('.home [data-dim]')

test('a tap on a person in the Menu, then Home, leaves every ticket normal', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#main h1')).toBeVisible()
  await expect(page.locator('.home .tk').first()).toBeVisible()
  const bar = page.getByRole('navigation', { name: 'Main' })
  await bar.getByRole('button', { name: 'Menu' }).tap()
  const sheet = page.locator('dialog.sheet[open]')
  await sheet
    .getByRole('link', { name: /^Kavita/ })
    .first()
    .tap()
  await expect(page).toHaveURL(/\/people\//)
  await bar.getByRole('link', { name: 'Home' }).tap()
  await expect(page.locator('.home .tk').first()).toBeVisible()
  await page.waitForTimeout(1500)
  await expect(faded(page)).toHaveCount(0)
})

test('a tap on a summary count leaves every ticket normal', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.home .tk').first()).toBeVisible()
  await page
    .locator('.home')
    .getByRole('button', { name: /due soon/ })
    .first()
    .tap()
  await page.waitForTimeout(1500)
  await expect(faded(page)).toHaveCount(0)
})

test('a tap on a person in the Menu fades nothing while it is down or after', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.home .tk').first()).toBeVisible()
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Menu' }).tap()
  const row = page
    .locator('dialog.sheet')
    .getByRole('link', { name: /^Kavita/ })
    .first()
  await row.dispatchEvent('pointerover', { pointerType: 'touch', bubbles: true })
  await expect(faded(page)).toHaveCount(0)
})
