/// <reference lib="dom" />
// Checking a doctor's visit, on both phones and the wide screen. The visits are made up by hand
// (scripts/fixture-visits.ts) and the fixture API keeps each browser's answers.
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'

import { expect, test } from './fixtures.ts'
import { FIXTURE_PORT } from './env.ts'

test.use({ serviceWorkers: 'block' })

test.beforeEach(async ({ context }) => {
  const url = `http://127.0.0.1:${FIXTURE_PORT}`
  await context.addCookies([
    { name: 'visits', value: '1', url },
    { name: 'vrun', value: randomUUID(), url },
  ])
})

const summary = (page: Page, key: string) => page.locator(`[data-key="${key}"] summary`)
const save = (page: Page) => page.getByRole('button', { name: 'Save the note' })

/** Every control on the page that shows, as [what it says, its width, its height]. */
async function smallControls(page: Page): Promise<string[]> {
  return page
    .locator('.visit :is(button, summary, a, label:has(input), input:not([type=checkbox]))')
    .evaluateAll((all) =>
      all.flatMap((el) => {
        const box = el.getBoundingClientRect()
        if (box.width === 0 || box.height === 0) return []
        return box.height < 43.5 ? [`${el.textContent?.trim().slice(0, 40)} ${box.height}`] : []
      }),
    )
}

/** What runs off the side, the strip's own scroll aside. */
async function offTheSide(page: Page): Promise<string[]> {
  const width = page.viewportSize()!.width
  return page.locator('.visit *').evaluateAll(
    (all, wide) =>
      all.flatMap((el) => {
        if (el.closest('.visit-strip') !== null && !el.matches('.visit-strip')) return []
        const box = el.getBoundingClientRect()
        if (box.width === 0) return []
        return box.right > wide + 0.5 || box.left < -0.5
          ? [`${el.tagName} ${el.className} ${box.left} ${box.right}`]
          : []
      }),
    width,
  )
}

// Where the page has just moved something itself, it takes no tap for half a second: a person is
// slower than that, and the test waits as long.
const settled = (page: Page) => page.waitForTimeout(600)

test('a whole visit by keyboard only', async ({ page, browserName }) => {
  // WebKit on a Mac moves to buttons and links with Option.
  const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab'
  await page.goto('/visits/doc-visit')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText("Ravi's visit")
  await expect(save(page)).toBeDisabled()

  const to = async (target: ReturnType<Page['locator']>) => {
    for (let i = 0; i < 120; i += 1) {
      if (await target.evaluate((el) => el === document.activeElement)) return
      await page.keyboard.press(tab)
    }
    throw new Error('not reached by keyboard')
  }
  await to(summary(page, 'a1'))
  await page.keyboard.press('Enter')
  const answers: [string, string][] = [
    ['a1', 'Stopped'],
    ['a2', 'Telma 80'],
    ['a4', 'Stopped'],
    ['a6', 'Methylcobalamin with Alpha Lipoic Acid 1500'],
    ['a7', 'Not sure, ask the doctor'],
    // A medicine that nothing prints, in a line that was not heard well.
    ['c1', 'Nothing for the note'],
    ['t1', 'Keep'],
    ['n1', 'Keep 30 December'],
    ['l1', 'Nothing else was stopped or changed'],
  ]
  for (const [at, [key, words]] of answers.entries()) {
    const row = page.locator(`[data-key="${key}"]`)
    await expect(row.locator('details')).toHaveAttribute('open', '')
    await to(row.locator('.visit-answers').getByRole('button', { name: words, exact: true }))
    await page.keyboard.press('Enter')
    // The focus is on the next row that asks, which is open already.
    const next = answers[at + 1]
    if (next !== undefined) await expect(summary(page, next[0])).toBeFocused()
  }
  await expect(save(page)).toBeFocused()
  // Back from there to a medicine by its name, and to the last question by the answer.
  const last = page.locator('[data-key="l1"]')
  await page.keyboard.press(`Shift+${tab}`)
  while (!(await summary(page, 'l1').evaluate((el) => el === document.activeElement)))
    await page.keyboard.press(`Shift+${tab}`)
  await page.keyboard.press('Enter')
  await to(last.getByRole('button', { name: 'Take this answer back' }))
  await page.keyboard.press('Enter')
  await expect(save(page)).toBeDisabled()
  while (!(await summary(page, 'l1').evaluate((el) => el === document.activeElement)))
    await page.keyboard.press(`Shift+${tab}`)
  await to(last.getByRole('button', { name: /^Telma 80.*, look again$/ }))
  await page.keyboard.press('Enter')
  await expect(summary(page, 'a2')).toBeFocused()
  await to(page.locator('[data-key="a2"]').getByRole('button', { name: 'Stopped', exact: true }))
  await page.keyboard.press('Enter')
  await expect(summary(page, 'l1')).toBeFocused()
  await expect(last.locator('dl > div', { hasText: /^Stopped/ })).toContainText('Telma 80')
  await to(last.getByRole('button', { name: 'Nothing else was stopped or changed' }))
  await page.keyboard.press('Enter')
  await expect(save(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByText('Checked by Asha on 23 November.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save the note' })).toHaveCount(0)
})

test('answers are still there after a reload', async ({ page }) => {
  await page.goto('/visits/doc-visit')
  await summary(page, 'a2').click()
  await page.getByRole('button', { name: 'Telma 80', exact: true }).click()
  await expect(summary(page, 'a2')).toContainText('As heard')
  await settled(page)
  await page.getByRole('checkbox', { name: 'I came for my routine BP check' }).check()
  await expect(page.getByText(/answers left/)).toBeVisible()
  await page.reload()
  await expect(summary(page, 'a2')).toContainText('As heard')
  await expect(summary(page, 'a2')).toContainText('Telma 80')
  await expect(page.getByRole('checkbox', { name: 'I came for my routine BP check' })).toBeChecked()
})

test('the controls are a thumb high', async ({ page }) => {
  await page.goto('/visits/doc-visit')
  await expect(summary(page, 'a1')).toBeVisible()
  expect(await smallControls(page)).toEqual([])
  for (const key of ['a2', 'a4', 't1', 'n1']) {
    await summary(page, key).click()
    expect(await smallControls(page)).toEqual([])
  }
  // "The name is wrong" comes with a stop only.
  await settled(page)
  await summary(page, 'a4').click()
  await page.locator('[data-key="a4"]').getByRole('button', { name: 'Stopped' }).click()
  await expect(summary(page, 'a4')).toContainText('Stopped')
  await settled(page)
  await summary(page, 'a4').click()
  await expect(page.getByRole('button', { name: 'The name is wrong' })).toBeVisible()
  expect(await smallControls(page)).toEqual([])
  await settled(page)
  await summary(page, 'a2').click()
  await settled(page)
  await page.getByRole('button', { name: 'Something else' }).click()
  await settled(page)
  await page.getByRole('button', { name: 'Add a medicine' }).click()
  expect(await smallControls(page)).toEqual([])
})

test('nothing runs off the side at 375 px, with eight rows and a long name', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/visits/doc-visit')
  await expect(page.locator('[data-key^="a"]')).toHaveCount(8)
  expect(await offTheSide(page)).toEqual([])
  for (const key of ['a1', 'a6', 'n1']) {
    await summary(page, key).click()
    expect(await offTheSide(page)).toEqual([])
  }
})

test('of ten lines the three that matter show, and the answers are on the screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 780 })
  await page.goto('/visits/doc-visit-lines')
  const row = page.locator('[data-key="a1"]')
  const answers = row.locator('.visit-answers')
  /** How far the answers reach under the bar at the bottom, or the end of the screen. */
  const under = async (at = answers) => {
    const { y, height } = (await at.boundingBox())!
    const bar = page.locator('.bottom-bar')
    const end = (await bar.isVisible()) ? (await bar.boundingBox())!.y : 780
    return y + height - end
  }
  await summary(page, 'a1').click()
  await expect(row.locator('q')).toHaveCount(3)
  expect(await under()).toBeLessThanOrEqual(0)
  await expect(summary(page, 'a1')).toBeInViewport({ ratio: 1 })
  await settled(page)
  // The same for the next row, opened by the page after an answer.
  await answers.getByRole('button', { name: 'Telma 40 mg' }).click()
  await expect(summary(page, 'a2')).toBeFocused()
  expect(await under(page.locator('[data-key="a2"] .visit-answers'))).toBeLessThanOrEqual(0)
  await settled(page)
  // By keyboard: opened, shut, and the focus stays on the button.
  await summary(page, 'a1').click()
  const more = row.getByRole('button', { name: '7 more lines from the visit' })
  await expect(row.getByText('The doubt may come from one of these.')).toBeVisible()
  await more.focus()
  await page.keyboard.press('Enter')
  const fewer = row.getByRole('button', { name: 'Show fewer lines' })
  await expect(fewer).toBeFocused()
  await expect(row.locator('q')).toHaveCount(10)
  expect(await smallControls(page)).toEqual([])
  expect(await offTheSide(page)).toEqual([])
  await page.keyboard.press('Enter')
  await expect(more).toBeFocused()
  await expect(row.locator('q')).toHaveCount(3)
})

test('one medicine under two names is once in the note, and never nowhere', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 780 })
  await page.goto('/visits/doc-visit-pair')
  await expect(summary(page, 'a2')).toContainText('Same medicine?')
  await summary(page, 'a3').click()
  const [heard, onPaper] = [page.locator('[data-key="a2"]'), page.locator('[data-key="a3"]')]
  await expect(onPaper.getByText(/^amlodipine 5 mg was heard and is not printed\./)).toBeVisible()
  await expect(onPaper.locator('.visit-cut')).toBeVisible()
  await expect(onPaper.getByRole('button', { name: /^Play/ })).toHaveCount(0)
  expect(await smallControls(page)).toEqual([])
  expect(await offTheSide(page)).toEqual([])
  await settled(page)
  await onPaper.getByRole('button', { name: 'Same as amlodipine 5 mg' }).click()
  // The question goes on after it: the last one, and then round to the other row.
  await expect(summary(page, 'l1')).toBeFocused()
  await settled(page)
  await summary(page, 'a2').click()
  await settled(page)
  await heard.getByRole('button', { name: 'Same as Amlong 5 mg' }).click()
  await expect(summary(page, 'l1')).toBeFocused()
  await settled(page)
  await page.getByRole('button', { name: 'Nothing else was stopped or changed' }).click()
  await expect(save(page)).toBeFocused()
  await expect(save(page)).toHaveAttribute('aria-disabled', 'true')
  await expect(page.getByText('2 to check')).toBeVisible()
  await expect(
    page.getByText(
      'Amlong 5 mg may be missing from the note: its row says that it is another one. Keep it on one of the rows.',
    ),
  ).toBeVisible()
  expect(await smallControls(page)).toEqual([])
  expect(await offTheSide(page)).toEqual([])
  await settled(page)
  await page.getByRole('button', { name: 'Look again' }).click()
  // To the printed one: as printed is the way out that always works.
  await expect(summary(page, 'a3')).toBeFocused()
  await settled(page)
  await onPaper.getByRole('button', { name: 'Amlong 5 mg', exact: true }).click()
  await expect(save(page)).toBeFocused()
  await expect(page.getByText(/may be missing from the note/)).toHaveCount(0)
  await settled(page)
  await save(page).click()
  await expect(page.getByText(/^Checked by Asha/)).toBeVisible()
})

test('sixteen lines beside the last question, five of them in sight', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 780 })
  await page.goto('/visits/doc-visit-sixteen')
  const last = page.locator('[data-key="l1"]')
  await summary(page, 'l1').click()
  await expect(last.locator('q')).toHaveCount(5)
  await settled(page)
  await last.getByRole('button', { name: '11 more lines from the visit' }).click()
  await expect(last.locator('q')).toHaveCount(16)
  expect(await smallControls(page)).toEqual([])
  expect(await offTheSide(page)).toEqual([])
  await settled(page)
  await last.getByRole('button', { name: 'Show fewer lines' }).click()
  await settled(page)
  // The Mac takes it only with the numbers of all sixteen.
  await last.getByRole('button', { name: 'Nothing else was stopped or changed' }).click()
  await expect(save(page)).toBeFocused()
  await settled(page)
  await save(page).click()
  await expect(page.getByText(/^Checked by Asha/)).toBeVisible()
  await expect(page.getByText('Nothing else')).toHaveCount(0)
  await settled(page)
  await page.getByText('Lines that were in sight at the last question').click()
  await expect(page.getByRole('button', { name: '11 more lines from the visit' })).toBeVisible()
  expect(await offTheSide(page)).toEqual([])
})

test('the last question reads back a name of 40 letters, also with twice the text', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/visits/doc-visit')
  const long = 'Methylcobalaminpyridoxinefolicacidalphal'
  expect(long).toHaveLength(40)
  await page.getByRole('button', { name: 'Add a medicine' }).click()
  await page.getByLabel('Name').fill(long)
  await settled(page)
  await page.locator('.visit-add').getByRole('button', { name: 'Taking it' }).click()
  await expect(page.locator('summary', { hasText: long })).toBeVisible()
  await settled(page)
  await summary(page, 'l1').click()
  await expect(page.getByRole('button', { name: `${long}, look again` })).toBeVisible()
  expect(await offTheSide(page)).toEqual([])
  expect(await smallControls(page)).toEqual([])
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%'
  })
  expect(await offTheSide(page)).toEqual([])
  expect(await smallControls(page)).toEqual([])
})

test('the parts of the note read back stand further apart than the lines of one', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/visits/doc-visit')
  await expect(save(page)).toBeVisible()
  for (const name of ['Rosuvas', 'Dytor', 'Thyronorm']) {
    await page.getByRole('button', { name: 'Add a medicine' }).click()
    await page.locator('.visit-add').getByLabel('Name').fill(name)
    await settled(page)
    await page.locator('.visit-add').getByRole('button', { name: 'Taking it' }).click()
    await expect(page.locator('summary', { hasText: name })).toBeVisible()
    await settled(page)
  }
  await summary(page, 'l1').click()
  await expect(page.getByRole('button', { name: 'Dytor, look again' })).toBeVisible()
  // The white between two lines of names, and from the last of them to the next label.
  const [inside, between, indent] = await page.locator('.visit-read').evaluate((list) => {
    const boxes = (el: Element) => Array.from(el.getClientRects())
    const parts = Array.from(list.children).map((part) => ({
      label: part.querySelector('dt')!.getBoundingClientRect(),
      names: Array.from(part.querySelectorAll('u')).flatMap(boxes),
    }))
    const at = parts.findIndex(({ names }) => names.some(({ top }) => top >= names[0]!.bottom))
    const { names } = parts[at]!
    const second = names.find(({ top }) => top >= names[0]!.bottom)!
    const end = Math.max(...names.map(({ bottom }) => bottom))
    const { label } = parts[at + 1]!
    return [second.top - names[0]!.bottom, label.top - end, names[0]!.left - label.left]
  })
  expect(inside).toBeGreaterThan(0)
  expect(between).toBeGreaterThan(1.3 * inside!)
  expect(indent).toBeCloseTo(0, 0)
})

test('the printed row can be read', async ({ page }) => {
  await page.goto('/visits/doc-visit')
  await summary(page, 'a1').click()
  const image = page.getByRole('img', { name: 'Telma 40 mg 1-0-0 30 days' })
  await expect(image).toBeVisible()
  // The page is 2000 px wide as sent; the row is 0.012 of its height.
  await expect
    .poll(() =>
      image.evaluate((el: HTMLImageElement) => 0.012 * el.naturalHeight * (el.width / 2000)),
    )
    .toBeGreaterThanOrEqual(15.5)
  // From the name: the strip starts at its left end, and what is cut off scrolls.
  const strip = page.locator('.visit-strip')
  expect(await strip.evaluate((el) => el.scrollLeft)).toBe(0)
  await strip.getByRole('link').click()
  await expect(page).toHaveURL(/\/doc\/doc-rx\?page=1/)
  await page.goBack()
  await expect(page.locator('[data-key="a1"] details')).toHaveAttribute('open', '')
  await expect(summary(page, 'a1')).toBeInViewport()
})

test('a clip plays and stops by itself', async ({ page }) => {
  await page.goto('/visits/doc-visit')
  await summary(page, 'a1').click()
  await page.locator('[data-key="a1"]').getByRole('button', { name: 'Play 4 s' }).first().click()
  const audio = page.locator('audio')
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0, {
    timeout: 8_000,
  })
  expect(await audio.evaluate((el: HTMLAudioElement) => el.paused)).toBe(true)
  expect(await audio.evaluate((el: HTMLAudioElement) => el.currentTime)).toBeGreaterThanOrEqual(
    15.4,
  )
})

test('dark, without motion and with twice the text', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.goto('/visits/doc-visit')
  await summary(page, 'a1').click()
  const body = page.locator('[data-key="a1"] .visit-body')
  expect(await body.evaluate((el) => getComputedStyle(el).animationName)).toBe('none')
  // The printed page stays light.
  expect(
    await page.locator('.visit-cut').evaluate((el) => getComputedStyle(el).backgroundColor),
  ).toBe('rgb(255, 254, 251)')
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%'
  })
  expect(await offTheSide(page)).toEqual([])
})

test('a visit with no prescription and no day', async ({ page }) => {
  await page.goto('/visits/doc-visit-plain')
  await expect(page.getByText(/No prescription is filed for this visit/)).toBeVisible()
  await expect(
    page.getByText('Day not known. Arca used the day the recording arrived.'),
  ).toBeVisible()
  await page.getByLabel('Day of the visit').fill('2026-11-19')
  await page.getByRole('button', { name: 'Set the day' }).click()
  await expect(page.getByText('19 November 2026')).toBeVisible()
})

test('a failed part, doubted lines and two next visits', async ({ page }) => {
  await page.goto('/visits/doc-visit-failed')
  await expect(page.getByText(/^Arca understood 3 of 5 lines of this visit\./)).toBeVisible()
  await expect(page.getByText('Not all could be read')).toBeVisible()
  await expect(
    page.getByRole('region', { name: 'Tests' }).getByText('Arca could not read this part.'),
  ).toBeVisible()
  await expect(page.getByText('1 more line that may only be noise')).toBeVisible()
  await page.getByRole('button', { name: 'Nothing is missing' }).click()
  await expect(summary(page, 'c2')).toBeFocused()
  // The page opened this row itself, and holds its buttons for half a second.
  await page.waitForTimeout(600)
  await page.getByRole('button', { name: 'A medicine to stop' }).click()
  await page.getByLabel('Name').fill('Aspirin')
  await settled(page)
  await page.getByRole('button', { name: 'Use this' }).click()
  await expect(summary(page, 'c2')).toContainText('Stopped')
  await expect(summary(page, 'c3')).toBeFocused()
  expect(await offTheSide(page)).toEqual([])
})

test('one strength of a row that has two is stopped as a line of its own', async ({ page }) => {
  await page.goto('/visits/doc-visit-again')
  await expect(summary(page, 'a1')).toContainText('Telma')
  await page.getByRole('button', { name: 'Add a medicine' }).click()
  await settled(page)
  const form = page.locator('.visit-add')
  await form.getByLabel('Name').fill('Telma')
  await form.getByLabel('Strength').fill('40')
  await form.getByRole('button', { name: 'Stopped' }).click()
  const added = page.locator('[data-key^="added"] summary')
  await expect(added).toContainText('Telma 40')
  await expect(added).toContainText('Stopped')
  // The row still asks.
  await expect(summary(page, 'a1')).toContainText('Stopped?')
  expect(await offTheSide(page)).toEqual([])
})

test('a save refused because the visit changed reads it again', async ({ page }) => {
  await page.route('**/v1/visits/doc-visit-plain/confirm', (route) =>
    route.fulfill({
      status: 409,
      json: { detail: 'Something changed since you looked. Look once more, then save the note.' },
    }),
  )
  await page.goto('/visits/doc-visit-plain')
  await summary(page, 'a1').click()
  await page.getByRole('button', { name: 'Dolo 650', exact: true }).click()
  await expect(summary(page, 'l1')).toBeFocused()
  await settled(page)
  await page.getByRole('button', { name: 'Nothing else was stopped or changed' }).click()
  await expect(save(page)).toBeFocused()
  await settled(page)
  await save(page).click()
  await expect(page.getByRole('alert')).toContainText('Something changed since you looked.')
})

test('an answer that somebody else was faster with is said, and theirs stands', async ({
  page,
  context,
}) => {
  await page.goto('/visits/doc-visit')
  await summary(page, 'a2').click()
  const other = await context.newPage()
  await other.goto('/visits/doc-visit')
  await summary(other, 'a2').click()
  await other.locator('[data-key="a2"]').getByRole('button', { name: 'Stopped' }).click()
  await expect(summary(other, 'a2')).toContainText('Stopped')
  await other.close()
  const row = page.locator('[data-key="a2"]')
  await row.getByRole('button', { name: 'Telma 80', exact: true }).click()
  await expect(row.getByText('This line was answered meanwhile.')).toBeVisible()
  await expect(row.getByText('was not saved: Telma 80.')).toBeVisible()
  await expect(summary(page, 'a2')).toContainText('Stopped')
  expect(await smallControls(page)).toEqual([])
  expect(await offTheSide(page)).toEqual([])
  await settled(page)
  await row.getByRole('button', { name: 'Look again' }).click()
  await expect(page.getByText('was not saved')).toHaveCount(0)
  await settled(page)
  await row.getByRole('button', { name: 'Telma 80', exact: true }).click()
  await expect(summary(page, 'a2')).toContainText('As heard')
})

test('a medicine whose reply was lost is added once, and a corrected one is said', async ({
  page,
}) => {
  await page.goto('/visits/doc-visit-plain')
  await expect(save(page)).toBeVisible()
  // The Mac takes what is sent, and nothing comes back.
  await page.route('**/v1/visits/doc-visit-plain/lines', async (route) => {
    await route.fetch()
    await route.abort()
  })
  await page.route('**/v1/visits/doc-visit-plain', (route) => route.abort())
  const form = page.locator('.visit-add')
  await form.getByRole('button', { name: 'Add a medicine' }).click()
  await form.getByLabel('Name').fill('Aspirin')
  await settled(page)
  await form.getByRole('button', { name: 'Taking it' }).click()
  await expect(form.getByText('Your answer for Aspirin was not saved: Taking it.')).toBeVisible()
  await page.unrouteAll({ behavior: 'wait' })
  await form.getByLabel('Strength').fill('75')
  await settled(page)
  await form.getByRole('button', { name: 'Taking it' }).click()
  await expect(form.getByText('was not saved: Taking it, 75.')).toBeVisible()
  await settled(page)
  await form.getByRole('button', { name: 'Taking it' }).click()
  // It is a row by now: the strength stands in the row's own form, and is sent from there.
  const row = page.locator('details[open]')
  await expect(row.locator('summary')).toContainText('Aspirin')
  await expect(row.getByLabel('Strength')).toHaveValue('75')
  await settled(page)
  await row.getByRole('button', { name: 'Use this' }).click()
  await expect(page.locator('summary', { hasText: 'Aspirin 75' })).toHaveCount(1)
  await expect(page.locator('summary', { hasText: 'Aspirin' })).toHaveCount(1)
  await expect(page.getByText('was not saved')).toHaveCount(0)
})

test('an answer from before the prescription is said, and not applied', async ({ page }) => {
  await page.goto('/visits/doc-visit-again')
  await summary(page, 'a1').click()
  await expect(page.getByText('Earlier answer: Telma 80, stopped.')).toBeVisible()
  await expect(summary(page, 'a1')).not.toContainText('As heard')
})

test('the saved note of six medicines is about two screens long', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/visits/doc-visit-long')
  await expect(page.getByText('In the recording (10)')).toBeVisible()
  await expect(page.getByText(/Checked by/)).toBeVisible()
  const height = await page.evaluate(() => {
    const main = document.querySelector('.visit')!
    return main.getBoundingClientRect().height
  })
  expect(height).toBeLessThanOrEqual(2 * 812)
})

test('the printed row is cut at its own height, and is still a thumb to tap', async ({ page }) => {
  await page.goto('/visits/doc-visit')
  await summary(page, 'a1').click()
  const cut = page.locator('.visit-cut')
  await expect(page.locator('.visit-cut img')).toHaveAttribute('style', /translate/)
  const heights = await cut.evaluate((el: HTMLElement) => ({
    shown: el.getBoundingClientRect().height,
    place: Number.parseFloat(el.style.height),
    reach: el.closest('a')!.getBoundingClientRect().height,
  }))
  expect(heights.shown).toBeCloseTo(heights.place, 0)
  expect(heights.reach).toBeGreaterThanOrEqual(43.9)
})

test('a kept line is called by its medicine, and says the earlier answer', async ({ page }) => {
  await page.goto('/visits/doc-visit-kept')
  await expect(summary(page, 'c2')).toContainText('Ecosprin')
  await summary(page, 'c2').click()
  await expect(page.getByText('Earlier answer: Ecosprin 75 mg, stopped.')).toBeVisible()
  await page.goto('/visits/doc-visit-twice')
  await expect(summary(page, 'a1')).toContainText('Which strength?')
  await summary(page, 'a1').click()
  await expect(
    page.getByText('The prescription also prints another strength of this medicine.'),
  ).toBeVisible()
  await page.goto('/visits/doc-visit-renamed')
  await summary(page, 'a1').click()
  await expect(page.getByText('Earlier answer: Atorvas, stopped.')).toBeVisible()
})

test('a stop beside two names asks which one', async ({ page }) => {
  await page.goto('/visits/doc-visit-odd')
  await summary(page, 'a1').click()
  const row = page.locator('[data-key="a1"]')
  await row.locator('.visit-answers').getByRole('button', { name: 'Stopped' }).click()
  const asked = row.getByRole('group', { name: 'Which one was stopped?' })
  await expect(asked.getByRole('button', { name: 'Atorva', exact: true })).toBeFocused()
  await expect(asked.getByRole('button', { name: 'Atorvas', exact: true })).toBeVisible()
  expect(await smallControls(page)).toEqual([])
  expect(await offTheSide(page)).toEqual([])
})

// Two taps on one spot, as a thumb makes them. The second lands on whatever is there by then.
for (const gap of [120, 200, 300])
  test(`two taps ${gap} ms apart answer one medicine`, async ({ page, isMobile }) => {
    for (let go = 0; go < 10; go += 1) {
      await page
        .context()
        .addCookies([
          { name: 'vrun', value: randomUUID(), url: `http://127.0.0.1:${FIXTURE_PORT}` },
        ])
      const sent: string[] = []
      page.removeAllListeners('request')
      page.on('request', (r) => r.method() === 'PUT' && sent.push(r.url()))
      await page.goto('/visits/doc-visit')
      await summary(page, 'a6').click()
      const button = page
        .locator('[data-key="a6"] .visit-answers')
        .getByRole('button', { name: 'Stopped', exact: true })
      await button.scrollIntoViewIfNeeded()
      const box = (await button.boundingBox())!
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
      const tap = () => (isMobile ? page.touchscreen.tap(x, y) : page.mouse.click(x, y))
      await tap()
      await page.waitForTimeout(gap)
      await tap()
      await expect(summary(page, 'a6')).toContainText('Stopped')
      await page.waitForTimeout(300)
      expect(sent).toHaveLength(1)
    }
  })

test('the way there from Home, the Inbox and the recording', async ({ page }) => {
  await page.goto('/inbox')
  await page.getByRole('link', { name: /Ravi's visit, 18 November.*Ready to check/ }).click()
  await expect(page).toHaveURL(/\/visits\/doc-visit$/)
  await page.goto('/doc/doc-visit')
  await page.getByRole('link', { name: 'Check the visit' }).click()
  await expect(page).toHaveURL(/\/visits\/doc-visit$/)
  await page.goto('/')
  const ticket = page.locator('[data-ticket="visit:doc-visit"]')
  await ticket.locator('summary').click()
  await ticket.getByRole('link', { name: 'Check the visit' }).click()
  await expect(page).toHaveURL(/\/visits\/doc-visit$/)
})
