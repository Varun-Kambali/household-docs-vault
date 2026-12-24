/// <reference lib="dom" />
// The Add screen at both phone presets: picking one photo, three photos, a PDF, oversized or
// unsupported files, watching Recent move from Reading to Filed with Open, refusing A card when
// the Mac is away, unlocking Secrets.kdbx from a waiting-secrets row, and rotating with a page
// in the tray.
import type { Page } from '@playwright/test'

import { FIXTURE_PORT } from './env.ts'
import { expect, test } from './fixtures.ts'

test.use({ serviceWorkers: 'block' })

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01])
const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f8cfc0000003010100c9fe92ef0000000049454e44ae426082',
  'hex',
)
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n')

test('one photo, three photos, a PDF, a 26 MB file and an unsupported file', async ({
  page,
}, testInfo) => {
  const tag = testInfo.project.name
  await page.goto('/add')
  await expect(page.getByRole('heading', { level: 1, name: 'Add' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Take a photo' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Choose from Photos' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Choose a file' })).toBeVisible()

  const photos = page.locator('input[type="file"][accept="image/*,.heic,.heif"]')
  const files = page.locator(
    'input[type="file"][accept="application/pdf,image/*,.heic,.heif,audio/*,.m4a,.3gp,.amr"]',
  )

  // One photo -> tray count, Send, Reading then Filed with Open.
  await photos.setInputFiles([{ name: `one-${tag}.jpg`, mimeType: 'image/jpeg', buffer: JPEG }])
  await expect(page.getByText('1 page, one paper')).toBeVisible()
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.locator('.add-tray')).toHaveCount(0)
  const oneRow = page.locator('.paper-row', { hasText: `one-${tag}.jpg` })
  await expect(oneRow).toContainText('Reading')
  await expect(oneRow).toContainText('Filed in Kiran Rao / Insurance', { timeout: 10_000 })
  await expect(oneRow.getByRole('link', { name: 'Open' })).toBeVisible()

  // Three photos -> one paper of 3 pages, Send, Reading then Filed.
  await photos.setInputFiles([
    { name: `three-1-${tag}.jpg`, mimeType: 'image/jpeg', buffer: JPEG },
    { name: `three-2-${tag}.png`, mimeType: 'image/png', buffer: PNG },
    { name: `three-3-${tag}.jpg`, mimeType: 'image/jpeg', buffer: JPEG },
  ])
  await expect(page.getByText('3 pages, one paper')).toBeVisible()
  await page.getByRole('button', { name: 'Send' }).click()
  const threeRow = page.locator('.paper-row', { hasText: `three-1-${tag}.jpg` })
  await expect(threeRow).toContainText('Reading')
  await expect(threeRow).toContainText('Filed in Kiran Rao / Insurance', { timeout: 10_000 })

  // A PDF -> document icon + name, 1 paper, Send, Reading then Filed, Open opens the document.
  await files.setInputFiles([{ name: `bill-${tag}.pdf`, mimeType: 'application/pdf', buffer: PDF }])
  await expect(page.locator('.add-thumb-pdf')).toContainText(`bill-${tag}.pdf`)
  await expect(page.getByText('1 paper')).toBeVisible()
  await page.getByRole('button', { name: 'Send' }).click()
  const pdfRow = page.locator('.paper-row', { hasText: `bill-${tag}.pdf` })
  await expect(pdfRow).toContainText('Reading')
  await expect(pdfRow).toContainText('Filed in Kiran Rao / Insurance', { timeout: 10_000 })
  await pdfRow.getByRole('link', { name: 'Open' }).click()
  await expect(page).toHaveURL(/\/doc\/doc-photo/)

  // A 26 MB file and an unsupported file are refused before anything enters the tray.
  await page.goto('/add')
  await photos.setInputFiles([
    { name: 'huge.jpg', mimeType: 'image/jpeg', buffer: Buffer.alloc(26 * 1024 * 1024) },
  ])
  await expect(page.locator('.add-refusals')).toContainText('huge.jpg')
  await expect(page.locator('.add-refusals')).toContainText(
    'That file is too large. Files can be up to 25 MB.',
  )
  await expect(page.locator('.add-tray')).toHaveCount(0)

  await files.setInputFiles([
    {
      name: 'notes.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      buffer: Buffer.from('fake'),
    },
  ])
  await expect(page.locator('.add-refusals')).toContainText('notes.docx')
  await expect(page.locator('.add-refusals')).toContainText(
    'Arca can add photos, PDFs and recordings.',
  )
  await expect(page.locator('.add-tray')).toHaveCount(0)
})

test.describe('with the Mac away', () => {
  // As in reach.spec.ts: the line is hidden on the Mac's own loopback name, so these run as a
  // phone at phone.localhost, and without the service worker, whose requests WebKit's routes
  // cannot see.
  test.use({ serviceWorkers: 'block', baseURL: `http://phone.localhost:${FIXTURE_PORT}` })

  test('A card with the Mac away is refused and keeps nothing', async ({ page, macAway }) => {
    await page.goto('/add')
    await expect(page.getByRole('heading', { level: 1, name: 'Add' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Take a photo' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Choose from Photos' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Choose a file' })).toBeVisible()
    await macAway(page)
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    // The app has noticed once the Mac-away line shows (the same signal reach.spec waits for).
    await expect(page.locator('.mac-away')).toBeVisible()

    await page.locator('label.add-kind', { hasText: 'A card' }).click()
    await expect(page.getByRole('radio', { name: 'A card' })).toBeChecked()
    await expect(page.getByText('A card needs the Mac. Try again when it is back.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Upload a card' })).toHaveCount(0)
    await expect(page.locator('dialog[open]')).toHaveCount(0)
  })
})

test('a paper in waiting-secrets shows Unlock and opens the secrets dialog', async ({ page }) => {
  await page.route('**/v1/papers/recent', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        {
          client_id: '00000000-0000-4000-8000-000000000023',
          item_id: 23,
          state: 'waiting-secrets',
          title: 'card-front.jpg',
          document_id: null,
          where: null,
          reason: null,
        },
      ]),
    }),
  )
  await page.goto('/add')
  await expect(page.getByText('Waiting for the secrets file')).toBeVisible()
  await page.getByRole('button', { name: 'Unlock' }).click()
  await expect(page.getByRole('dialog', { name: 'Secrets file' })).toBeVisible()
})

test('rotating the phone with a page in the tray keeps the tray and Send working with no sideways scroll', async ({
  page,
}, testInfo) => {
  const tag = testInfo.project.name
  await page.goto('/add')
  await page
    .locator('input[type="file"][accept="image/*,.heic,.heif"]')
    .setInputFiles([{ name: `rotate-${tag}.jpg`, mimeType: 'image/jpeg', buffer: JPEG }])
  await expect(page.getByText('1 page, one paper')).toBeVisible()
  // The count and Send sit to the right of the thumbnails, on the same row, at the preset's
  // own portrait width (360 or 393 px) as well as on its side.
  await expectSummaryBesideThumbs(page)

  const vp = page.viewportSize()!
  await page.setViewportSize({ width: vp.height, height: vp.width })

  await expect(page.locator('.add-tray')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
  await expectSummaryBesideThumbs(page)
  const fits = await page.evaluate(() => {
    const main = document.querySelector('.window-main')!
    return main.scrollWidth <= main.clientWidth
  })
  expect(fits).toBe(true)

  await page.getByRole('button', { name: 'Send' }).click()
  const row = page.locator('.paper-row', { hasText: `rotate-${tag}.jpg` })
  await expect(row).toContainText('Reading')
})

async function expectSummaryBesideThumbs(page: Page): Promise<void> {
  const thumbs = (await page.locator('.add-thumbs').boundingBox())!
  const summary = (await page.locator('.add-summary').boundingBox())!
  expect(summary.x).toBeGreaterThanOrEqual(thumbs.x + thumbs.width - 1)
  expect(summary.y).toBeLessThan(thumbs.y + thumbs.height)
}
