/// <reference lib="dom" />
// Every dialog fits the phone: its content is never wider than its box, so nothing scrolls
// sideways and no field is cut off. Native file inputs set a minimum width of their own, which a
// plain grid column does not shrink below.
import type { Page } from '@playwright/test'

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

test('Upload a card fits its box', async ({ page }) => {
  await page.goto('/inbox')
  await page.getByRole('button', { name: 'Upload a card' }).click()
  await expectFits(page)
})

test('Secrets file fits its box', async ({ page }) => {
  await page.goto('/inbox')
  await page.getByRole('button', { name: 'Secrets file' }).click()
  await expectFits(page)
})

test('Reminder times fits its box', async ({ page }) => {
  await page.goto('/coming-up')
  await page.getByRole('button', { name: 'Change' }).click()
  await expect(page.getByRole('heading', { name: 'Reminder times' })).toBeVisible()
  await expectFits(page)
})

test('the Checklist fits its box', async ({ page }) => {
  await page.goto('/people/p1')
  await page.getByRole('button', { name: 'Checklist' }).click()
  await expect(
    page.getByRole('heading', { name: 'Checklist' }).or(page.locator('.check-form')),
  ).toBeVisible()
  await expectFits(page)
})

test('Unlock this PDF fits its box', async ({ page }) => {
  await page.goto('/inbox')
  await page.getByRole('button', { name: 'Enter the password' }).first().click()
  await expect(page.getByRole('heading', { name: 'Unlock this PDF' })).toBeVisible()
  await expectFits(page)
})
