/// <reference lib="dom" />
// Phone top behaviour: tab screens have no top bar and put the theme switch on the heading row,
// Home's sticky column heads reach the top cleanly when scrolled, and deeper screens keep one
// in-flow Back and theme row that scrolls away with the page.
import { expect, test } from './fixtures.ts'

test.use({ serviceWorkers: 'block' })

test('Home on a phone has no top bar, keeps the theme switch on the heading row, and sticks heads cleanly', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.home .tk').first()).toBeVisible()
  await expect(page.locator('.toolbar')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Back' })).toHaveCount(0)

  const headingRow = await page.evaluate(() => {
    const h1 = document.querySelector('.home-title h1')!.getBoundingClientRect()
    const sw = document.querySelector('.home-title .theme-switch')!.getBoundingClientRect()
    return {
      h1CenterY: h1.top + h1.height / 2,
      swCenterY: sw.top + sw.height / 2,
      swRight: sw.right,
      h1Right: h1.right,
      swWidth: sw.width,
      swHeight: sw.height,
      rightGap: document.documentElement.clientWidth - sw.right,
      sidePadding: parseFloat(getComputedStyle(document.querySelector('.main')!).paddingInlineEnd),
    }
  })
  expect(headingRow.swRight).toBeGreaterThan(headingRow.h1Right)
  // At the right end of the row: nothing but the page's own side padding beyond it.
  expect(headingRow.rightGap).toBeLessThanOrEqual(headingRow.sidePadding + 1)
  expect(Math.abs(headingRow.swCenterY - headingRow.h1CenterY)).toBeLessThanOrEqual(2)
  expect(headingRow.swWidth).toBeGreaterThanOrEqual(44)
  expect(headingRow.swHeight).toBeGreaterThanOrEqual(44)

  await page
    .locator('.home')
    .getByRole('button', { name: /due soon/ })
    .first()
    .click()
  await page.waitForTimeout(1200)
  const gap = await page.evaluate(() => {
    const heads = Array.from(document.querySelectorAll('.group-head'), (el) =>
      el.getBoundingClientRect(),
    )
      .filter((box) => box.top >= -0.5)
      .sort((a, b) => a.top - b.top)
    const head = heads[0]!
    const seen: string[] = []
    for (let y = 0; y < head.top; y += 1) {
      const el = document.elementFromPoint(document.documentElement.clientWidth / 2, y)
      seen.push(`${y}:${el?.closest('.tk') ? 'ticket' : (el?.className ?? '')}`)
    }
    return { top: head.top, seen }
  })
  expect(gap.top).toBeLessThanOrEqual(0.5)
  expect(gap.seen.filter((s) => s.endsWith('ticket'))).toEqual([])
})

test('a deeper screen has an in-flow Back and theme row with no bar styling that scrolls away', async ({
  page,
}) => {
  await page.goto('/area/insurance')
  await expect(page.locator('#main h1')).toBeVisible()
  const row = await page.evaluate(() => {
    const bar = document.querySelector<HTMLElement>('.toolbar')!
    const style = getComputedStyle(bar)
    const back = bar.querySelector('.back-control')!.getBoundingClientRect()
    const sw = bar.querySelector('.theme-switch')!.getBoundingClientRect()
    return {
      position: style.position,
      backgroundColor: style.backgroundColor,
      backdropFilter: style.backdropFilter,
      boxShadow: style.boxShadow,
      hasTitle: bar.querySelector('.tool-title') !== null,
      backLeft: back.left,
      backHeight: back.height,
      swLeft: sw.left,
      swHeight: sw.height,
      initialTop: bar.getBoundingClientRect().top,
    }
  })
  expect(row.position).toBe('static')
  expect(row.backgroundColor).toMatch(/rgba\(0,\s*0,\s*0,\s*0\)|transparent/)
  expect(row.backdropFilter).toBe('none')
  expect(row.boxShadow).toBe('none')
  expect(row.hasTitle).toBe(false)
  expect(row.backLeft).toBeLessThan(row.swLeft)
  expect(row.backHeight).toBeGreaterThanOrEqual(44)
  expect(row.swHeight).toBeGreaterThanOrEqual(44)

  // The heading shows before the papers do, and a page that short cannot scroll yet.
  await page.waitForFunction(() => {
    const main = document.querySelector<HTMLElement>('.window-main')!
    return main.scrollHeight > main.clientHeight
  })
  const scrolledTop = await page.evaluate(() => {
    const main = document.querySelector<HTMLElement>('.window-main')!
    main.scrollTop = 120
    return document.querySelector<HTMLElement>('.toolbar')!.getBoundingClientRect().top
  })
  expect(scrolledTop).toBeLessThan(row.initialTop)
})
