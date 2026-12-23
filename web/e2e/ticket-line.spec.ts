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

test('the date in an open ticket is there to its last digit', async ({ page }) => {
  // Far enough ahead for the longest words: "Runs out in 90 days · 23 Mar 2027".
  const due = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10)
  await page.route('**/v1/coming-up*', async (route) => {
    const body = (await (await route.fetch()).json()) as { reminders: Record<string, unknown>[] }
    const reminders = body.reminders.map((r) => ({ ...r, due }))
    return route.fulfill({ json: { ...body, reminders } })
  })
  await page.goto('/people/p1')
  await expect(page.locator('.pp-needs .tk').first()).toBeVisible()
  const cut = await page.evaluate(() => {
    document.querySelectorAll<HTMLDetailsElement>('.tk details').forEach((d) => (d.open = true))
    return Array.from(document.querySelectorAll<HTMLElement>('.pp-needs .tk-status .tag')).map(
      (tag) => ({
        words: tag.textContent,
        over: Math.round(
          tag.getBoundingClientRect().right -
            tag.closest('.pp-needs')!.getBoundingClientRect().right,
        ),
      }),
    )
  })
  expect(cut.some((tag) => tag.words?.includes('90 days'))).toBe(true)
  expect(cut.filter((tag) => tag.over > 0)).toEqual([])
})
