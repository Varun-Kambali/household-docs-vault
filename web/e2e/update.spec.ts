/// <reference lib="dom" />
// A real update at both phone presets: the app installs its service worker, a new build is
// deployed (the fixture server answers /sw.js with one more line for this browser), the page
// finds it and shows "Update ready", and nothing reloads until the person taps Reload.
import { expect, test } from './fixtures.ts'

test('the app installs its worker and the manifest is linked', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    'href',
    '/manifest.webmanifest',
  )
  const manifest = await (await page.request.get('/manifest.webmanifest')).json()
  expect(manifest).toMatchObject({ id: '/', name: 'Arca', display: 'standalone' })
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined))
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true)
})

test('a newer build shows Update ready, and only the tap reloads', async ({ page }) => {
  await page.goto('/')
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null), {
      timeout: 15_000,
    })
    .toBe(true)
  await expect(page.locator('.update-ready')).toHaveCount(0)

  // Mark this page: a reload would lose the mark.
  await page.evaluate(() => {
    ;(window as unknown as { marked: boolean }).marked = true
  })
  await page.request.post('/__sw/bump')
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration()
    await registration?.update()
  })
  const ready = page.locator('.update-ready')
  await expect(ready).toContainText('Update ready', { timeout: 15_000 })
  // It has not reloaded by itself.
  expect(await page.evaluate(() => (window as unknown as { marked?: boolean }).marked)).toBe(true)

  await Promise.all([
    page.waitForEvent('load'),
    ready.getByRole('button', { name: 'Reload' }).click(),
  ])
  await expect(page.locator('#main h1')).toBeVisible()
  expect(
    await page.evaluate(() => (window as unknown as { marked?: boolean }).marked),
  ).toBeUndefined()
  await expect(page.locator('.update-ready')).toHaveCount(0)
})
