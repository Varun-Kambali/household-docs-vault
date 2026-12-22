/// <reference lib="dom" />
// The phone shell at both presets (scenarios 14, 15 and 35): the bottom bar, the Menu sheet, the
// Back control, the keyboard over search, a turn of the phone with a sheet open, and no sideways
// scroll on any screen. The Android back gesture and a real soft keyboard are on Varun's phone
// checklist; here Escape stands for the platform's close request (it closes a dialog through the
// same `cancel` event), and a shorter window stands for the keyboard (the visual viewport loses
// its lower part either way).
import type { Page } from '@playwright/test'

import { expect, test } from './fixtures.ts'

// The page is served by the fixture API, and no worker may take over mid-test.
test.use({ serviceWorkers: 'block' })

const bar = (page: Page) => page.getByRole('navigation', { name: 'Main' })
const sheet = (page: Page) => page.locator('dialog.sheet[open]')

async function overflow(page: Page): Promise<number> {
  return page.evaluate(() => {
    const main = document.querySelector('.window-main')!
    return main.scrollWidth - main.clientWidth
  })
}

test('the bar has the five places, the current one marked, and Search opens with its field focused', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('#main h1')).toBeVisible()
  await expect(bar(page).locator('a, button')).toHaveText([
    'Home',
    'Search',
    'Add',
    'Coming up',
    'Menu',
  ])
  await expect(bar(page).getByRole('link', { name: 'Home' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await bar(page).getByRole('link', { name: 'Search' }).click()
  await expect(page).toHaveURL(/\/search$/)
  await expect(page.getByRole('searchbox').or(page.locator('input').first())).toBeFocused()
  await expect(bar(page).getByRole('link', { name: 'Search' })).toHaveAttribute(
    'aria-current',
    'page',
  )
})

test('the bar sits on the bottom edge and the page ends above it', async ({ page }) => {
  await page.goto('/')
  await expect(bar(page)).toBeVisible()
  const sizes = await page.evaluate(() => {
    const rect = document.querySelector('.bottom-bar')!.getBoundingClientRect()
    const main = document.querySelector('.main')!
    return {
      bottom: Math.round(rect.bottom),
      inner: window.innerHeight,
      height: rect.height,
      pad: parseFloat(getComputedStyle(main).paddingBottom),
      target: Math.min(
        ...Array.from(document.querySelectorAll('.bar-place')).map(
          (el) => el.getBoundingClientRect().height,
        ),
      ),
    }
  })
  expect(sizes.bottom).toBe(sizes.inner)
  expect(sizes.pad).toBeGreaterThanOrEqual(sizes.height)
  expect(sizes.target).toBeGreaterThanOrEqual(44)
})

test('Menu opens the sheet, Escape closes it with the focus back on Menu, and the screen stays', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('#main h1')).toBeVisible()
  const menu = bar(page).getByRole('button', { name: 'Menu' })
  await menu.click()
  await expect(sheet(page)).toBeVisible()
  await expect(sheet(page).getByRole('heading', { name: 'Menu' })).toBeVisible()
  await expect(sheet(page).getByRole('link', { name: 'Inbox' })).toBeVisible()
  // Home and Coming up are on the bar, not repeated in the sheet.
  await expect(sheet(page).getByRole('link', { name: 'Home', exact: true })).toHaveCount(0)
  expect(await overflow(page)).toBeLessThanOrEqual(0)
  await page.keyboard.press('Escape')
  await expect(sheet(page)).toBeHidden()
  await expect(menu).toBeFocused()
  await expect(page).toHaveURL(/\/$/)
})

test('the Menu fades at its end while more rows follow, and not once the last one shows', async ({
  page,
}) => {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 560 })
  await page.goto('/')
  await bar(page).getByRole('button', { name: 'Menu' }).click()
  const body = sheet(page).locator('.sheet-body')
  const last = sheet(page).locator('.side-list a').last()
  await expect(last).not.toBeInViewport({ ratio: 1 })
  await expect(body).toHaveCSS('mask-image', /linear-gradient/)
  // A row reached by the keyboard stops above the fade, so it can be read.
  const rent = sheet(page).getByRole('link', { name: 'Rent' })
  await rent.focus()
  const under = async () => {
    const [row, box] = [(await rent.boundingBox())!, (await body.boundingBox())!]
    return box.y + box.height - (row.y + row.height)
  }
  await expect.poll(under).toBeGreaterThanOrEqual(63)
  await body.evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await expect(last).toBeInViewport({ ratio: 1 })
  await expect(body).toHaveCSS('mask-image', 'none')
})

test('a Menu that fits on the screen has no fade', async ({ page }) => {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 1000 })
  await page.goto('/')
  await bar(page).getByRole('button', { name: 'Menu' }).click()
  await expect(sheet(page).locator('.side-list a').last()).toBeInViewport({ ratio: 1 })
  await expect(sheet(page).locator('.sheet-body')).toHaveCSS('mask-image', 'none')
})

test('a tap on the backdrop closes the sheet and the focus goes back to Menu', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#main h1')).toBeVisible()
  const menu = bar(page).getByRole('button', { name: 'Menu' })
  await menu.click()
  await expect(sheet(page)).toBeVisible()
  // The top of the window is the backdrop: the sheet leaves at least the safe-area / --space-4
  // top gap open. On Chromium the browser closes it (closedby="any"); on WebKit the app's own
  // click handler does.
  const { width } = page.viewportSize()!
  await page.mouse.click(width / 2, 10)
  await expect(sheet(page)).toBeHidden()
  await expect(menu).toBeFocused()
  await expect(page).toHaveURL(/\/$/)
})

test('no toolbar or search box on a phone tab screen: the bar has the one Search', async ({
  page,
}) => {
  await page.goto('/search')
  await expect(page.locator('input').first()).toBeFocused()
  await expect(page.locator('.toolbar')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Search' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Search' })).toHaveCount(1)
  await expect(page.locator('input:visible')).toHaveCount(1)
})

test('Close closes the sheet, and a place chosen in it closes it and moves on', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('#main h1')).toBeVisible()
  const menu = bar(page).getByRole('button', { name: 'Menu' })
  await menu.click()
  await sheet(page).getByRole('button', { name: 'Close' }).click()
  await expect(sheet(page)).toBeHidden()
  await menu.click()
  await sheet(page).getByRole('link', { name: 'Inbox' }).click()
  await expect(sheet(page)).toBeHidden()
  await expect(page).toHaveURL(/\/inbox$/)
  await expect(page.locator('#main h1')).toBeFocused()
})

test('a paper opened from Coming up starts at its top, with the focus on its title', async ({
  page,
}) => {
  // Reduced motion makes any scroll instant, so a scroll the viewer starts has landed two frames
  // after the first page shows.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/coming-up')
  await expect(page.locator('#main h1')).toBeVisible()
  await page.locator('#main a[href^="/doc/"]').first().click()
  await expect(page).toHaveURL(/\/doc\//)
  await expect(page.getByTestId('page-1')).toBeVisible()
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  )
  await expect(page.locator('#main h1')).toBeFocused()
  // Centring the first page slid the screen down and hid the theme button under the status bar.
  expect(await page.evaluate(() => document.querySelector('.window-main')!.scrollTop)).toBe(0)
})

test('Escape closes a sheet first, and the Back control then walks back a view', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('#main h1')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Back' })).toHaveCount(0)
  await bar(page).getByRole('button', { name: 'Menu' }).click()
  await expect(sheet(page)).toBeVisible()
  await sheet(page).getByRole('link', { name: 'Inbox' }).click()
  await expect(page).toHaveURL(/\/inbox$/)
  await bar(page).getByRole('button', { name: 'Menu' }).click()
  await expect(sheet(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet(page)).toBeHidden()
  await expect(page).toHaveURL(/\/inbox$/)
  const back = page.getByRole('button', { name: 'Back' })
  await expect(back).toBeVisible()
  expect((await back.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await back.click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('button', { name: 'Back' })).toHaveCount(0)
})

test('the browser back button (the Android gesture) walks back a view too', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#main h1')).toBeVisible()
  await bar(page).getByRole('link', { name: 'Add' }).click()
  await expect(page).toHaveURL(/\/add$/)
  await expect(bar(page).getByRole('link', { name: 'Add' })).toHaveAttribute('aria-current', 'page')
  await page.goBack()
  await expect(page).toHaveURL(/\/$/)
})

test('a document opened straight from an address has no history: Back goes Home', async ({
  page,
}) => {
  await page.goto('/doc/doc-pdf?page=1')
  await expect(page.locator('#main h1')).toBeVisible()
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page).toHaveURL(/\/$/)
})

test('the keyboard over search hides the bar, and the bar comes back when it goes', async ({
  page,
}) => {
  await page.goto('/search')
  const field = page.locator('input').first()
  await expect(field).toBeFocused()
  await expect(bar(page)).toBeVisible()
  const { width, height } = page.viewportSize()!
  // A soft keyboard takes about 40 percent of a phone's height.
  await page.setViewportSize({ width, height: Math.round(height * 0.55) })
  await expect(bar(page)).toBeHidden()
  await expect(field).toBeFocused()
  await page.setViewportSize({ width, height })
  await field.blur()
  await expect(bar(page)).toBeVisible()
})

test('turning the phone with the Menu sheet open leaves a page that works', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#main h1')).toBeVisible()
  const { width, height } = page.viewportSize()!
  await bar(page).getByRole('button', { name: 'Menu' }).click()
  await expect(sheet(page)).toBeVisible()
  await page.setViewportSize({ width: height, height: width })
  // Landscape is still the phone layout on both presets (Ruling R47: a touch screen with little
  // height stays a phone). Whichever layout it is, the page is not left stuck: a sheet that is
  // still there fits the window and closes, and one that went with the layout has left nothing open.
  const phone = await page.evaluate(
    () => matchMedia('(max-width: 47.5rem), (pointer: coarse) and (max-height: 32rem)').matches,
  )
  expect(phone).toBe(true)
  await expect(sheet(page)).toBeVisible()
  expect(await overflow(page)).toBeLessThanOrEqual(0)
  const fits = await page.evaluate(() => {
    const panel = document.querySelector('.sheet')!.getBoundingClientRect()
    return panel.left >= 0 && panel.right <= window.innerWidth + 0.5 && panel.top >= 0
  })
  expect(fits).toBe(true)
  await page.keyboard.press('Escape')
  await expect(sheet(page)).toBeHidden()
  await expect(page.locator('#main h1')).toBeVisible()
  await page.setViewportSize({ width, height })
  await expect(bar(page)).toBeVisible()
  await bar(page).getByRole('button', { name: 'Menu' }).click()
  await expect(sheet(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet(page)).toBeHidden()
})

for (const address of [
  '/',
  '/search',
  '/search?q=policy%20number',
  '/add',
  '/inbox',
  '/coming-up',
  '/devices',
  '/area/insurance',
  '/people/p1',
  '/doc/doc-pdf?page=1',
  '/nowhere',
])
  test(`no sideways scroll at ${address}, with the bar and with the sheet open`, async ({
    page,
  }) => {
    await page.goto(address)
    await expect(page.locator('#main h1').first()).toBeVisible()
    await expect(bar(page)).toBeVisible()
    expect(await overflow(page)).toBeLessThanOrEqual(0)
    await bar(page).getByRole('button', { name: 'Menu' }).click()
    await expect(sheet(page)).toBeVisible()
    expect(await overflow(page)).toBeLessThanOrEqual(0)
    const fits = await page.evaluate(() => {
      const panel = document.querySelector('.sheet[open]')!.getBoundingClientRect()
      return panel.left >= 0 && panel.right <= window.innerWidth + 0.5
    })
    expect(fits).toBe(true)
  })
