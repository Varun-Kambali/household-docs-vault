/// <reference lib="dom" />
// Touch targets under (pointer: coarse): every control a person can reach on the main screens is at
// least 44 x 44 px, except a link inside a sentence (WCAG 2.5.8 allows it). The two presets are
// touch devices, so (pointer: coarse) is what they match.
import type { Page } from '@playwright/test'

import { expect, test } from './fixtures.ts'

test.use({ serviceWorkers: 'block' })

const MIN = 44

// What the scan skips, and why (the "inline list"):
// - a link inside a sentence, which WCAG 2.5.8 lets stay the height of its line;
// - the skip link and visually hidden parts, which are not on screen;
// - a checkbox or radio that has a label: the label, which is 44 px tall, is the target, and a tap
//   anywhere on it takes the box;
// - a cited line on a page image, which stops short of 44 px where another cited line is close
//   (WCAG 2.5.8 spacing case, Ruling R49); the test at the end of this file covers it.
async function small(page: Page, within = 'body'): Promise<string[]> {
  return page.evaluate(
    ([min, root]) => {
      const found: string[] = []
      const controls = document
        .querySelector(root!)!
        .querySelectorAll<HTMLElement>(
          'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=checkbox], [role=radio], [tabindex="0"]',
        )
      for (const el of Array.from(controls)) {
        if (el.closest('[inert], [hidden], dialog:not([open])')) continue
        const style = getComputedStyle(el)
        if (style.visibility === 'hidden' || style.display === 'none') continue
        if (el.closest('.visually-hidden, .skip')) continue
        // A cited line: its own test below (a target squeezed by a close neighbour is allowed).
        if (el.classList.contains('outline')) continue
        // A box a person taps through its label: measure the label.
        let target: HTMLElement = el
        if (el instanceof HTMLInputElement && ['checkbox', 'radio'].includes(el.type)) {
          const label = el.closest('label') ?? el.labels?.[0]
          if (label) target = label
        }
        const box = target.getBoundingClientRect()
        if (box.width === 0 || box.height === 0) continue
        if (box.width >= Number(min) - 0.5 && box.height >= Number(min) - 0.5) continue
        // A link inside a sentence stays inline: its line is the sentence's, not a control of its own.
        if (el instanceof HTMLAnchorElement && style.display === 'inline') {
          const rest = (el.parentElement?.textContent ?? '')
            .replace(el.textContent ?? '', '')
            .trim()
          if (rest !== '') continue
        }
        const name = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30)
        found.push(
          `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} "${name}" ${Math.round(box.width)}x${Math.round(box.height)}`,
        )
      }
      return found
    },
    [String(MIN), within] as const,
  )
}

async function settle(page: Page): Promise<void> {
  await page.waitForTimeout(900)
}

const PAGES: [string, string][] = [
  ['Home', '/'],
  ['Search with results', '/search?q=expire'],
  ['Coming up', '/coming-up'],
  ['Inbox', '/inbox'],
  ['Add', '/add'],
  ['a person page', '/people/p1'],
  ['an area page', '/area/insurance'],
  ['a photo in the viewer', '/doc/doc-photo'],
  ['a PDF in the viewer', '/doc/doc-pdf'],
  ['a photo with its cited lines marked', '/doc/doc-photo?lines=0,1,2'],
]

for (const [name, path] of PAGES) {
  test(`${name}: every control is 44 px or an inline link`, async ({ page }) => {
    await page.goto(path)
    await expect(page.locator('#main h1, main h1').first()).toBeVisible()
    await settle(page)
    expect(await small(page)).toEqual([])
  })
}

test('Signed-in devices: every control is 44 px', async ({ page }) => {
  const phone = {
    id: 'd-1',
    name: 'Android phone',
    platform: 'android',
    last_used: '2026-12-09T09:00:00Z',
  }
  await page.route('**/v1/session', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { kind: 'tailnet', device: { ...phone, this_device: true } } })
      : route.fallback(),
  )
  await page.route('**/v1/devices', (route) =>
    route.fulfill({
      json: [
        { ...phone, this_device: true },
        { ...phone, id: 'd-2', name: 'iPhone', platform: 'ios', this_device: false },
      ],
    }),
  )
  await page.goto('/devices')
  await expect(page.getByRole('heading', { level: 1, name: 'Signed-in devices' })).toBeVisible()
  await expect(page.getByText('This device')).toBeVisible()
  await settle(page)
  expect(await small(page)).toEqual([])
})

test('the dialogs: every control is 44 px', async ({ page }) => {
  await page.goto('/inbox')
  await page.getByRole('button', { name: 'Upload a card' }).click()
  await expect(page.locator('dialog.dialog[open]')).toBeVisible()
  expect(await small(page, 'dialog[open]')).toEqual([])
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Secrets file' }).click()
  await expect(page.locator('dialog.dialog[open]')).toBeVisible()
  expect(await small(page, 'dialog[open]')).toEqual([])
})

test('the Menu sheet, with every person unfolded: every control is 44 px', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#main h1')).toBeVisible()
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Menu' }).click()
  const sheet = page.locator('dialog.sheet')
  await expect(sheet).toBeVisible()
  for (const chev of await sheet.locator('button.chev').all()) await chev.click()
  await settle(page)
  expect(await small(page, 'dialog.sheet')).toEqual([])
})

test('a lone cited line is a 44 px target, and close ones share the space without overlapping', async ({
  page,
}) => {
  await page.goto('/doc/doc-photo?lines=0')
  await expect(page.locator('.outline')).toHaveCount(1)
  const lone = (await page.locator('.outline').boundingBox())!
  expect(lone.height).toBeGreaterThanOrEqual(43.5)
  expect(lone.width).toBeGreaterThanOrEqual(43.5)

  await page.goto('/doc/doc-photo?lines=0,1,2,3,5,7,9')
  await expect(page.locator('.outline')).toHaveCount(7)
  await expect(page.locator('.outline-mark')).toHaveCount(7)
  const boxes = await page.locator('.outline').evaluateAll((els) =>
    els.map((el) => {
      const b = el.getBoundingClientRect()
      return { x0: b.left, x1: b.right, y0: b.top, y1: b.bottom }
    }),
  )
  for (const [i, a] of boxes.entries())
    for (const b of boxes.slice(i + 1)) {
      const across = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)
      const down = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0)
      expect(across > 0.5 && down > 0.5).toBe(false)
    }
})
