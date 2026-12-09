/// <reference lib="dom" />
// Every dialog fits the phone: its content is never wider than its box, so nothing scrolls
// sideways and no field is cut off. Native file inputs set a minimum width of their own, which a
// plain grid column does not shrink below.
import type { Page } from '@playwright/test'

import { signedInWithTwoDevices } from './devices.ts'
import { expect, test } from './fixtures.ts'

test.use({ serviceWorkers: 'block' })

async function fits(page: Page): Promise<{ scroll: number; client: number; wide: string[] }> {
  return page.evaluate(() => {
    const dialog = document.querySelector<HTMLDialogElement>('dialog.dialog[open]')!
    const box = dialog.getBoundingClientRect()
    const wide = Array.from(dialog.querySelectorAll<HTMLElement>('*'))
      .filter((el) => el.getBoundingClientRect().right > box.right + 0.5)
      .map((el) => `${el.tagName.toLowerCase()}.${el.className}`)
    return { scroll: dialog.scrollWidth, client: dialog.clientWidth, wide }
  })
}

async function expectFits(page: Page): Promise<void> {
  await expect(page.locator('dialog.dialog[open]')).toBeVisible()
  const sizes = await fits(page)
  expect(sizes.wide).toEqual([])
  expect(sizes.scroll).toBe(sizes.client)
}

// The preset's own width, and the narrowest phone still sold (320 px).
const WIDTHS = [null, 320] as const

const DIALOGS: [string, (page: Page) => Promise<void>][] = [
  [
    'Upload a card',
    async (page) => {
      await page.goto('/inbox')
      await page.getByRole('button', { name: 'Upload a card' }).click()
    },
  ],
  [
    'Secrets file',
    async (page) => {
      await page.goto('/inbox')
      await page.getByRole('button', { name: 'Secrets file' }).click()
    },
  ],
  [
    'Unlock this PDF',
    async (page) => {
      await page.goto('/inbox')
      await page.getByRole('button', { name: 'Enter the password' }).first().click()
      await expect(page.getByRole('heading', { name: 'Unlock this PDF' })).toBeVisible()
    },
  ],
  [
    'Reminder times',
    async (page) => {
      await page.goto('/coming-up')
      await page.getByRole('button', { name: 'Change' }).click()
      await expect(page.getByRole('heading', { name: 'Reminder times' })).toBeVisible()
    },
  ],
  [
    'Checklist',
    async (page) => {
      await page.goto('/people/p1')
      await page.getByRole('button', { name: 'Checklist' }).click()
      await expect(page.locator('.check-form')).toBeVisible()
    },
  ],
  [
    'Sign out another device',
    async (page) => {
      await signedInWithTwoDevices(page)
      await page.goto('/devices')
      await page.getByRole('button', { name: 'Sign out iPhone' }).click()
      await expect(page.getByRole('heading', { name: 'Sign out iPhone?' })).toBeVisible()
    },
  ],
]

for (const width of WIDTHS) {
  for (const [name, open] of DIALOGS) {
    test(`${name} fits its box${width === null ? '' : ` at ${width} px`}`, async ({ page }) => {
      if (width !== null) await page.setViewportSize({ width, height: 700 })
      await open(page)
      await expectFits(page)
    })
  }
}
