/// <reference lib="dom" />
// A ticket's closed line on a phone keeps its title and its need readable: owners show as dots,
// their names stay for a screen reader, so four guessed owners cannot squeeze the title to "Ex...",
// and a date ("in 24 days") is never the part that gets cut.
import { expect, test } from './fixtures.ts'

test.use({ serviceWorkers: 'block' })

test('owners on a ticket line are dots on a phone, and the title keeps its room', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.home .tk').first()).toBeVisible()
  const lines = await page.evaluate(() =>
    Array.from(document.querySelectorAll('.home .tk-sum')).map((sum) => {
      const title = sum.querySelector<HTMLElement>('.tk-title')!
      const names = Array.from(sum.querySelectorAll<HTMLElement>('.tk-owners .own > span')).filter(
        (span) => !span.classList.contains('pd') && !span.classList.contains('visually-hidden'),
      )
      return {
        title: title.textContent,
        // A long title may end in an ellipsis, but it keeps room for a word or two.
        squeezed: title.clientWidth < Math.min(title.scrollWidth, 80),
        dateCut: Array.from(sum.querySelectorAll<HTMLElement>('.tk-need')).some(
          (need) => need.dataset.status !== 'answer' && need.scrollWidth > need.clientWidth,
        ),
        owners: names.length,
        namesShown: names.filter((span) => span.getBoundingClientRect().width > 1).length,
        namesRead: names.map((span) => span.textContent).join(' '),
      }
    }),
  )
  const withOwners = lines.filter((line) => line.owners > 0)
  expect(withOwners.length).toBeGreaterThan(0)
  for (const line of withOwners) {
    expect(line.namesShown, `${line.title}: owner names drawn on the line`).toBe(0)
    expect(line.namesRead.length).toBeGreaterThan(0)
  }
  expect(lines.filter((line) => line.squeezed).map((line) => line.title)).toEqual([])
  expect(lines.filter((line) => line.dateCut).map((line) => line.title)).toEqual([])
})
