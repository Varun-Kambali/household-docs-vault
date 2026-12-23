/// <reference lib="dom" />
// The sign-in screen asks who is there and nothing else: no list, count or search is requested
// while the phone is signed out, so the console shows only the one refusal of the question itself.
// The refusals are made here with routes, not the fixture server's scenarios, which are one global
// state shared by every test running at once.
import type { Page } from '@playwright/test'

import { FIXTURE_PORT } from './env.ts'
import { expect, test } from './fixtures.ts'

test.use({ serviceWorkers: 'block' })
// A phone's page is not on a loopback name (the Mac's page is, and is never held); `phone.localhost`
// is not one of those names yet every browser sends it to this machine (see reach.spec.ts).
test.use({ baseURL: `http://phone.localhost:${FIXTURE_PORT}` })

const DEVICE = {
  id: 'd-test',
  name: 'Android phone',
  platform: 'android',
  last_used: '2026-12-09T09:00:00Z',
  this_device: true,
  person: 'p1', // it has said whose it is, so nothing asks (whose.spec.ts has the question)
}

// Signed out until the password is posted; then the fixture answers as it always does.
async function signedOut(page: Page, asked: string[]): Promise<void> {
  let signedIn = false
  await page.route('**/v1/**', (route) => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    asked.push(`${request.method()} ${pathname}`)
    if (request.method() === 'POST' && pathname === '/v1/session') {
      signedIn = true
      return route.fulfill({ status: 200, json: { device: DEVICE } })
    }
    if (pathname === '/v1/session' && request.method() === 'GET' && signedIn)
      return route.fulfill({ status: 200, json: { kind: 'tailnet', device: DEVICE } })
    if (signedIn) return route.fallback()
    return route.fulfill({ status: 401, json: { detail: 'Sign in to use Arca.' } })
  })
}

test('the sign-in screen makes no /v1 data request and logs one refusal, the session question', async ({
  page,
}) => {
  const asked: string[] = []
  const failed: string[] = []
  // Count only refused loads: WebKit on Linux also logs that it ignores the viewport's
  // interactive-widget key, which is not a request.
  page.on('console', (message) => {
    if (message.type() === 'error' && message.text().startsWith('Failed to load resource'))
      failed.push(message.text())
  })
  await signedOut(page, asked)
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
  await page.waitForTimeout(1500)
  expect(asked).toEqual(['GET /v1/session'])
  expect(failed).toHaveLength(1)
})

test('after signing in the screen loads its data', async ({ page }) => {
  const asked: string[] = []
  await signedOut(page, asked)
  await page.goto('/')
  await page.getByLabel('Household password').fill('synthetic-household-password')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeHidden()
  await expect(page.locator('.home .tk').first()).toBeVisible()
  expect(asked).toContain('GET /v1/needs-a-look')
})
