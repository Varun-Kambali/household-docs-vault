/// <reference lib="dom" />
import { expect, test } from './fixtures.ts'

test('Home loads at the phone preset with no sideways scroll', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#root')).not.toBeEmpty()
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
  expect(fits).toBe(true)
})

test('the macAway fixture makes /healthz fail', async ({ page, macAway }) => {
  await page.goto('/')
  await macAway(page)
  const failed = await page.evaluate(() =>
    fetch('/healthz').then(
      () => false,
      () => true,
    ),
  )
  expect(failed).toBe(true)
})
