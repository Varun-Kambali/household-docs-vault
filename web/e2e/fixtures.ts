// What the scenario tests share. Each fixture is a function the test calls when the scenario
// starts, so a test can load the page first and then change what the phone can reach.
import { test as base, expect, type BrowserContext, type Clock, type Page } from '@playwright/test'

// The app's own address space: every API path and the health check.
const MAC_PATHS = ['**/v1/**', '**/healthz']

/** The day this many days from now, as the page counts it: in local time. In UTC it is still
 * yesterday in India until 05:30. */
export function dayFromNow(days: number): string {
  const day = new Date()
  day.setDate(day.getDate() + days)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`
}

/** Presses Try again on the Mac-away line. The app also looks for the Mac by itself, and when it
 * finds it first, the line and its button are already gone. */
export async function tryAgain(page: Page): Promise<void> {
  const line = page.locator('.mac-away')
  try {
    await line.getByRole('button', { name: 'Try again' }).click({ timeout: 3_000 })
  } catch {
    await expect(line).toHaveCount(0)
  }
}

type PageAction = (page: Page) => Promise<void>

type Fixtures = {
  /** The Mac is asleep or away: the API and /healthz refuse the connection. */
  macAway: PageAction
  /** The Mac is asleep as a real one is: it refuses nothing, and answers nothing. */
  macSilent: PageAction
  /** The Mac is back: the routes macAway, appStopped and the like put in place are removed. */
  macBack: PageAction
  /** The Mac is on but the app is stopped: the API and /healthz answer 502, as serve does. */
  appStopped: PageAction
  /** The phone has no network at all. */
  phoneOffline: (context: BrowserContext) => Promise<void>
  /** The page's clock, for sessions that run out and reminders that fall due. */
  clock: Clock
}

export const test = base.extend<Fixtures>({
  // Playwright reads a fixture's dependencies from the destructured first argument, so an empty
  // pattern is required where a fixture needs none.
  // oxlint-disable-next-line no-empty-pattern
  macAway: async ({}, provide) => {
    await provide(async (page) => {
      for (const path of MAC_PATHS)
        await page.route(path, (route) => route.abort('connectionrefused'))
    })
  },
  // oxlint-disable-next-line no-empty-pattern
  macSilent: async ({}, provide) => {
    await provide(async (page) => {
      for (const path of MAC_PATHS) await page.route(path, () => undefined)
    })
  },
  // oxlint-disable-next-line no-empty-pattern
  macBack: async ({}, provide) => {
    await provide(async (page) => {
      for (const path of MAC_PATHS) await page.unroute(path)
    })
  },
  // oxlint-disable-next-line no-empty-pattern
  appStopped: async ({}, provide) => {
    await provide(async (page) => {
      for (const path of MAC_PATHS)
        await page.route(path, (route) =>
          route.fulfill({ status: 502, contentType: 'text/plain', body: 'Bad Gateway' }),
        )
    })
  },
  // oxlint-disable-next-line no-empty-pattern
  phoneOffline: async ({}, provide) => {
    await provide((context) => context.setOffline(true))
  },
  clock: async ({ page }, provide) => {
    await provide(page.clock)
  },
})

export { expect } from '@playwright/test'
