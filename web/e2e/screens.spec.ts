/// <reference lib="dom" />
// Phone screen sweep across every route at 360 px (Galaxy S24) and 393 px (iPhone 15):
// no visible text under 12 px (--text-cap), no sideways scroll at rest on the document or main
// column, and the Search answer stacks its page image below its value.
import type { Page } from '@playwright/test'

import { signedInWithTwoDevices } from './devices.ts'
import { expect, test } from './fixtures.ts'

test.use({ serviceWorkers: 'block' })

const MIN_FONT_PX = 12
const MIN_TEXT_NODES = 10

async function waitForPageReady(page: Page, readySelector?: string): Promise<void> {
  await expect(page.locator('#main h1, main h1').first()).toBeVisible()
  if (readySelector !== undefined) {
    await expect(page.locator(readySelector).first()).toBeVisible()
  }
  await expect(
    page.locator(
      '#main .region-loading, main .region-loading, #main [aria-busy="true"], main [aria-busy="true"]',
    ),
  ).toHaveCount(0)
  await page.waitForTimeout(150)
}

async function smallText(
  page: Page,
  route: string,
): Promise<{ offenders: string[]; checked: number }> {
  return page.evaluate(
    ([min, path]) => {
      const offenders: string[] = []
      let checked = 0
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      let current = walker.nextNode()
      while (current !== null) {
        const text = (current.nodeValue ?? '').trim()
        const parent = current.parentElement
        if (
          text !== '' &&
          parent !== null &&
          !parent.closest('[inert], [hidden], dialog:not([open]), .visually-hidden, .skip')
        ) {
          const style = getComputedStyle(parent)
          if (
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            Number(style.opacity) > 0
          ) {
            const range = document.createRange()
            range.selectNodeContents(current)
            const rects = Array.from(range.getClientRects())
            const visible = rects.some((rect) => rect.width > 1 && rect.height > 1)
            if (visible) {
              checked += 1
              const size = parseFloat(style.fontSize)
              if (size < Number(min)) {
                const cls = String(parent.className).trim().split(/\s+/).filter(Boolean).join('.')
                const where =
                  cls === ''
                    ? parent.tagName.toLowerCase()
                    : `${parent.tagName.toLowerCase()}.${cls}`
                offenders.push(`${path} ${where} "${text.slice(0, 40)}" ${size}px`)
              }
            }
          }
        }
        current = walker.nextNode()
      }
      return { offenders, checked }
    },
    [String(MIN_FONT_PX), route] as const,
  )
}

async function overflow(
  page: Page,
): Promise<{ doc: number; main: number; docWidth: number; mainWidth: number }> {
  return page.evaluate(() => {
    const root = document.scrollingElement!
    const main = document.querySelector<HTMLElement>('.window-main')!
    return {
      doc: root.scrollWidth - root.clientWidth,
      main: main.scrollWidth - main.clientWidth,
      docWidth: root.clientWidth,
      mainWidth: main.clientWidth,
    }
  })
}

async function expectHealthyScreen(page: Page, route: string): Promise<void> {
  const text = await smallText(page, route)
  expect(text.checked, `${route}: visible text nodes measured`).toBeGreaterThanOrEqual(
    MIN_TEXT_NODES,
  )
  expect(text.offenders).toEqual([])
  const spread = await overflow(page)
  expect(spread.docWidth, `${route}: document clientWidth`).toBeGreaterThan(0)
  expect(spread.mainWidth, `${route}: .window-main clientWidth`).toBeGreaterThan(0)
  expect(spread.doc).toBeLessThanOrEqual(0)
  expect(spread.main).toBeLessThanOrEqual(0)
}

const PAGES: [string, string, string | undefined][] = [
  ['Home', '/', '.home .tk'],
  ['Search with results', '/search?q=expire', '.sentence'],
  ['Coming up', '/coming-up', '.coming-group, .coming-empty'],
  ['Inbox', '/inbox', '.inbox-item, .inbox-screen .region-empty'],
  ['Add', '/add', '.add-kinds'],
  ['a person page', '/people/p1', '.pp-section'],
  ['an area page', '/area/insurance', '.area-rows, .area-none, .area-page .region-empty'],
  ['a photo in the viewer', '/doc/doc-photo', '.viewer-page img'],
  ['a PDF in the viewer', '/doc/doc-pdf', '.viewer-page img'],
  ['a photo with its cited lines marked', '/doc/doc-photo?lines=0,1,2', '.outline'],
]

for (const [name, path, readySelector] of PAGES) {
  test(`${name} (${path}): no text under 12 px and no sideways scroll`, async ({ page }) => {
    await page.goto(path)
    await waitForPageReady(page, readySelector)
    await expectHealthyScreen(page, path)
  })
}

test('Signed-in devices (/devices): no text under 12 px and no sideways scroll', async ({
  page,
}) => {
  await signedInWithTwoDevices(page)
  await page.goto('/devices')
  await expect(page.getByRole('heading', { level: 1, name: 'Signed-in devices' })).toBeVisible()
  await expect(page.getByText('This device', { exact: true })).toBeVisible()
  await waitForPageReady(page)
  await expectHealthyScreen(page, '/devices')
})

test('Inbox with a question waiting: no text under 12 px and no sideways scroll', async ({
  page,
}) => {
  await page.route('**/v1/needs-a-look', (route) =>
    route.fulfill({
      json: [
        {
          id: 2,
          name: 'prescription-1-clean.pdf',
          file: 'Needs a look/prescription-1-clean.pdf',
          paper: 'Prescription',
          since: '2026-11-27T09:09:46.206070+05:30',
          reasons: ['person_unknown'],
          question: {
            reason: 'person_unknown',
            short: 'Whose is it?',
            text: 'Prescription with no name I know on it. Whose is it?',
            answer_kind: 'person',
            field: null,
            options: [
              { label: 'Ravi Kumar Rao', value: 'p1' },
              { label: 'Kavita Rao', value: 'p2' },
              { label: 'Home', value: 'home' },
            ],
          },
        },
        {
          id: 3,
          name: 'prescription-2-clean.pdf',
          file: 'Needs a look/prescription-2-clean.pdf',
          paper: 'Prescription',
          since: '2026-11-27T09:10:00.000000+05:30',
          reasons: ['person_unknown'],
          question: {
            reason: 'person_unknown',
            short: 'Whose is it?',
            text: 'Prescription with no name I know on it. Whose is it?',
            answer_kind: 'person',
            field: null,
            options: [
              { label: 'Ravi Kumar Rao', value: 'p1' },
              { label: 'Kavita Rao', value: 'p2' },
              { label: 'Home', value: 'home' },
            ],
          },
        },
      ],
    }),
  )
  await page.goto('/inbox')
  await expect(
    page.getByRole('heading', {
      level: 2,
      name: 'Prescription with no name I know on it. Whose is it?',
    }),
  ).toBeVisible()
  for (const name of ['Ravi Kumar Rao', 'Kavita Rao', 'Home']) {
    await expect(page.getByRole('radio', { name }).first()).toBeVisible()
  }
  await waitForPageReady(page)
  await expectHealthyScreen(page, '/inbox?waiting')
})

test('Search answer (/search?q=policy%20number): page image sits below the value, no text under 12 px, no sideways scroll', async ({
  page,
}) => {
  await page.goto('/search?q=policy%20number')
  const value = page.locator('.answer-value')
  const image = page.locator('.answer-page-image')
  await expect(value).toBeVisible()
  await expect(image).toBeVisible()
  await waitForPageReady(page)
  const boxes = await page.evaluate(() => {
    const v = document.querySelector('.answer-value')!.getBoundingClientRect()
    const img = document.querySelector('.answer-page-image')!.getBoundingClientRect()
    return {
      valueBottom: v.bottom,
      valueHeight: v.height,
      imageTop: img.top,
      imageHeight: img.height,
    }
  })
  expect(boxes.valueHeight).toBeGreaterThan(0)
  expect(boxes.imageHeight).toBeGreaterThan(0)
  expect(boxes.imageTop).toBeGreaterThanOrEqual(boxes.valueBottom - 0.5)
  await expectHealthyScreen(page, '/search?q=policy%20number')
})
