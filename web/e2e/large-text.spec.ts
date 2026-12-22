/// <reference lib="dom" />
// A person who reads with text at twice the size still has to reach every place in the bar and
// close every sheet. The pages are written in rem, so the root size is what a browser's own
// text-size setting changes.
import type { Page } from '@playwright/test'

import { expect, test } from './fixtures.ts'

test.use({ serviceWorkers: 'block' })

const LONG = 'Venkatanarasimharajuvaripeta Subrahmanyeswara Rao'

async function twiceTheText(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%'
  })
}

/** The left and right edge of the words themselves, not of the box that holds them. */
async function words(page: Page, selector: string): Promise<{ left: number; right: number }[]> {
  return page.locator(selector).evaluateAll((all) =>
    all.map((element) => {
      const range = document.createRange()
      range.selectNodeContents(element)
      const { left, right } = range.getBoundingClientRect()
      return { left, right }
    }),
  )
}

test('every place in the bar is on the screen and none runs into the next', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#main h1')).toBeVisible()
  await twiceTheText(page)
  const width = page.viewportSize()!.width
  const places = await words(page, '.bar-place')
  expect(places).toHaveLength(5)
  for (const [i, place] of places.entries()) {
    expect(place.left).toBeGreaterThanOrEqual(i === 0 ? 0 : places[i - 1]!.right)
    expect(place.right).toBeLessThanOrEqual(width)
  }
})

test('a title of short words is not broken inside a word', async ({ page }) => {
  await page.route(/\/v1\/people$/, (route) =>
    route.fulfill({
      json: [{ id: 'p1', name: 'Ravi Kumar Rao', aliases: [], papers: 7, moving: 0 }],
    }),
  )
  await page.goto('/people')
  await twiceTheText(page)
  await page.getByRole('button', { name: 'Remove Ravi Kumar Rao' }).click()
  const lines = await page.locator('dialog.sheet[open] h2').evaluate((title) => {
    const text = title.firstChild as Text
    const range = document.createRange()
    // How many lines each word is drawn on.
    return [...text.data.matchAll(/\S+/g)].map((word) => {
      range.setStart(text, word.index)
      range.setEnd(text, word.index + word[0].length)
      return `${word[0]} ${range.getClientRects().length}`
    })
  })
  expect(lines).toEqual(['Remove 1', 'Ravi 1', 'Kumar 1', 'Rao? 1'])
})

for (const size of ['as it is', 'twice the size']) {
  test(`a sheet about someone with a long name can be closed, text ${size}`, async ({ page }) => {
    await page.route(/\/v1\/people$/, (route) =>
      route.fulfill({ json: [{ id: 'p1', name: LONG, aliases: [], papers: 7, moving: 0 }] }),
    )
    await page.goto('/people')
    if (size !== 'as it is') await twiceTheText(page)
    await page.getByRole('button', { name: `Change ${LONG}` }).click()
    const sheet = page.locator('dialog.sheet[open]')
    await expect(sheet).toBeVisible()
    const width = page.viewportSize()!.width
    for (const part of await words(page, 'dialog.sheet[open] .sheet-head > *')) {
      expect(part.left).toBeGreaterThanOrEqual(0)
      expect(part.right).toBeLessThanOrEqual(width)
    }
    await sheet.getByRole('button', { name: 'Close' }).click()
    await expect(sheet).toBeHidden()
  })
}
