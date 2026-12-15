/// <reference lib="dom" />
// Phone screen sweep across every route at 360 px (Galaxy S24) and 393 px (iPhone 15):
// no visible text under 12 px (--text-cap), no sideways scroll at rest on the document or main
// column, and the Search answer stacks its page image below its value.
import type { Page } from '@playwright/test'

import { signedInWithTwoDevices } from './devices.ts'
import { expect, test } from './fixtures.ts'

test.use({ serviceWorkers: 'block' })

const MIN_FONT_PX = 12

async function settle(page: Page): Promise<void> {
  await page.waitForTimeout(900)
}

async function smallText(page: Page, route: string): Promise<string[]> {
  return page.evaluate(
    ([min, path]) => {
      const offenders: string[] = []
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
      return offenders
    },
    [String(MIN_FONT_PX), route] as const,
  )
}

async function overflow(page: Page): Promise<{ doc: number; main: number }> {
  return page.evaluate(() => {
    const root = document.scrollingElement!
    const main = document.querySelector<HTMLElement>('.window-main')!
    return {
      doc: root.scrollWidth - root.clientWidth,
      main: main.scrollWidth - main.clientWidth,
    }
  })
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
  test(`${name} (${path}): no text under 12 px and no sideways scroll`, async ({ page }) => {
    await page.goto(path)
    await expect(page.locator('#main h1, main h1').first()).toBeVisible()
    await settle(page)
    expect(await smallText(page, path)).toEqual([])
    const spread = await overflow(page)
    expect(spread.doc).toBeLessThanOrEqual(0)
    expect(spread.main).toBeLessThanOrEqual(0)
  })
}

test('Signed-in devices (/devices): no text under 12 px and no sideways scroll', async ({
  page,
}) => {
  await signedInWithTwoDevices(page)
  await page.goto('/devices')
  await expect(page.getByRole('heading', { level: 1, name: 'Signed-in devices' })).toBeVisible()
  await expect(page.getByText('This device')).toBeVisible()
  await settle(page)
  expect(await smallText(page, '/devices')).toEqual([])
  const spread = await overflow(page)
  expect(spread.doc).toBeLessThanOrEqual(0)
  expect(spread.main).toBeLessThanOrEqual(0)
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
  await settle(page)
  expect(await smallText(page, '/inbox?waiting')).toEqual([])
  const spread = await overflow(page)
  expect(spread.doc).toBeLessThanOrEqual(0)
  expect(spread.main).toBeLessThanOrEqual(0)
})

test('Search answer (/search?q=policy%20number): page image sits below the value, no text under 12 px, no sideways scroll', async ({
  page,
}) => {
  await page.goto('/search?q=policy%20number')
  const value = page.locator('.answer-value')
  const image = page.locator('.answer-page-image')
  await expect(value).toBeVisible()
  await expect(image).toBeVisible()
  await settle(page)
  const boxes = await page.evaluate(() => {
    const v = document.querySelector('.answer-value')!.getBoundingClientRect()
    const img = document.querySelector('.answer-page-image')!.getBoundingClientRect()
    return { valueBottom: v.bottom, imageTop: img.top }
  })
  expect(boxes.imageTop).toBeGreaterThanOrEqual(boxes.valueBottom - 0.5)
  expect(await smallText(page, '/search?q=policy%20number')).toEqual([])
  const spread = await overflow(page)
  expect(spread.doc).toBeLessThanOrEqual(0)
  expect(spread.main).toBeLessThanOrEqual(0)
})
