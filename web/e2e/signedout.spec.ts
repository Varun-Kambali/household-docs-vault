/// <reference lib="dom" />
// The sign-in screen asks who is there and nothing else: no list, count or search is requested
// while the phone is signed out, so the console shows no refusals before anyone signs in.
import { expect, test } from './fixtures.ts'

test.use({ serviceWorkers: 'block' })

test('the sign-in screen makes no /v1 data request and logs one refusal, the session question', async ({
  page,
}) => {
  const asked: string[] = []
  const failed: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname.startsWith('/v1/')) asked.push(`${request.method()} ${url.pathname}`)
  })
  page.on('console', (message) => {
    if (message.type() === 'error') failed.push(message.text())
  })
  await page.goto('/__scenario/signedout?to=/')
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
  await page.waitForTimeout(1500)
  expect(asked).toEqual(['GET /v1/session'])
  // The one refusal left is the question itself, which is how the page learns it must sign in.
  expect(failed).toHaveLength(1)
})

test('after signing in the screen loads its data', async ({ page }) => {
  await page.goto('/__scenario/signedout?to=/')
  await page.getByLabel('Household password').fill('synthetic-household-password')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeHidden()
  await expect(page.locator('.home .tk').first()).toBeVisible()
})
