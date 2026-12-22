/// <reference lib="dom" />
/// <reference lib="webworker" />
// Tapping a reminder's notification while the app is open: the service worker asks the open app
// to show Coming up, so a page picked on Add is still there. Only Chromium lets a test reach the
// service worker; on the iPhone the same code runs, and its tap is on the real-phone list.
import { expect, test } from './fixtures.ts'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01])

test('a tapped reminder opens Coming up without losing the picked page', async ({
  page,
  context,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'galaxy-s24', 'only Chromium exposes the service worker')
  await page.goto('/add')
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null), {
      timeout: 15_000,
    })
    .toBe(true)
  await page
    .locator('input[type="file"][accept="image/*,.heic,.heif"]')
    .setInputFiles([{ name: 'picked.jpg', mimeType: 'image/jpeg', buffer: JPEG }])
  await expect(page.getByText('1 page, one paper')).toBeVisible()
  // Mark this page: a reload would lose the mark.
  await page.evaluate(() => {
    ;(window as unknown as { marked: boolean }).marked = true
  })

  const worker = context.serviceWorkers()[0]!
  await worker.evaluate(() => {
    // A worker may bring a window to the front only after a person's own tap, and a headless
    // browser shows no notifications, so the tap is an event with the two parts sw.ts uses.
    WindowClient.prototype.focus = function (this: WindowClient) {
      return Promise.resolve(this)
    }
    const tap = Object.assign(new Event('notificationclick'), {
      notification: { close: () => undefined },
      waitUntil: () => undefined,
    })
    self.dispatchEvent(tap)
  })

  await expect(page).toHaveURL(/\/coming-up$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Coming up' })).toBeVisible()
  // Past the second the worker waits for an answer before it reloads the page instead.
  await page.waitForTimeout(1500)
  expect(await page.evaluate(() => (window as unknown as { marked?: boolean }).marked)).toBe(true)
  await page.goBack()
  await expect(page.getByText('1 page, one paper')).toBeVisible()
})
