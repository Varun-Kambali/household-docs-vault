/// <reference lib="dom" />
// Sign-in through the real stack, on Chromium: the browser reaches the dev app only through the
// fake serve (https://vault.test.ts.net, with the Tailscale login header added), so the gate sees a
// tailnet request, the Secure session cookie is accepted, and the page is the built app.
// The household password is set by e2e/global-setup.ts on a fresh vault.
import { expect, test } from './fixtures.ts'
import { HOUSEHOLD_PASSWORD, TS_HOST } from './env.ts'

const HOME = `https://${TS_HOST}/`

// One person, one phone: the two tests share the vault and the sign-in throttle, so they run in order.
test.describe.configure({ mode: 'serial' })

test('first sign-in, wrong password, then right; reload keeps the session', async ({
  page,
  context,
}) => {
  await page.goto(HOME)
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()

  // The show-password toggle sits inside the field: the field takes the form's whole row.
  const field = await page.getByLabel('Household password').boundingBox()
  const form = await page.locator('.signin-form').boundingBox()
  expect(field!.width).toBeGreaterThan(form!.width - 56)

  await page.getByLabel('Household password').fill('not-the-household-password')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('alert')).toHaveText('That is not the household password.')
  // The wrong try keeps the field's text.
  await expect(page.getByLabel('Household password')).toHaveValue('not-the-household-password')

  await page.getByLabel('Household password').fill(HOUSEHOLD_PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeHidden()
  await expect(page.getByRole('button', { name: 'Menu' })).toBeVisible()
  expect((await context.cookies()).map((c) => c.name)).toContain('__Host-arca_session')

  await page.reload()
  await expect(page.getByRole('button', { name: 'Menu' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeHidden()
})

test('a signed-in phone is on the devices list, marked as this device', async ({ page }) => {
  await page.goto(HOME)
  await page.getByLabel('Household password').fill(HOUSEHOLD_PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Menu' })).toBeVisible()
  await page.goto(`${HOME}devices`)
  await expect(page.getByRole('heading', { level: 1, name: 'Signed-in devices' })).toBeVisible()
  await expect(page.getByText('This device', { exact: true })).toBeVisible()
})
