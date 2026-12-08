/// <reference lib="dom" />
// The Mac-away line at both phone presets: the phone cannot reach the Mac, the Mac is on but Arca
// is stopped, the phone itself is offline. Each clears when the cause does. The probe runs at
// start, on `online`, when the page comes back to the front, and on Try again.
import { FIXTURE_PORT } from './env.ts'
import { expect, test } from './fixtures.ts'

// Playwright's routes cannot see a request that goes through a page's service worker in WebKit, so
// these flows run without it. The worker never touches /healthz (swPolicy.ts), and update.spec.ts
// runs with it.
test.use({ serviceWorkers: 'block' })

// The line is for a phone, and a page on a loopback name is the Mac's own (macHost.ts), where it
// stays hidden. `phone.localhost` is not one of those names, yet every browser still sends it to
// this machine, so the fixture server answers it as it answers 127.0.0.1.
test.use({ baseURL: `http://phone.localhost:${FIXTURE_PORT}` })

const line = (page: import('@playwright/test').Page) => page.locator('.mac-away')

test('a Mac that does not answer shows the Mac-away line, and Try again clears it when it is back', async ({
  page,
  macAway,
  macBack,
}) => {
  await page.goto('/')
  await expect(page.locator('#main h1')).toBeVisible()
  await expect(line(page)).toHaveCount(0)
  await macAway(page)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(line(page)).toContainText('The Mac is asleep or out of reach')
  await expect(line(page)).toContainText('still in Drive')
  await macBack(page)
  await line(page).getByRole('button', { name: 'Try again' }).click()
  await expect(line(page)).toHaveCount(0)
})

test('a Mac that is on with Arca stopped says so', async ({ page, appStopped, macBack }) => {
  await page.goto('/')
  await expect(page.locator('#main h1')).toBeVisible()
  await appStopped(page)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(line(page)).toContainText('Arca is not running')
  await macBack(page)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(line(page)).toHaveCount(0)
})

test('a phone with no network says so, and the app is still on screen', async ({
  page,
  context,
  phoneOffline,
}) => {
  await page.goto('/')
  await expect(page.locator('#main h1')).toBeVisible()
  await phoneOffline(context)
  await expect(line(page)).toContainText('This phone has no connection')
  await expect(page.locator('#main h1')).toBeVisible()
  await context.setOffline(false)
  await expect(line(page)).toHaveCount(0)
})

test('the line fits the phone with no sideways scroll', async ({ page, macAway }) => {
  await page.goto('/')
  await macAway(page)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(line(page)).toBeVisible()
  const fits = await page.evaluate(() => {
    const main = document.querySelector('.window-main')!
    return main.scrollWidth <= main.clientWidth
  })
  expect(fits).toBe(true)
})
