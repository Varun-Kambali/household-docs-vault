/// <reference lib="dom" />
// Changing a filed paper's kind or person at both phone presets. The change is answered by routes
// here, not by the fixture server: its papers are shared by every test running at once.
import type { Page } from '@playwright/test'

import { expect, test } from './fixtures.ts'

test.use({ serviceWorkers: 'block' })

type Change = { doc_type: string; state: 'reading' | 'ready'; needs: string[] }

async function paper(page: Page) {
  const at: { change: Change | null; moved: Record<string, unknown> | null; polls: number } = {
    change: null,
    moved: null,
    polls: 0,
  }
  const out = (change: Change) => ({
    ...change,
    waiting: change.state === 'reading' ? 1 : 0,
    owner: change.state === 'ready' ? 'p2' : null,
    fields:
      change.state === 'ready'
        ? { insurer: 'Niva Bupa', policy_number: 'P/71/4217', end_date: null }
        : {},
    field_kinds: { insurer: 'text', policy_number: 'identifier', end_date: 'date' },
    problem: null,
  })
  await page.route('**/v1/documents/doc-photo', async (route) => {
    const reply = await route.fetch()
    const doc = (await reply.json()) as Record<string, unknown>
    await route.fulfill({
      json: {
        ...doc,
        ...(at.moved && {
          doc_type: at.moved['doc_type'],
          owner: at.moved['owner'],
          rel_path: 'Kavita Rao/Insurance/2026-09-14 Life policy - Niva Bupa.jpg',
        }),
        changing_to: at.change?.doc_type ?? null,
      },
    })
  })
  await page.route('**/v1/documents/doc-photo/retype', async (route) => {
    const method = route.request().method()
    if (method === 'DELETE') {
      at.change = null
      return route.fulfill({ status: 204, body: '' })
    }
    if (method === 'POST') {
      const asked = route.request().postDataJSON() as { doc_type: string }
      at.change = { doc_type: asked.doc_type, state: 'reading', needs: ['end_date'] }
      return route.fulfill({ status: 202, json: out(at.change) })
    }
    at.polls += 1
    if (at.change === null) return route.fulfill({ status: 404, json: { detail: 'None.' } })
    return route.fulfill({ json: out(at.change) })
  })
  await page.route('**/v1/documents/doc-photo/move', async (route) => {
    at.moved = route.request().postDataJSON() as Record<string, unknown>
    at.change = null
    return route.fulfill({ json: { id: 'doc-photo' } })
  })
  return at
}

const trigger = (page: Page, name = 'Change kind or person') => page.getByRole('button', { name })

test('another kind is read again, asks for the missing date, then moves the paper', async ({
  page,
}) => {
  const at = await paper(page)
  await page.goto('/doc/doc-photo')
  await expect(page.getByRole('heading', { level: 1, name: 'Health policy' })).toBeVisible()
  await trigger(page).click()
  const sheet = page.getByRole('dialog', { name: 'Change this paper' })
  await expect(sheet).toBeVisible()
  await sheet.getByLabel('Kind of paper').selectOption('life_policy')
  await sheet.getByRole('button', { name: 'Read it again' }).click()
  await expect(sheet.getByText('Reading it again as Life policy.')).toBeVisible()
  await expect(sheet.getByText('1 paper is read before this one.')).toBeVisible()

  // Closed and opened again: the change is still there, and the paper has not moved.
  await sheet.getByRole('button', { name: 'Close' }).click()
  await expect(sheet).toBeHidden()
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Health policy' })).toBeVisible()
  at.change!.state = 'ready'
  await trigger(page, 'Finish the change').click()
  await expect(sheet.getByText('Niva Bupa')).toBeVisible()
  const move = sheet.getByRole('button', { name: 'Move it' })
  await expect(move).toBeDisabled()
  await sheet.getByLabel('End date').fill('2027-09-13')
  await expect(sheet.getByText('It goes to Kavita Rao, Insurance.')).toBeVisible()
  await move.click()

  await expect(sheet).toBeHidden()
  await expect(page.getByRole('heading', { level: 1, name: 'Life policy' })).toBeVisible()
  await expect(page.getByText('Moved to Kavita Rao, Insurance.')).toBeVisible()
  expect(at.moved).toEqual({
    doc_type: 'life_policy',
    owner: 'p2',
    fields: { end_date: '2027-09-13' },
  })
})

test('another person moves it without a reading', async ({ page }) => {
  const at = await paper(page)
  await page.goto('/doc/doc-photo')
  await trigger(page).click()
  const sheet = page.getByRole('dialog', { name: 'Change this paper' })
  await sheet.getByLabel('Whose is it?').selectOption('p2')
  await sheet.getByRole('button', { name: 'Move it' }).click()
  await expect(page.getByText('Moved to Kavita Rao, Insurance.')).toBeVisible()
  expect(at.moved).toEqual({ doc_type: 'health_policy', owner: 'p2', fields: {} })
  expect(at.polls).toBe(0)
})

test('with a long list of details the buttons stay in view, and cover no box', async ({ page }) => {
  await paper(page)
  const names = ['plan', 'nominee', 'agent', 'premium', 'branch', 'phone', 'email', 'office']
  await page.route('**/v1/documents/doc-photo/retype', (route) =>
    route.fulfill({
      json: {
        doc_type: 'life_policy',
        state: 'ready',
        waiting: 0,
        needs: ['end_date'],
        owner: 'p2',
        fields: {
          ...Object.fromEntries(names.map((name) => [name, 'As printed'])),
          end_date: null,
        },
        field_kinds: { end_date: 'date' },
        problem: null,
      },
    }),
  )
  await page.route('**/v1/documents/doc-photo', async (route) => {
    const doc = (await (await route.fetch()).json()) as Record<string, unknown>
    await route.fulfill({ json: { ...doc, changing_to: 'life_policy' } })
  })
  await page.goto('/doc/doc-photo')
  await trigger(page, 'Finish the change').click()
  const sheet = page.getByRole('dialog', { name: 'Change this paper' })
  await expect(sheet.getByText('As printed').first()).toBeVisible()
  const body = sheet.locator('.sheet-body')
  expect(await body.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(100)
  // Not 1: WebKit can count 1/64 px less than the whole of a line that is fully on screen.
  const whole = { ratio: 0.99 }
  for (const name of ['Move it', 'Keep it as it is'])
    await expect(sheet.getByRole('button', { name })).toBeInViewport(whole)
  await expect(sheet.getByText('Fill in the end date first.')).toBeInViewport(whole)
  // The row reaches the sheet's own end, at the top of the list and at its end: no line shows under it.
  for (const top of [0, 10_000]) {
    await body.evaluate((el, to) => el.scrollTo(0, to), top)
    await expect(async () => {
      const row = (await sheet.locator('.change-end').boundingBox())!
      const end = (await body.boundingBox())!
      expect(Math.abs(row.y + row.height - (end.y + end.height))).toBeLessThan(2) // .sheet-end is 1 px
    }).toPass({ timeout: 2000 }) // the sheet may still be rising
  }
  // The keyboard brings the last box up above the buttons, not under them.
  const date = sheet.getByLabel('End date')
  await date.focus()
  const box = (await date.boundingBox())!
  const move = (await sheet.getByRole('button', { name: 'Move it' }).boundingBox())!
  expect(box.y + box.height).toBeLessThanOrEqual(move.y)
})

test('every control in the sheet is a full target and inside the screen', async ({ page }) => {
  const at = await paper(page)
  at.change = { doc_type: 'life_policy', state: 'ready', needs: ['end_date'] }
  await page.goto('/doc/doc-photo')
  await trigger(page, 'Finish the change').click()
  const sheet = page.getByRole('dialog', { name: 'Change this paper' })
  await expect(sheet.getByText('Niva Bupa')).toBeVisible()
  const width = page.viewportSize()!.width
  for (const control of await sheet.locator('button, select, input').all()) {
    await control.scrollIntoViewIfNeeded()
    const box = (await control.boundingBox())!
    expect(box.height, await control.evaluate((el) => el.outerHTML)).toBeGreaterThanOrEqual(44)
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(width)
  }
})
