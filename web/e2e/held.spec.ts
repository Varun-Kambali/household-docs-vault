/// <reference lib="dom" />
// Held papers at both phone presets (scenarios 5, 6, 7, 10, 11, plus R17 and R53):
// holding on the phone while the Mac is away, reopening with the Mac still away, resuming
// after sign-in, idempotent resend with the same client_id, permanent 413 refusal, sign-out
// check (Send first / Discard / Cancel), and opening the v1 store after an app update.
import { FIXTURE_PORT } from './env.ts'
import { expect, test } from './fixtures.ts'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01])
const DEVICE = {
  id: 'd-1',
  name: 'Android phone',
  platform: 'android',
  last_used: '2026-12-09T09:00:00Z',
  this_device: true,
}

test.describe('held papers with Mac away and session changes', () => {
  // Reach lines are hidden on loopback hosts, and WebKit routes cannot see requests through a SW.
  test.use({ serviceWorkers: 'block', baseURL: `http://phone.localhost:${FIXTURE_PORT}` })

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
    await expect(page.getByRole('link', { name: 'Add' })).toBeVisible()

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
        // Forward to the Mac so it stages the paper, then drop the 201 reply to simulate network loss.
        await route.fetch()
        return route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ detail: 'Something went wrong. Nothing was changed.' }),
        })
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
    await expect(page.getByRole('link', { name: 'Add' })).toBeVisible()
  })

  test('scenario 10: sign-out with waiting papers offers Send first, Discard, and Cancel', async ({
    page,
    macAway,
    macBack,
  }, testInfo) => {
    const tag = testInfo.project.name
    let signedOut = false
    const posted: string[] = []

    const installSessionRoutes = async () => {
      await page.route('**/v1/session', (route) => {
        if (route.request().method() === 'DELETE') {
          signedOut = true
          return route.fulfill({ status: 204 })
        }
        if (signedOut) {
          return route.fulfill({ status: 401, json: { detail: 'Sign in to use Arca.' } })
        }
        return route.fulfill({ status: 200, json: { kind: 'tailnet', device: DEVICE } })
      })
      await page.route('**/v1/devices', (route) =>
        route.fulfill({
          status: 200,
          json: [DEVICE],
        }),
      )
      await page.route('**/v1/papers', async (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        posted.push('post')
        return route.fallback()
      })
    }

    await installSessionRoutes()
    await page.goto('/add')
    await macAway(page)
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(page.locator('.mac-away')).toBeVisible()

    const photos = page.locator('input[type="file"][accept="image/*,.heic,.heif"]')
    await photos.setInputFiles([
      { name: `signout-${tag}.jpg`, mimeType: 'image/jpeg', buffer: JPEG },
    ])
    await page.getByRole('button', { name: 'Send' }).click()
    await expect(page.getByRole('link', { name: 'Add, 1 paper waiting' })).toBeVisible()

    // Navigate to Devices while Mac is back so device list loads.
    await macBack(page)
    await installSessionRoutes()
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
    await sendDialog.getByRole('button', { name: 'Send first' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
    expect(signedOut).toBe(true)
    expect(posted).toHaveLength(1)

    // Discard drops waiting paper and signs out without sending it.
    signedOut = false
    await page.unrouteAll()
    await installSessionRoutes()
    await page.goto('/add')
    await macAway(page)
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await photos.setInputFiles([
      { name: `discard-${tag}.jpg`, mimeType: 'image/jpeg', buffer: JPEG },
    ])
    await page.getByRole('button', { name: 'Send' }).click()
    await expect(page.getByRole('link', { name: 'Add, 1 paper waiting' })).toBeVisible()

    await macBack(page)
    await installSessionRoutes()
    await page.getByRole('button', { name: 'Menu' }).click()
    await page.getByRole('link', { name: 'Signed-in devices' }).click()
    await page.getByRole('button', { name: 'Sign out Android phone' }).click()
    const discardDialog = page.getByRole('dialog', { name: '1 paper waiting on this phone' })
    await discardDialog.getByRole('button', { name: 'Discard' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
    expect(signedOut).toBe(true)
    expect(posted).toHaveLength(1)
  })
})

test.describe('scenario 11: app update opens version-1 held store and sends', () => {
  test.use({ baseURL: `http://phone.localhost:${FIXTURE_PORT}` })

  test('held paper in version-1 store survives an app update and sends after Reload', async ({
    page,
  }, testInfo) => {
    const tag = testInfo.project.name
    await page.goto('/add')
    await expect
      .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null), {
        timeout: 15_000,
      })
      .toBe(true)

    // Fail the next POST /v1/papers once so the paper stays held in the v1 IndexedDB store.
    await page.request.post('/__papers/fail-once?status=503')
    await page
      .locator('input[type="file"][accept="image/*,.heic,.heif"]')
      .setInputFiles([{ name: `update-${tag}.jpg`, mimeType: 'image/jpeg', buffer: JPEG }])
    await page.getByRole('button', { name: 'Send' }).click()
    await expect(page.locator('.paper-row', { hasText: `update-${tag}.jpg` })).toContainText(
      'Waiting on this phone',
    )

    // Deploy a new build, wait for Update ready, tap Reload -> new build opens v1 store and sends.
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
    await expect(page.getByRole('link', { name: 'Add' })).toBeVisible()
  })
})
