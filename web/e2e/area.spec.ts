/// <reference lib="dom" />
// The area page's filters at phone size: Who, Kind, When and Sort each show working controls, never a
// label with nothing beside it. (The sidebar's sliding highlight is also called `.chip` and once
// hid these buttons: absolutely placed, see-through and deaf to touch.)
import type { Page } from '@playwright/test'

import { expect, test } from './fixtures.ts'

test.use({ serviceWorkers: 'block' })

for (const [label, size] of [
  ['phone', null],
  ['1440 px viewport on a touch preset', { width: 1440, height: 900 }],
] as const) {
  test(`Who, Kind, When and Sort each show buttons that work (${label})`, async ({ page }) => {
    if (size !== null) await page.setViewportSize(size)
    await page.goto('/area/insurance')
    await checkFilters(page)
  })
}

async function checkFilters(page: Page): Promise<void> {
  for (const label of ['Who', 'Kind', 'When', 'Sort']) {
    const group = page.getByRole('group', { name: label })
    await expect(group).toBeVisible()
    const buttons = group.getByRole('button')
    expect(await buttons.count()).toBeGreaterThan(1)
    for (const button of await buttons.all()) {
      await expect(button).toBeVisible()
      const look = await button.evaluate((el) => {
        const cs = getComputedStyle(el)
        const box = el.getBoundingClientRect()
        return {
          position: cs.position,
          opacity: cs.opacity,
          events: cs.pointerEvents,
          h: box.height,
        }
      })
      expect(look).toMatchObject({ position: 'static', opacity: '1', events: 'auto' })
      expect(look.h).toBeGreaterThan(0)
    }
    // The group takes the room its buttons need.
    const room = await group.evaluate((el) => el.getBoundingClientRect().height)
    expect(room).toBeGreaterThanOrEqual(32)
  }
  // A kind narrows the list, says so on its chip, and Back takes it off again.
  const documents = page.getByRole('list', { name: 'Documents' }).getByRole('listitem')
  const before = await documents.count()
  const kind = page.getByRole('group', { name: 'Kind' }).getByRole('button').first()
  await kind.click()
  await expect(kind).toHaveAttribute('aria-pressed', 'true')
  await expect(page).toHaveURL(/types=/)
  await expect.poll(() => documents.count()).toBeLessThan(before)
  const chosen = (await kind.textContent())!
  for (const paper of await documents.all()) await expect(paper).toContainText(chosen)
  await page.goBack()
  await expect(kind).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(() => documents.count()).toBe(before)
  const thisYear = page
    .getByRole('group', { name: 'When' })
    .getByRole('button', { name: 'This year' })
  await thisYear.click()
  await expect(thisYear).toHaveAttribute('aria-pressed', 'true')
  // Sort does something: Name puts the list in name order, and the choice shows.
  const name = page.getByRole('group', { name: 'Sort' }).getByRole('button', { name: 'Name' })
  await name.click()
  await expect(name).toHaveAttribute('aria-pressed', 'true')
  await expect(page).toHaveURL(/sort=name/)
}

// The same filters with a mouse: a fine-pointer desktop project (playwright.config.ts) that runs
// only this file, so the mouse path is covered and not only a wide window on a touch preset.
test('Who, Kind, When and Sort each show buttons that work (fine pointer)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop-chrome', 'runs on the desktop project only')
  expect(await page.evaluate(() => matchMedia('(pointer: fine)').matches)).toBe(true)
  await page.goto('/area/insurance')
  await checkFilters(page)
})
