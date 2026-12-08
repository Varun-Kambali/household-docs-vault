/// <reference lib="dom" />
import { expect, test } from './fixtures.ts'

// These check the page and the fixture's routes, not the worker: a worker that takes over the page
// mid-test would send /healthz past Playwright's routes and make the second test flaky.
test.use({ serviceWorkers: 'block' })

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
