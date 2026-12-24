/// <reference lib="dom" />
// A paper shared to Arca from another app. Android sends the files as a form post that loads a
// page, so the tests post the same form. The service worker answers it, and only Chromium lets a
// test wait for one; Safari has no way to share to a web app. The Share sheet itself is on the
// real-phone list.
import type { Page } from '@playwright/test'

import { DEV_APP_PORT, FIXTURE_PORT } from './env.ts'
import { expect, test } from './fixtures.ts'

test.skip(({ browserName }) => browserName !== 'chromium', 'an iPhone cannot share to a web app')
// Not a loopback name, so that this is a phone and a paper can be held (see reach.spec.ts).
test.use({ baseURL: `http://phone.localhost:${FIXTURE_PORT}` })

type Shared = { name: string; type: string; size?: number }

const photo = (name: string): Shared => ({ name, type: 'image/jpeg' })
const DEVICE = {
  id: 'd-1',
  name: 'Android phone',
  platform: 'android',
  last_used: '2026-12-09T09:00:00Z',
  this_device: true,
  person: 'p1', // it has said whose it is, so nothing asks (whose.spec.ts has the question)
}

async function ready(page: Page): Promise<void> {
  await page.goto('/')
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null), {
      timeout: 15_000,
    })
    .toBe(true)
}

// What Android does with the files a person shares: a form of its own, sent as a page load.
async function share(page: Page, files: Shared[]): Promise<void> {
  await Promise.all([
    page.waitForEvent('load'),
    page.evaluate((shared) => {
      const data = new DataTransfer()
      for (const { name, type, size } of shared)
        data.items.add(new File([new Uint8Array(size ?? 64).fill(1)], name, { type }))
      const input = document.createElement('input')
      input.type = 'file'
      input.name = 'papers'
      input.multiple = true
      input.files = data.files
      const form = document.createElement('form')
      form.method = 'POST'
      form.action = '/share'
      form.enctype = 'multipart/form-data'
      form.append(input)
      document.body.append(form)
      form.submit()
    }, files),
  ])
}

const keptCount = (page: Page): Promise<number> =>
  page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('arca-shared')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const count = open.result.transaction('files').objectStore('files').count()
          count.onsuccess = () => {
            open.result.close()
            resolve(count.result)
          }
        }
      }),
  )

test('a shared photo waits on Add, and is sent by a tap like any other', async ({
  page,
}, testInfo) => {
  const name = `shared-${testInfo.project.name}.jpg`
  await ready(page)
  await share(page, [photo(name)])
  await expect(page).toHaveURL(/\/add$/)
  await expect(page.getByText('1 page, one paper')).toBeVisible()

  // Loading the page again neither shares it twice nor loses it.
  await page.reload()
  await expect(page.getByText('1 page, one paper')).toBeVisible()

  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.locator('.paper-row', { hasText: name })).toContainText('Filed in', {
    timeout: 10_000,
  })
  await expect(page.locator('.add-tray')).toHaveCount(0)
  await expect.poll(() => keptCount(page)).toBe(0)
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Add' })).toBeVisible()
  await expect(page.locator('.add-tray')).toHaveCount(0)
})

test('five photos and a PDF in one share, then another share before Send', async ({ page }) => {
  await ready(page)
  const five = [1, 2, 3, 4, 5].map((n) => photo(`page-${n}.jpg`))
  await share(page, five)
  await expect(page.getByText('5 pages, one paper')).toBeVisible()

  // The second share replaces the open page: nothing of the first one may be lost with it.
  await share(page, [{ name: 'bill.pdf', type: 'application/pdf' }])
  await expect(page.getByText('2 papers')).toBeVisible()
  await expect(page.getByRole('list', { name: 'Chosen pages' }).getByRole('listitem')).toHaveCount(
    6,
  )

  // A page taken out is not offered again.
  await page.getByRole('button', { name: /^Remove page-1\.jpg/ }).click()
  await expect.poll(() => keptCount(page)).toBe(5)
  await page.reload()
  await expect(page.getByRole('list', { name: 'Chosen pages' }).getByRole('listitem')).toHaveCount(
    5,
  )
})

test('two photos shared one after the other are two papers', async ({ page }) => {
  await ready(page)
  await share(page, [photo('ravi-bill.jpg')])
  await expect(page.getByText('1 page, one paper')).toBeVisible()
  await share(page, [photo('kavita-1.jpg'), photo('kavita-2.jpg')])
  await expect(page.getByText('2 papers: 1 page, 2 pages')).toBeVisible()
})

test('a file over the limit is refused by its name, and the rest arrive', async ({ page }) => {
  await ready(page)
  await share(page, [
    { name: 'huge.pdf', type: 'application/pdf', size: 26 * 1024 * 1024 },
    photo('fine.jpg'),
  ])
  await expect(page.getByText('1 page, one paper')).toBeVisible()
  const refusal = page.getByRole('alert').filter({ hasText: 'huge.pdf' })
  await expect(refusal).toContainText('That file is too large. Files can be up to 25 MB.')
})

test('a share whose files did not come with it, or came empty, says so', async ({ page }) => {
  await ready(page)
  await share(page, [])
  await expect(page).toHaveURL(/\/add$/)
  await expect(page.getByRole('alert').filter({ hasText: 'Shared paper' })).toBeVisible()
  await share(page, [{ ...photo('in-the-cloud.jpg'), size: 0 }])
  const refusal = page.getByRole('alert').filter({ hasText: 'in-the-cloud.jpg' })
  await expect(refusal).toContainText('That file is empty.')
  await expect(page.locator('.add-tray')).toHaveCount(0)
})

test('shared with the network gone: the paper waits on this phone', async ({
  page,
  context,
  phoneOffline,
}, testInfo) => {
  const name = `offline-${testInfo.project.name}.jpg`
  await ready(page)
  await phoneOffline(context)
  await share(page, [photo(name)])
  await expect(page.getByText('1 page, one paper')).toBeVisible()
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.locator('.paper-row', { hasText: name })).toContainText('Waiting on this phone')
})

test('shared while signed out: the paper is on Add after signing in', async ({ page }) => {
  await ready(page)
  let signedIn = false
  await page.route('**/v1/**', (route) => {
    const request = route.request()
    const session = new URL(request.url()).pathname === '/v1/session'
    if (session && request.method() === 'POST') {
      signedIn = true
      return route.fulfill({ status: 200, json: { device: DEVICE } })
    }
    if (!signedIn) return route.fulfill({ status: 401, json: { detail: 'Sign in to use Arca.' } })
    if (session) return route.fulfill({ status: 200, json: { kind: 'tailnet', device: DEVICE } })
    return route.fallback()
  })
  await share(page, [photo('signed-out.jpg')])
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
  await expect(page.getByText('1 page, one paper')).toHaveCount(0)
  await page.getByLabel('Household password').fill('any words')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByText('1 page, one paper')).toBeVisible()
})

test.describe('with no service worker', () => {
  test.use({ serviceWorkers: 'block', baseURL: `http://127.0.0.1:${DEV_APP_PORT}` })

  test('the real app answers the share, and Add says to share again', async ({ page }) => {
    await page.goto('/add')
    await share(page, [photo('early.jpg')])
    await expect(page).toHaveURL(/\/add$/)
    await expect(page.getByRole('alert').filter({ hasText: 'Shared paper' })).toContainText(
      'Arca was not ready for it. Share it again.',
    )
  })
})

test('a shared recording over 120 MB is refused with the way in, and nothing is held', async ({
  page,
}) => {
  await ready(page)
  await share(page, [{ name: 'long-visit.m4a', type: 'audio/mp4', size: 121 * 1024 * 1024 }])
  await expect(
    page.getByText(
      'Recordings from a phone can be up to 120 MB, about two hours. Put a longer one in the Inbox folder.',
    ),
  ).toBeVisible()
  await expect(page.locator('.add-tray')).toHaveCount(0)
  await expect(page.locator('.paper-row', { hasText: 'long-visit' })).toHaveCount(0)
  await expect.poll(() => keptCount(page)).toBe(0)
})
