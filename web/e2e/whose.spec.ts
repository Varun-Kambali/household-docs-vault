/// <reference lib="dom" />
// Whose phone, whose paper, at both phone presets: the question after a sign-in, what someone
// else's paper offers, and removing one's own. The phone and the paper are made here with routes:
// the fixture server's are one state shared by every test running at once.
import type { Page } from '@playwright/test'

import { expect, test } from './fixtures.ts'

test.use({ serviceWorkers: 'block' })

const NAMES: Record<string, string> = { p1: 'Ravi Kumar Rao', p2: 'Kavita Rao' }
const SAY = 'Say whose phone this is first, under Signed-in devices. Nothing was changed.'

// A signed-in phone and one paper of Kavita's, refused or allowed by the Mac's own rule.
async function phone(page: Page, person: string | null) {
  const at = { person, puts: 0, removed: 0, refuse: null as string | null }
  const device = () => ({
    id: 'd-test',
    name: 'Android phone',
    platform: 'android',
    last_used: '2026-12-23T09:00:00Z',
    this_device: true,
    person: at.person,
  })
  const locked = () =>
    at.person === null
      ? SAY
      : at.person === 'p2'
        ? null
        : "This is Kavita Rao's paper. Only Kavita Rao or the Mac can change it."
  await page.route('**/v1/session', (route) =>
    route.fulfill({ json: { kind: 'tailnet', password_set: true, device: device() } }),
  )
  await page.route('**/v1/devices/d-test/person', (route) => {
    at.puts += 1
    at.person = (route.request().postDataJSON() as { person: string }).person
    return route.fulfill({ json: device() })
  })
  await page.route('**/v1/documents/doc-photo', async (route) => {
    if (at.removed > 0) return route.fulfill({ status: 404, json: { detail: 'Not known.' } })
    const doc = (await (await route.fetch()).json()) as Record<string, unknown>
    return route.fulfill({ json: { ...doc, owner: 'p2', people: ['p2'], locked: locked() } })
  })
  await page.route('**/v1/documents/doc-photo/remove', (route) => {
    if (at.refuse !== null) return route.fulfill({ status: 409, json: { detail: at.refuse } })
    at.removed += 1
    return route.fulfill({ json: { id: 7, state: 'discarded' } })
  })
  return at
}

const question = (page: Page) => page.getByRole('dialog', { name: 'Whose phone is this?' })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

test('a phone that has not said is asked once, and one tap answers it', async ({ page }) => {
  const at = await phone(page, null)
  await page.goto('/')
  await question(page).getByRole('button', { name: NAMES['p1'] }).tap()
  await expect(question(page)).toBeHidden()
  expect([at.person, at.puts]).toEqual(['p1', 1])
  await page.reload()
  await expect(page.locator('.home .tk').first()).toBeVisible()
  await expect(question(page)).toBeHidden()
})

test('an answer given over Signed-in devices shows there at once', async ({
  page,
  isMobile,
}, info) => {
  const at = await phone(page, null)
  await page.route('**/v1/devices', (route) =>
    route.fulfill({
      json: [
        {
          id: 'd-test',
          name: 'Android phone',
          platform: 'android',
          last_used: '2026-12-23T09:00:00Z',
          this_device: true,
          person: at.person,
        },
      ],
    }),
  )
  await page.route('**/v1/calendar-links/earlier', (route) => route.fulfill({ json: [] }))
  await page.goto('/devices')
  await expect(page.getByText('Has not said whose it is')).toBeAttached()
  await question(page).getByRole('button', { name: NAMES['p1'] }).tap()
  await expect(page.getByText("Ravi Kumar Rao's phone", { exact: true })).toBeVisible()
  await expect(page.getByText('Has not said whose it is')).toHaveCount(0)
  // Only an iPhone's own calendar follows a private link, so an Android phone is offered none.
  const links = info.project.name === 'iphone-15' ? 1 : 0
  await expect(button(page, 'Make a calendar link')).toHaveCount(links)
  await expect(page.getByText(/ICSx/)).toHaveCount(0)
  expect(isMobile).toBe(true)
})

test('Not now lets a paper be read, and the paper asks when it is to be changed', async ({
  page,
}) => {
  await phone(page, null)
  await page.goto('/doc/doc-photo')
  await question(page).getByRole('button', { name: 'Not now' }).tap()
  await expect(page.getByText('To change this, first say whose phone this is.')).toBeVisible()
  await expect(button(page, 'Remove this paper')).toBeHidden()
  await page.reload()
  await expect(button(page, 'Say whose phone this is')).toBeVisible()
  await expect(question(page)).toBeHidden()
  await button(page, 'Say whose phone this is').tap()
  await question(page).getByRole('button', { name: NAMES['p2'] }).tap()
  // The paper is read again as Kavita's phone, so what may be changed is there at once.
  await expect(button(page, 'Remove this paper')).toBeVisible()
  await expect(page.locator('.locked-note')).toBeHidden()
})

test("someone else's paper opens in full and offers nothing that changes it", async ({ page }) => {
  await phone(page, 'p1')
  await page.goto('/doc/doc-photo')
  await expect(page.getByText("This is Kavita Rao's paper.", { exact: false })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Download original' })).toBeVisible()
  await expect(page.locator('.notes-read')).toBeVisible()
  for (const name of ['Remove this paper', 'Change kind or person', 'Say whose phone this is'])
    await expect(button(page, name)).toBeHidden()
  await expect(page.locator('.viewer .notes input')).toHaveCount(0)
})

test('their own paper: Keep it changes nothing, Yes removes it, and Back is not a dead end', async ({
  page,
}) => {
  const at = await phone(page, 'p2')
  await page.goto('/')
  await expect(page.locator('.home .tk').first()).toBeVisible()
  await page.evaluate(() => {
    window.history.pushState(null, '', '/doc/doc-photo')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  const ask = page.getByRole('dialog', { name: 'Remove this paper?' })
  await button(page, 'Remove this paper').tap()
  await ask.getByRole('button', { name: 'Keep it' }).tap()
  await expect(ask).toBeHidden()
  expect(at.removed).toBe(0)
  await button(page, 'Remove this paper').tap()
  await ask.getByRole('button', { name: 'Yes, remove it' }).tap()
  const title = page.getByRole('heading', { level: 1, name: 'Paper removed' })
  await expect(title).toBeFocused()
  expect(at.removed).toBe(1)
  await expect(
    page.getByText("restore the file from Drive's trash", { exact: false }),
  ).toBeVisible()
  await page.getByRole('link', { name: 'Go to Home' }).tap()
  await expect(page.locator('.home .tk').first()).toBeVisible()
})

test('See it in Activity goes there, and stays while the paper above it still loads', async ({
  page,
}) => {
  await phone(page, 'p2')
  let picture!: () => void
  const held = new Promise<void>((done) => {
    picture = done
  })
  await page.route('**/v1/items/*/pages/0.png*', async (route) => {
    await held
    await route.continue()
  })
  await page.goto('/doc/doc-photo')
  await button(page, 'Remove this paper').tap()
  await button(page, 'Yes, remove it').tap()
  await page.getByRole('link', { name: 'See it in Activity' }).tap()
  const title = page.getByRole('heading', { name: 'Activity', exact: true })
  await expect(title).toBeFocused()
  // At the top of the screen with room for the status bar, or as near to it as a short log lets
  // the page scroll.
  const place = () =>
    title.evaluate((h) => {
      let box = h.parentElement!
      while (!/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement!
      const top = Math.round(h.getBoundingClientRect().top)
      const end = box.scrollTop + box.clientHeight >= box.scrollHeight - 2
      return { seen: top >= 16 && (top < 120 || end), scrolled: Math.round(box.scrollTop) }
    })
  // The paper's question comes a moment after the log and pushes it down for one frame.
  await expect(page.locator('.inbox-page')).toBeVisible()
  await expect.poll(async () => (await place()).seen).toBe(true)
  const before = await place()
  picture()
  const shown = page.locator('.inbox-page img')
  await expect
    .poll(() => shown.evaluate((img) => (img as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0)
  await expect.poll(async () => (await place()).scrolled).toBeGreaterThan(before.scrolled)
  await expect.poll(async () => (await place()).seen).toBe(true)
})

test('while the Mac is asked, the sheet stays, whatever is tapped', async ({ page }) => {
  const at = await phone(page, 'p2')
  let answer!: () => void
  const held = new Promise<void>((done) => {
    answer = done
  })
  await page.route('**/v1/documents/doc-photo/remove', async (route) => {
    await held
    at.removed += 1
    await route.fulfill({ json: { id: 7, state: 'discarded' } })
  })
  await page.goto('/doc/doc-photo')
  await button(page, 'Remove this paper').tap()
  const ask = page.getByRole('dialog', { name: 'Remove this paper?' })
  await ask.getByRole('button', { name: 'Yes, remove it' }).tap()
  await expect(ask.getByRole('button', { name: 'Removing' })).toBeVisible()
  // It says it is not available, and Playwright would wait for it; a finger does not.
  await ask.getByRole('button', { name: 'Keep it' }).tap({ force: true })
  await page.touchscreen.tap(20, 20) // the page behind it
  await expect(ask).toBeVisible()
  answer()
  await expect(page.getByRole('heading', { level: 1, name: 'Paper removed' })).toBeFocused()
})

test('a refusal is said in the sheet, and the paper is still there', async ({ page }) => {
  const at = await phone(page, 'p2')
  at.refuse = 'The file was changed in Drive after it was filed, so nothing was removed.'
  await page.goto('/doc/doc-photo')
  await button(page, 'Remove this paper').tap()
  const ask = page.getByRole('dialog', { name: 'Remove this paper?' })
  await ask.getByRole('button', { name: 'Yes, remove it' }).tap()
  await expect(ask.getByRole('alert')).toHaveText(at.refuse)
  await ask.getByRole('button', { name: 'Keep it' }).tap()
  await expect(button(page, 'Remove this paper')).toBeVisible()
})

test('at 200% text every choice is a full target inside the screen', async ({ page }) => {
  await phone(page, null)
  await page.route('**/v1/people', (route) =>
    route.fulfill({
      json: [
        { id: 'p1', name: 'Venkatanarasimharajuvaripeta Subramaniam', aliases: [], papers: 1 },
        { id: 'p2', name: 'Kavita Rao', aliases: [], papers: 1 },
      ].map((person) => ({ ...person, moving: 0 })),
    }),
  )
  await page.goto('/doc/doc-photo')
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%'
  })
  await expect(question(page)).toBeVisible()
  const small = await question(page)
    .locator('.av')
    .evaluateAll((faces) => faces.filter((f) => parseFloat(getComputedStyle(f).fontSize) < 12))
  expect(small).toEqual([])
  const width = page.viewportSize()!.width
  for (const control of await question(page).getByRole('button').all()) {
    const box = (await control.boundingBox())!
    expect(box.height).toBeGreaterThanOrEqual(44)
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5)
  }
  await question(page).getByRole('button', { name: 'Not now' }).tap()
  const wide = () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  expect(await page.evaluate(wide)).toBeLessThanOrEqual(0)
})
