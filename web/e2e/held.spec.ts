/// <reference lib="dom" />
// Held papers at both phone presets (scenarios 5, 6, 7, 10, 11, plus R17 and R53):
// holding on the phone while the Mac is away, reopening with the Mac still away, resuming
// after sign-in, idempotent resend with the same client_id, permanent 413 refusal, sign-out
// check (Send first / Discard / Cancel), and keeping held papers across an app update.
import { FIXTURE_PORT } from './env.ts'
import { expect, test } from './fixtures.ts'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01])
const DEVICE = {
  id: 'd-1',
  name: 'Android phone',
  platform: 'android',
  last_used: '2026-12-09T09:00:00Z',
  this_device: true,
  person: 'p1', // it has said whose it is, so nothing asks (whose.spec.ts has the question)
}

test.describe('held papers with Mac away and session changes', () => {
  // Reach lines are hidden on loopback hosts, and WebKit routes cannot see requests through a SW.
  test.use({ serviceWorkers: 'block', baseURL: `http://phone.localhost:${FIXTURE_PORT}` })

  test('papers held by the store before the bytes moved out are sent whole after the update', async ({
    page,
  }, testInfo) => {
    const tag = testInfo.project.name
    // Read in the page, at the call: WebKit does not show the harness a form's file contents.
    await page.addInitScript(() => {
      const sent: string[] = []
      Object.assign(window, { sentPages: sent })
      const real = window.fetch
      window.fetch = async (input, init) => {
        if (init?.body instanceof FormData) {
          for (const file of init.body.getAll('page') as File[]) sent.push(await file.text())
        }
        return real(input, init)
      }
    })
    // A page of the same origin that runs none of the app, to leave the store as it was.
    await page.goto('/healthz')
    await page.evaluate(
      (name) =>
        new Promise<void>((resolve, reject) => {
          const request = indexedDB.open('arca', 1)
          request.onupgradeneeded = () => {
            request.result.createObjectStore('held', { keyPath: 'clientId' })
          }
          request.onerror = () => reject(request.error)
          request.onsuccess = () => {
            const tx = request.result.transaction('held', 'readwrite')
            const bytes = (text: string) => new TextEncoder().encode(text).buffer
            tx.objectStore('held').put({
              v: 1,
              clientId: crypto.randomUUID(),
              pages: ['first', 'second'].map((which) => ({
                name: `${which}-${name}.jpg`,
                type: 'image/jpeg',
                bytes: bytes(`bytes of the ${which} page`),
              })),
              addedAt: 1,
              attempts: 0,
              lastError: null,
            })
            tx.oncomplete = () => {
              request.result.close()
              resolve()
            }
            tx.onerror = () => reject(tx.error)
          }
        }),
      tag,
    )

    await page.goto('/add')
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { sentPages: string[] }).sentPages))
      .toEqual(['bytes of the first page', 'bytes of the second page'])
    await expect(page.locator('.paper-row', { hasText: `first-${tag}.jpg` })).toContainText('Filed')
  })

  test('scenario 5 & R17: held while Mac is away, survives reopen with Mac away, sent once when Mac returns', async ({
    page,
    macAway,
    macBack,
  }, testInfo) => {
    const tag = testInfo.project.name
    await page.goto('/add')
    await expect(page.getByRole('heading', { level: 1, name: 'Add' })).toBeVisible()

    await macAway(page)
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(page.locator('.mac-away')).toContainText('The Mac is asleep or out of reach')

    const photos = page.locator('input[type="file"][accept="image/*,.heic,.heif"]')
    await photos.setInputFiles([{ name: `away-${tag}.jpg`, mimeType: 'image/jpeg', buffer: JPEG }])
    await page.getByRole('button', { name: 'Send' }).click()

    await expect(page.locator('.add-tray')).toHaveCount(0)
    await expect(page.locator('.paper-row', { hasText: `away-${tag}.jpg` })).toContainText(
      'Waiting on this phone',
    )
    await expect(page.locator('.mac-away')).toContainText('1 paper is waiting on this phone')
    await expect(page.getByRole('link', { name: 'Add, 1 paper waiting' })).toBeVisible()

    // The count sits beside the plus sign, never on it.
    const gap = await page.locator('.bar-count').evaluate((count) => {
      const lines = count.closest('.bar-icon')!.querySelectorAll('.ic path')
      const ends = Array.from(lines, (line) => line.getBoundingClientRect().right)
      const plus = Math.max(...ends)
      return count.getBoundingClientRect().left - plus
    })
    expect(gap).toBeGreaterThanOrEqual(1)

    // Reopen while the Mac is STILL away (R17: GET /v1/session failing is not signed-out).
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: 'Add' })).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toHaveCount(0)
    await expect(page.locator('.mac-away')).toContainText('1 paper is waiting on this phone')
    await expect(page.getByRole('link', { name: 'Add, 1 paper waiting' })).toBeVisible()
    await expect(page.locator('.paper-row', { hasText: `away-${tag}.jpg` })).toContainText(
      'Waiting on this phone',
    )

    // Pick and hold a second paper while Mac is still away.
    await photos.setInputFiles([{ name: `away2-${tag}.jpg`, mimeType: 'image/jpeg', buffer: JPEG }])
    await page.getByRole('button', { name: 'Send' }).click()
    await expect(page.locator('.mac-away')).toContainText('2 papers are waiting on this phone')
    await expect(page.getByRole('link', { name: 'Add, 2 papers waiting' })).toBeVisible()

    // Mac returns -> Try again triggers onGood -> both papers send once and file.
    await macBack(page)
    await page.locator('.mac-away').getByRole('button', { name: 'Try again' }).click()
    await expect(page.locator('.mac-away')).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Add', exact: true })).toBeVisible()

    const firstRow = page.locator('.paper-row', { hasText: `away-${tag}.jpg` })
    const secondRow = page.locator('.paper-row', { hasText: `away2-${tag}.jpg` })
    await expect(firstRow).toContainText('Filed in Kiran Rao / Insurance', { timeout: 10_000 })
    await expect(secondRow).toContainText('Filed in Kiran Rao / Insurance', { timeout: 10_000 })
    await expect(page.locator('.paper-row', { hasText: `away-${tag}.jpg` })).toHaveCount(1)
  })

  test('scenario 6 & R53: tray and mid-send paper survive sign-in in the same tab', async ({
    page,
  }, testInfo) => {
    const tag = testInfo.project.name
    let signedIn = true
    const postedIds: string[] = []

    await page.route('**/v1/**', async (route) => {
      const req = route.request()
      const { pathname } = new URL(req.url())
      if (req.method() === 'POST' && pathname === '/v1/session') {
        signedIn = true
        return route.fulfill({ status: 200, json: { device: DEVICE } })
      }
      if (pathname === '/v1/papers' && req.method() === 'POST') {
        const body = req.postDataBuffer()?.toString('utf8') ?? ''
        const match = /name="client_id"\r\n\r\n([^\r\n]+)/.exec(body)
        if (match) postedIds.push(match[1]!)
      }
      if (!signedIn) {
        return route.fulfill({ status: 401, json: { detail: 'Sign in to use Arca.' } })
      }
      if (pathname === '/v1/session' && req.method() === 'GET') {
        return route.fulfill({ status: 200, json: { kind: 'tailnet', device: DEVICE } })
      }
      return route.fallback()
    })

    await page.goto('/add')
    await expect(page.getByRole('heading', { level: 1, name: 'Add' })).toBeVisible()

    // R53(b): pick a photo into the tray, expire session, sign in -> tray stays intact.
    const photos = page.locator('input[type="file"][accept="image/*,.heic,.heif"]')
    await photos.setInputFiles([{ name: `tray-${tag}.jpg`, mimeType: 'image/jpeg', buffer: JPEG }])
    await expect(page.getByText('1 page, one paper')).toBeVisible()

    signedIn = false
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
    await page.getByLabel('Household password').fill('synthetic-household-password')
    await page.getByRole('button', { name: 'Sign in' }).click()

    await expect(page.getByRole('heading', { level: 1, name: 'Add' })).toBeVisible()
    await expect(page.getByText('1 page, one paper')).toBeVisible()
    await expect(page.getByRole('button', { name: `Remove tray-${tag}.jpg` })).toBeVisible()

    // R53(a) / Scenario 6: expire session right at Send -> held in IDB, resumes after sign-in.
    signedIn = false
    await page.getByRole('button', { name: 'Send' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()

    await page.getByLabel('Household password').fill('synthetic-household-password')
    await page.getByRole('button', { name: 'Sign in' }).click()

    await expect(page.getByRole('heading', { level: 1, name: 'Add' })).toBeVisible()
    const row = page.locator('.paper-row', { hasText: `tray-${tag}.jpg` })
    await expect(row).toContainText('Filed in Kiran Rao / Insurance', { timeout: 10_000 })
    expect(postedIds).toHaveLength(2)
    expect(postedIds[0]).toBe(postedIds[1])
  })

  test('Five papers held over three days; the session runs out; sign in; all five sent oldest first, none twice', async ({
    page,
    clock,
  }, testInfo) => {
    const tag = testInfo.project.name
    let away = false
    let signedIn = true
    const authorizedPosts: string[] = []
    const filed: {
      client_id: string
      item_id: number
      state: 'filed'
      title: string
      document_id: string
      where: string
      reason: null
    }[] = []

    await page.route('**/healthz', (route) =>
      away ? route.abort('connectionrefused') : route.fallback(),
    )
    await page.route('**/v1/**', async (route) => {
      const req = route.request()
      const { pathname } = new URL(req.url())
      if (away) return route.abort('connectionrefused')
      if (req.method() === 'POST' && pathname === '/v1/session') {
        signedIn = true
        return route.fulfill({ status: 200, json: { device: DEVICE } })
      }
      if (!signedIn) {
        return route.fulfill({ status: 401, json: { detail: 'Sign in to use Arca.' } })
      }
      if (pathname === '/v1/session' && req.method() === 'GET') {
        return route.fulfill({ status: 200, json: { kind: 'tailnet', device: DEVICE } })
      }
      if (pathname === '/v1/papers' && req.method() === 'POST') {
        const body = req.postDataBuffer()?.toString('utf8') ?? ''
        const idMatch = /name="client_id"\r\n\r\n([^\r\n]+)/.exec(body)
        const nameMatch = /filename="([^"]+)"/.exec(body)
        const clientId = idMatch?.[1] ?? ''
        const title = nameMatch?.[1] ?? 'paper.jpg'
        authorizedPosts.push(clientId)
        const existing = filed.find((p) => p.client_id === clientId)
        if (existing) return route.fulfill({ status: 200, json: existing })
        const created = {
          client_id: clientId,
          item_id: 500 + filed.length,
          state: 'filed' as const,
          title,
          document_id: 'doc-photo',
          where: 'Kiran Rao/Insurance',
          reason: null,
        }
        filed.unshift(created)
        return route.fulfill({ status: 201, json: created })
      }
      if (pathname === '/v1/papers/recent' && req.method() === 'GET') {
        return route.fulfill({ status: 200, json: filed })
      }
      return route.fallback()
    })

    await clock.setFixedTime(new Date('2026-12-06T09:00:00Z'))
    await page.goto('/add')
    await expect(page.getByRole('heading', { level: 1, name: 'Add' })).toBeVisible()

    // Mac goes away, then five papers are held across three calendar days.
    away = true
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(page.locator('.mac-away')).toBeVisible()

    const photos = page.locator('input[type="file"][accept="image/*,.heic,.heif"]')
    const schedule: [string, string][] = [
      ['2026-12-06T09:00:00Z', `day1a-${tag}.jpg`],
      ['2026-12-06T15:00:00Z', `day1b-${tag}.jpg`],
      ['2026-12-07T10:00:00Z', `day2a-${tag}.jpg`],
      ['2026-12-07T18:00:00Z', `day2b-${tag}.jpg`],
      ['2026-12-08T11:00:00Z', `day3-${tag}.jpg`],
    ]
    for (const [when, filename] of schedule) {
      await clock.setFixedTime(new Date(when))
      await photos.setInputFiles([{ name: filename, mimeType: 'image/jpeg', buffer: JPEG }])
      await page.getByRole('button', { name: 'Send' }).click()
      await expect(page.locator('.add-tray')).toHaveCount(0)
      await expect(page.locator('.paper-row', { hasText: filename })).toContainText(
        'Waiting on this phone',
      )
    }
    await expect(page.getByRole('link', { name: 'Add, 5 papers waiting' })).toBeVisible()

    const heldIds = await page.evaluate(
      () =>
        new Promise<string[]>((resolve, reject) => {
          const req = indexedDB.open('arca')
          req.onerror = () => reject(req.error)
          req.onsuccess = () => {
            const db = req.result
            const tx = db.transaction('held', 'readonly')
            const all = tx.objectStore('held').getAll()
            all.onerror = () => reject(all.error)
            all.onsuccess = () => {
              const rows = (all.result as { clientId: string; addedAt: number }[]).toSorted(
                (a, b) => a.addedAt - b.addedAt,
              )
              db.close()
              resolve(rows.map((r) => r.clientId))
            }
          }
        }),
    )
    expect(heldIds).toHaveLength(5)

    // Session runs out and Mac answers 401 -> user signs in -> all five send oldest first, once.
    signedIn = false
    away = false
    await page.locator('.mac-away').getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()

    await page.getByLabel('Household password').fill('synthetic-household-password')
    await page.getByRole('button', { name: 'Sign in' }).click()

    await expect(page.getByRole('heading', { level: 1, name: 'Add' })).toBeVisible()
    await expect(page.locator('.mac-away')).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Add', exact: true })).toBeVisible({
      timeout: 10_000,
    })

    for (const [, filename] of schedule) {
      await expect(page.locator('.paper-row', { hasText: filename })).toContainText(
        'Filed in Kiran Rao / Insurance',
        { timeout: 10_000 },
      )
    }
    expect(authorizedPosts).toEqual(heldIds)
    expect(new Set(authorizedPosts).size).toBe(5)
  })

  test('scenario 7: retry with lost response uses same client_id (never filed twice); 413 refusal drops and shows sentence', async ({
    page,
  }, testInfo) => {
    const tag = testInfo.project.name
    let failFirstReply = true
    const seenIds: string[] = []

    await page.route('**/v1/papers', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      const body = route.request().postDataBuffer()?.toString('utf8') ?? ''
      const match = /name="client_id"\r\n\r\n([^\r\n]+)/.exec(body)
      if (match) seenIds.push(match[1]!)
      if (failFirstReply) {
        failFirstReply = false
        // Forward to the Mac so it stages the paper, then drop the connection before the phone sees 201.
        await route.fetch()
        return route.abort('failed')
      }
      return route.fallback()
    })

    await page.goto('/add')
    const photos = page.locator('input[type="file"][accept="image/*,.heic,.heif"]')
    await photos.setInputFiles([{ name: `idem-${tag}.jpg`, mimeType: 'image/jpeg', buffer: JPEG }])
    await page.getByRole('button', { name: 'Send' }).click()

    await expect(page.locator('.paper-row', { hasText: `idem-${tag}.jpg` })).toContainText(
      'Waiting on this phone',
    )

    // Retry via visibilitychange -> sends the exact same client_id -> Mac returns 200 -> one row only.
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    const row = page.locator('.paper-row', { hasText: `idem-${tag}.jpg` })
    await expect(row).toContainText('Filed in Kiran Rao / Insurance', { timeout: 10_000 })
    await expect(row).toHaveCount(1)
    expect(seenIds).toHaveLength(2)
    expect(seenIds[0]).toBe(seenIds[1])

    // Permanent 413 refusal drops the paper and shows its sentence in .add-refusals.
    await page.unroute('**/v1/papers')
    await page.route('**/v1/papers', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({
            status: 413,
            contentType: 'application/json',
            body: JSON.stringify({ detail: 'That file is too large. Files can be up to 25 MB.' }),
          })
        : route.fallback(),
    )
    await photos.setInputFiles([
      { name: `refused-${tag}.jpg`, mimeType: 'image/jpeg', buffer: JPEG },
    ])
    await page.getByRole('button', { name: 'Send' }).click()
    await expect(page.locator('.add-refusals')).toContainText(`refused-${tag}.jpg`)
    await expect(page.locator('.add-refusals')).toContainText(
      'That file is too large. Files can be up to 25 MB.',
    )
    await expect(page.getByRole('link', { name: 'Add', exact: true })).toBeVisible()
  })

  test('scenario 10: sign-out with waiting papers offers Send first, Discard, and Cancel', async ({
    page,
  }, testInfo) => {
    const tag = testInfo.project.name
    let away = false
    // The health check stays down until each sign-out dialog is on screen. The sender asks /healthz
    // before it sends, so a held paper cannot leave before the dialog counts it, however late that
    // request arrives; the devices list still loads because the API answers.
    let asleep = false
    let signedOut = false
    const posted: string[] = []

    // Register healthz and v1 routes once per test so Mac-return never stacks a second /v1/papers route.
    await page.route('**/healthz', (route) =>
      away || asleep ? route.abort('connectionrefused') : route.fallback(),
    )
    await page.route('**/v1/**', async (route) => {
      const req = route.request()
      const { pathname } = new URL(req.url())
      if (away) return route.abort('connectionrefused')
      if (pathname === '/v1/session') {
        if (req.method() === 'DELETE') {
          signedOut = true
          return route.fulfill({ status: 204 })
        }
        if (signedOut) {
          return route.fulfill({ status: 401, json: { detail: 'Sign in to use Arca.' } })
        }
        return route.fulfill({ status: 200, json: { kind: 'tailnet', device: DEVICE } })
      }
      if (pathname === '/v1/devices') {
        return route.fulfill({ status: 200, json: [DEVICE] })
      }
      if (pathname === '/v1/papers' && req.method() === 'POST') {
        posted.push('post')
      }
      return route.fallback()
    })

    await page.goto('/add')
    away = true
    asleep = true
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(page.locator('.mac-away')).toBeVisible()

    const photos = page.locator('input[type="file"][accept="image/*,.heic,.heif"]')
    await photos.setInputFiles([
      { name: `signout-${tag}.jpg`, mimeType: 'image/jpeg', buffer: JPEG },
    ])
    await page.getByRole('button', { name: 'Send' }).click()
    await expect(page.getByRole('link', { name: 'Add, 1 paper waiting' })).toBeVisible()

    // The API answers again so the devices list loads; /healthz stays down, so nothing is sent yet.
    away = false
    await page.getByRole('button', { name: 'Menu' }).click()
    await page.getByRole('link', { name: 'Signed-in devices' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Signed-in devices' })).toBeVisible()

    // Cancel keeps both session and waiting paper.
    await page.getByRole('button', { name: 'Sign out Android phone' }).click()
    const cancelDialog = page.getByRole('dialog', { name: '1 paper waiting on this phone' })
    await expect(cancelDialog).toBeVisible()
    await cancelDialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(cancelDialog).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Add, 1 paper waiting' })).toBeVisible()
    expect(signedOut).toBe(false)

    // Send first sends the waiting paper, then signs out.
    await page.getByRole('button', { name: 'Sign out Android phone' }).click()
    const sendDialog = page.getByRole('dialog', { name: '1 paper waiting on this phone' })
    await expect(sendDialog).toBeVisible()
    asleep = false
    await sendDialog.getByRole('button', { name: 'Send first' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
    expect(signedOut).toBe(true)
    expect(posted).toHaveLength(1)

    // Discard drops waiting paper and signs out without sending it.
    signedOut = false
    await page.goto('/add')
    away = true
    asleep = true
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(page.locator('.mac-away')).toBeVisible()
    await photos.setInputFiles([
      { name: `discard-${tag}.jpg`, mimeType: 'image/jpeg', buffer: JPEG },
    ])
    await page.getByRole('button', { name: 'Send' }).click()
    await expect(page.getByRole('link', { name: 'Add, 1 paper waiting' })).toBeVisible()

    away = false
    await page.getByRole('button', { name: 'Menu' }).click()
    await page.getByRole('link', { name: 'Signed-in devices' }).click()
    await page.getByRole('button', { name: 'Sign out Android phone' }).click()
    const discardDialog = page.getByRole('dialog', { name: '1 paper waiting on this phone' })
    await expect(discardDialog).toBeVisible()
    await discardDialog.getByRole('button', { name: 'Discard' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
    expect(signedOut).toBe(true)
    expect(posted).toHaveLength(1)
  })
})

test.describe('scenario 11: app update opens version-1 held store and sends', () => {
  test.use({ baseURL: `http://phone.localhost:${FIXTURE_PORT}` })

  test('a held paper survives an app update and sends after Reload', async ({ page }, testInfo) => {
    const tag = testInfo.project.name
    await page.goto('/add')
    await expect
      .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null), {
        timeout: 15_000,
      })
      .toBe(true)

    // Fail the next POST /v1/papers once so the paper stays held in IndexedDB.
    await page.request.post('/__papers/fail-once?status=503')
    await page
      .locator('input[type="file"][accept="image/*,.heic,.heif"]')
      .setInputFiles([{ name: `update-${tag}.jpg`, mimeType: 'image/jpeg', buffer: JPEG }])
    await page.getByRole('button', { name: 'Send' }).click()
    await expect(page.locator('.paper-row', { hasText: `update-${tag}.jpg` })).toContainText(
      'Waiting on this phone',
    )

    // Deploy a new build, wait for Update ready, tap Reload -> new build opens the store and sends.
    await page.request.post('/__sw/bump')
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration()
      await registration?.update()
    })
    const ready = page.locator('.update-ready')
    await expect(ready).toContainText('Update ready', { timeout: 15_000 })
    await Promise.all([
      page.waitForEvent('load'),
      ready.getByRole('button', { name: 'Reload' }).click(),
    ])

    const row = page.locator('.paper-row', { hasText: `update-${tag}.jpg` })
    await expect(row).toContainText('Filed in Kiran Rao / Insurance', { timeout: 10_000 })
    await expect(page.getByRole('link', { name: 'Add', exact: true })).toBeVisible()
  })
})
