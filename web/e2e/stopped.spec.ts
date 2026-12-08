/// <reference lib="dom" />
// A cold open of the installed app while the Mac is on and Arca is stopped. `tailscale serve`
// answers the page load itself with a fast 502; the service worker must open the kept copy of the
// app instead, so the app starts and says "Arca is not running". The fixture server answers 502
// for this browser (POST /__sw/stop), so this runs with the worker on, at both phone presets.
import { FIXTURE_PORT } from './env.ts'
import { expect, test } from './fixtures.ts'

test.use({ baseURL: `http://phone.localhost:${FIXTURE_PORT}` })

test('a cold open with Arca stopped shows the app and says so, not a Bad Gateway page', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('#main h1')).toBeVisible()
  // The worker has kept the shell and is in charge of the page.
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null), {
      timeout: 15_000,
    })
    .toBe(true)
  await expect
    .poll(() =>
      page.evaluate(async () => (await caches.keys()).some((k) => k.startsWith('arca-shell-'))),
    )
    .toBe(true)

  await page.request.post('/__sw/stop')
  await page.reload()
  await expect(page.locator('#main h1')).toBeVisible()
  await expect(page.locator('.mac-away')).toContainText('Arca is not running')

  await page.request.post('/__sw/start')
  await page.locator('.mac-away').getByRole('button', { name: 'Try again' }).click()
  await expect(page.locator('.mac-away')).toHaveCount(0)
})
