/// <reference lib="dom" />
// Cited lines on a touch screen (Ruling R49): each line's target is 44 px, but never reaches past
// the midpoint to a neighbour it overlaps sideways, so a tap on a line's own centre goes to that
// line. The fixture page has 43 lines, many one above another in the same column.
import { expect, test } from './fixtures.ts'

test.use({ serviceWorkers: 'block' })

const CITED = Array.from({ length: 24 }, (_, i) => i)
const ALL = CITED.join(',')

test('a tap on each cited line goes to that line', async ({ page }) => {
  test.setTimeout(90_000) // 25 page loads, one after another: 15 s alone, twice that on a busy machine
  await page.goto(`/doc/doc-photo?lines=${ALL}`)
  await expect(page.locator('.outline').first()).toBeVisible()
  await expect(page.locator('.outline')).toHaveCount(CITED.length)
  const wrong: string[] = []
  for (const idx of CITED) {
    await page.goto(`/doc/doc-photo?lines=${ALL}`)
    const mark = page.locator('.outline-mark').nth(idx)
    await mark.scrollIntoViewIfNeeded()
    const box = (await mark.boundingBox())!
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
    await page.waitForTimeout(150)
    const got = new URL(page.url()).searchParams.get('lines')
    if (got !== String(idx)) wrong.push(`line ${idx} -> ${got}`)
  }
  expect(wrong).toEqual([])
})
