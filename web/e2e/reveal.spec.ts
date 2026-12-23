/// <reference lib="dom" />
// Scenario 18 (automated half): on a signed-in phone at both presets, a card's number, expiry and
// CVV open with the master password every time, hide again after 30 s, Copy clears the clipboard
// after 30 s, and the reveal is logged under the device without any secret value.
import { expect, test } from './fixtures.ts'

test.use({ serviceWorkers: 'block' })

const MASTER_PASSWORD = 'synthetic-master-password'

test('card details reveal with master password, auto-hide and clear clipboard at 30 s, and log per device', async ({
  page,
  clock,
}, testInfo) => {
  const reveals: { document_id: string; title: string; at: string }[] = []
  const device = {
    id: 'd-reveal',
    name: 'Android phone',
    platform: 'android',
    person: 'p1',
    last_used: '2026-12-10T09:00:00Z',
    this_device: true,
    reveals,
  }

  await page.addInitScript(() => {
    const writes: string[] = []
    ;(window as unknown as { copiedValues: string[] }).copiedValues = writes
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: (text: string) => {
          writes.push(text)
          return Promise.resolve()
        },
      },
    })
  })

  await page.route('**/v1/**', async (route) => {
    const req = route.request()
    const { pathname } = new URL(req.url())
    if (pathname === '/v1/session' && req.method() === 'GET') {
      return route.fulfill({ json: { kind: 'tailnet', device } })
    }
    if (pathname === '/v1/devices' && req.method() === 'GET') {
      return route.fulfill({ json: [device] })
    }
    if (pathname === '/v1/documents/doc-card/secret' && req.method() === 'POST') {
      const response = await route.fetch()
      if (response.status() === 200) {
        reveals.unshift({
          document_id: 'doc-card',
          title: 'Card - Deccan Trust Bank ending 1111',
          at: new Date().toISOString(),
        })
      }
      return route.fulfill({ response })
    }
    return route.fallback()
  })

  await clock.install({ time: new Date('2026-12-10T10:00:00Z') })
  await page.goto('/doc/doc-card')

  const trigger = page.getByRole('button', { name: 'Show card details' })
  await expect(trigger).toBeVisible()
  await trigger.click()

  const sheet = page.locator('dialog.sheet[open]')
  await expect(sheet).toBeVisible()
  await expect(sheet.getByRole('heading', { name: 'Card details' })).toBeVisible()

  const passwordInput = sheet.getByLabel('Master password')
  await expect(passwordInput).toHaveAttribute('autocomplete', 'current-password')

  // Check phone input font size (>= 16 px) and 44 px touch targets inside the sheet.
  const inputFontSize = await passwordInput.evaluate((el) =>
    parseFloat(getComputedStyle(el).fontSize),
  )
  expect(inputFontSize).toBeGreaterThanOrEqual(16)

  const smallTargets = await sheet.evaluate((root) => {
    const bad: string[] = []
    const controls = root.querySelectorAll<HTMLElement>('button, input:not([type=hidden])')
    for (const el of Array.from(controls)) {
      // The hidden "Arca secrets file" username is for password managers, not a tap target
      // (aria-hidden, out of the tab order); targets.spec skips .visually-hidden the same way.
      if (el.closest('.visually-hidden')) continue
      const box = el.getBoundingClientRect()
      if (box.width < 43.5 || box.height < 43.5) {
        bad.push(`${el.tagName}:${Math.round(box.width)}x${Math.round(box.height)}`)
      }
    }
    return bad
  })
  expect(smallTargets).toEqual([])

  // Wrong password shows error and clears the password field.
  await passwordInput.fill('wrong-master-password')
  await sheet.getByRole('button', { name: 'Show', exact: true }).click()
  await expect(sheet.getByRole('alert')).toHaveText('That is not the master password.')
  await expect(passwordInput).toHaveValue('')

  // Right password reveals the number (grouped in fours), expiry, and CVV.
  await passwordInput.fill(MASTER_PASSWORD)
  await sheet.getByRole('button', { name: 'Show', exact: true }).click()
  await expect(sheet.getByText('4111 1111 1111 1111')).toBeVisible()
  await expect(sheet.getByText('09/29')).toBeVisible()
  await expect(sheet.getByText('737')).toBeVisible()
  await expect(sheet.getByText('Hidden again in 30 seconds.')).toBeVisible()

  // Copy writes the value. The line after it promises the 30 s clear on the iPhone; on Android the
  // keyboard may keep its own copy, which a page cannot clear, so it says to delete it there.
  await sheet.getByRole('button', { name: 'Copy card number' }).click()
  await expect(sheet.getByRole('status')).toHaveText(
    testInfo.project.name === 'galaxy-s24'
      ? 'Copied. Your keyboard may keep this in its clipboard history. Delete it there after you paste it.'
      : 'Copied. Arca clears the clipboard after 30 seconds, or at your first tap in Arca after that.',
  )
  expect(
    await page.evaluate(() => (window as unknown as { copiedValues: string[] }).copiedValues),
  ).toEqual(['4111111111111111'])

  // Countdown advances without hiding early, then clears state and clipboard at 30 s.
  await clock.fastForward(10_000)
  await expect(sheet.getByText('Hidden again in 20 seconds.')).toBeVisible()
  await expect(sheet.getByText('4111 1111 1111 1111')).toBeVisible()

  await clock.fastForward(20_000)
  await expect(sheet.getByText('4111 1111 1111 1111')).toHaveCount(0)
  await expect(sheet.getByLabel('Master password')).toHaveValue('')
  expect(
    await page.evaluate(() => (window as unknown as { copiedValues: string[] }).copiedValues),
  ).toEqual(['4111111111111111', ''])

  // Closing and reopening asks for the master password again.
  await sheet.getByRole('button', { name: 'Close' }).click()
  await expect(sheet).toHaveCount(0)
  await trigger.click()
  await expect(page.locator('dialog.sheet[open]').getByLabel('Master password')).toHaveValue('')
  await page.locator('dialog.sheet[open]').getByRole('button', { name: 'Close' }).click()

  // The reveal is logged under this device on Signed-in devices.
  await page.goto('/devices')
  await expect(page.getByRole('heading', { level: 1, name: 'Signed-in devices' })).toBeVisible()
  await expect(page.getByText(/Card - Deccan Trust Bank ending 1111,/)).toBeVisible()
})

test('on a phone Show card details is on the first screen, above the picture of the card', async ({
  page,
}) => {
  await page.goto('/doc/doc-card')
  const trigger = page.getByRole('button', { name: 'Show card details' })
  await expect(trigger).toHaveCount(1)
  const button = (await trigger.boundingBox())!
  const bar = (await page.locator('.bottom-bar').boundingBox())!
  const picture = (await page.locator('.viewer-pages').boundingBox())!
  expect(button.y + button.height).toBeLessThan(bar.y)
  expect(button.y + button.height).toBeLessThanOrEqual(picture.y)
  expect(button.height).toBeGreaterThanOrEqual(44)
})
