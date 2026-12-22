/// <reference lib="dom" />
/// <reference lib="webworker" />
// Tapping a reminder's notification while the app is open: the service worker asks the open app
// to show Coming up, so a page picked on Add is still there. Only Chromium lets a test reach the
// service worker; on the iPhone the same code runs, and its tap is on the real-phone list.
import type { Page } from '@playwright/test'

import { expect, test } from './fixtures.ts'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01])

// A test browser has no installed apps, so the page is told it is one the way an iPhone says it.
async function asInstalledApp(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { configurable: true, value: true })
  })
}

// How many windows have told the worker that they are the installed app.
async function knownAppWindows(): Promise<number> {
  return (await (await caches.open('arca-windows')).keys()).length
}

test('a tapped reminder opens Coming up without losing the picked page', async ({
  page,
  context,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'galaxy-s24', 'only Chromium exposes the service worker')
  await asInstalledApp(page)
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
  await expect.poll(() => worker.evaluate(knownAppWindows)).toBe(1)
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

test('a tapped reminder opens the installed app, not a browser tab left open', async ({
  page,
  context,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'galaxy-s24', 'only Chromium exposes the service worker')
  await page.goto('/')
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null), {
      timeout: 15_000,
    })
    .toBe(true)

  const worker = context.serviceWorkers()[0]!
  const did = await worker.evaluate(async () => {
    const seen: string[] = []
    WindowClient.prototype.focus = function (this: WindowClient) {
      seen.push('focus the tab')
      return Promise.resolve(this)
    }
    ;(self as unknown as ServiceWorkerGlobalScope).clients.openWindow = (url: string | URL) => {
      seen.push(`open ${String(url)}`)
      return Promise.resolve(null)
    }
    const work: Promise<unknown>[] = []
    self.dispatchEvent(
      Object.assign(new Event('notificationclick'), {
        notification: { close: () => undefined },
        waitUntil: (promise: Promise<unknown>) => void work.push(promise),
      }),
    )
    await Promise.all(work)
    return seen
  })

  expect(did).toEqual(['open /coming-up'])
  await expect(page).toHaveURL(/\/$/)
})
