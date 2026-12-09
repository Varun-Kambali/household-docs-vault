/// <reference lib="dom" />
// The top bar at phone size covers everything that scrolls under it: no column heading peeks above
// it, beside it or through it after a count on Home scrolls the page.
import { expect, test } from './fixtures.ts'

test.use({ serviceWorkers: 'block' })

test('nothing shows above, beside or through the top bar after a count scrolls Home', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.home .tk').first()).toBeVisible()
  await page
    .locator('.home')
    .getByRole('button', { name: /due soon/ })
    .first()
    .click()
  await page.waitForTimeout(1200)
  const seen = await page.evaluate(() => {
    const bar = document.querySelector<HTMLElement>('.toolbar')!
    const box = bar.getBoundingClientRect()
    const width = document.documentElement.clientWidth
    const points: [number, number][] = []
    // The strip above the bar and the gaps beside it, down to the bar's own lower edge.
    for (const y of [0, 2, Math.floor(box.top) - 1, Math.floor(box.bottom) - 1]) {
      for (const x of [
        0,
        2,
        Math.floor(box.left) - 1,
        Math.floor(width / 2),
        width - 3,
        width - 1,
      ]) {
        if (y >= 0 && x >= 0) points.push([x, y])
      }
    }
    const outside = points
      .filter(([x, y]) => !document.elementFromPoint(x, y)?.closest('.toolbar'))
      .map(([x, y]) => `${x},${y}`)
    const style = getComputedStyle(bar)
    return {
      outside,
      background: style.backgroundColor,
      blur: style.backdropFilter,
      top: box.top,
    }
  })
  expect(seen.outside).toEqual([])
  // Opaque: no alpha channel in the computed colour.
  expect(seen.background).not.toMatch(/\/|rgba|transparent/)
  expect(seen.blur).toBe('none')
})

test('no ticket shows between the top bar and the sticky column head', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.home .tk').first()).toBeVisible()
  await page
    .locator('.home')
    .getByRole('button', { name: /due soon/ })
    .first()
    .click()
  await page.waitForTimeout(1200)
  const gap = await page.evaluate(() => {
    const bar = document.querySelector('.toolbar')!.getBoundingClientRect()
    // The sticky head that has stuck is the one nearest under the bar.
    const heads = Array.from(document.querySelectorAll('.group-head'))
      .map((el) => el.getBoundingClientRect())
      .filter((box) => box.top >= bar.bottom - 0.5)
      .sort((a, b) => a.top - b.top)
    const head = heads[0]!
    const seen: string[] = []
    for (let y = Math.ceil(bar.bottom); y < head.top; y += 1) {
      const el = document.elementFromPoint(document.documentElement.clientWidth / 2, y)
      seen.push(`${y}:${el?.closest('.tk') ? 'ticket' : (el?.className ?? '')}`)
    }
    return { strip: head.top - bar.bottom, seen }
  })
  expect(gap.strip).toBeLessThanOrEqual(0.5)
  expect(gap.seen.filter((s) => s.endsWith('ticket'))).toEqual([])
})
