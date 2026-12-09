/// <reference lib="dom" />
// The area page's filters at phone size: Who, When and Sort each show working controls, never a
// label with nothing beside it. (The sidebar's sliding highlight is also called `.chip` and once
// hid these buttons: absolutely placed, see-through and deaf to touch.)
import { expect, test } from './fixtures.ts'

test.use({ serviceWorkers: 'block' })

test('Who, When and Sort each show buttons that work', async ({ page }) => {
  await page.goto('/area/insurance')
  for (const label of ['Who', 'When', 'Sort']) {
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
  const thisYear = page
    .getByRole('group', { name: 'When' })
    .getByRole('button', { name: 'This year' })
  await thisYear.click()
  await expect(thisYear).toHaveAttribute('aria-pressed', 'true')
})
