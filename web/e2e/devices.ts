// A signed-in phone with a second device on the list, answered by routes (not the fixture
// server's scenarios, which are one global state shared by every test running at once).
import type { Page } from '@playwright/test'

const PHONE = {
  id: 'd-1',
  name: 'Android phone',
  platform: 'android',
  person: 'p1',
  last_used: '2026-12-09T09:00:00Z',
  reveals: [],
  calendar_links: [],
}

export async function signedInWithTwoDevices(page: Page): Promise<void> {
  await page.route('**/v1/session', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { kind: 'tailnet', device: { ...PHONE, this_device: true } } })
      : route.fallback(),
  )
  await page.route('**/v1/devices', (route) =>
    route.fulfill({
      json: [
        { ...PHONE, this_device: true },
        { ...PHONE, id: 'd-2', name: 'iPhone', platform: 'ios', this_device: false },
      ],
    }),
  )
  await page.route('**/v1/calendar-links/earlier', (route) => route.fulfill({ json: [] }))
}
