/// <reference lib="dom" />
// The household at both phone presets: adding, renaming and taking out a person. The people are
// answered by routes here, not by the fixture server, whose household every test shares. The last
// test does the same on the real app with its synthetic vault.
import type { Page } from '@playwright/test'

import { DEV_APP_PORT, HOUSEHOLD_PASSWORD } from './env.ts'
import { expect, test } from './fixtures.ts'

test.use({ serviceWorkers: 'block' })

type Person = { id: string; name: string; aliases: string[]; papers: number; moving: number }

async function household(page: Page, start: Person[]) {
  const at = { people: start, sent: [] as { method: string; body: Record<string, unknown> }[] }
  await page.route(/\/v1\/people(\/p\d+(\/move-papers)?)?$/, async (route) => {
    const request = route.request()
    const method = request.method()
    if (method === 'GET') return route.fulfill({ json: at.people })
    const body = request.postDataJSON() as Record<string, unknown>
    at.sent.push({ method, body })
    if (body['password'] !== HOUSEHOLD_PASSWORD)
      return route.fulfill({
        status: 403,
        json: { detail: 'That is not the household password.', field: null },
      })
    const id = new URL(request.url()).pathname.split('/')[3]
    const change = (more: (p: Person) => Partial<Person>) => {
      at.people = at.people.map((p) => (p.id === id ? { ...p, ...more(p) } : p))
    }
    if (method === 'DELETE') {
      at.people = at.people.filter((p) => p.id !== id)
      return route.fulfill({ status: 204, body: '' })
    }
    if (method === 'PATCH') {
      change((p) => ({
        name: body['name'] as string,
        aliases: body['aliases'] as string[],
        moving: p.papers,
      }))
      return route.fulfill({ json: at.people.find((p) => p.id === id) })
    }
    if (id !== undefined) {
      change((p) => ({ moving: p.papers }))
      return route.fulfill({ status: 202, json: { moving: 1 } })
    }
    const added = {
      id: 'p9',
      name: body['name'] as string,
      aliases: body['aliases'] as string[],
      papers: 0,
      moving: 0,
    }
    at.people = [...at.people, added]
    return route.fulfill({ status: 201, json: added })
  })
  return at
}

const RAVI: Person = { id: 'p1', name: 'Ravi Kumar Rao', aliases: [], papers: 7, moving: 0 }
const KAVITA: Person = {
  id: 'p2',
  name: 'Kavita Rao',
  aliases: ['Kavitha Rao', 'K Rao'],
  papers: 2,
  moving: 0,
}
const row = (page: Page, name: string) =>
  page.getByRole('listitem').filter({ has: page.locator('.household-name', { hasText: name }) })

test('the Menu leads to the household', async ({ page }) => {
  await household(page, [RAVI, KAVITA])
  await page.goto('/')
  await page.getByRole('button', { name: 'Menu' }).click()
  await page.getByRole('dialog', { name: 'Menu' }).getByRole('link', { name: 'Household' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Household' })).toBeVisible()
  await expect(
    row(page, 'Kavita Rao').getByText('Also printed as Kavitha Rao, K Rao'),
  ).toBeVisible()
})

test('a new name moves the papers, and the name follows in the menu', async ({ page }) => {
  const at = await household(page, [RAVI, KAVITA])
  await page.goto('/people')
  await page.getByRole('button', { name: 'Change Kavita Rao' }).click()
  const sheet = page.getByRole('dialog', { name: 'Change Kavita Rao' })
  await sheet.getByLabel('Name', { exact: true }).fill('Kavya Rao')
  await expect(sheet.getByText('2 papers will move to a folder with the new name.')).toBeVisible()

  // A slip in the password loses nothing that was typed.
  await sheet.getByLabel('Household password').fill('wrong')
  await sheet.getByRole('button', { name: 'Save' }).click()
  await expect(sheet.getByRole('alert')).toHaveText('That is not the household password.')
  await expect(sheet.getByLabel('Name', { exact: true })).toHaveValue('Kavya Rao')
  await expect(sheet.getByLabel('Household password')).toBeFocused()

  await sheet.getByLabel('Household password').fill(HOUSEHOLD_PASSWORD)
  await sheet.getByRole('button', { name: 'Save' }).click()
  await expect(sheet).toBeHidden()
  await expect(page.getByText('Kavya Rao was saved.')).toBeVisible()
  await expect(
    row(page, 'Kavya Rao').getByText('2 papers in their folder, 2 still to move'),
  ).toBeVisible()
  at.people = at.people.map((p) => ({ ...p, moving: 0 }))
  await expect(
    row(page, 'Kavya Rao').getByText('2 papers in their folder', { exact: true }),
  ).toBeVisible()

  await page.getByRole('button', { name: 'Menu' }).click()
  await expect(
    page.getByRole('dialog', { name: 'Menu' }).getByRole('link', { name: /^Kavya/ }),
  ).toBeVisible()
})

test('someone with papers gives them away first, and then goes', async ({ page }) => {
  const at = await household(page, [RAVI, KAVITA])
  await page.goto('/people')
  await page.getByRole('button', { name: 'Remove Kavita Rao' }).click()
  const sheet = page.getByRole('dialog', { name: 'Remove Kavita Rao?' })
  await sheet.getByLabel('Move all to').selectOption('home')
  await sheet.getByLabel('Household password').fill(HOUSEHOLD_PASSWORD)
  await sheet.getByRole('button', { name: 'Move 2 papers' }).click()
  await expect(sheet.getByText(/2 papers still to move/)).toBeVisible()
  at.people = at.people.map((p) => (p.id === 'p2' ? { ...p, papers: 0, moving: 0 } : p))
  await sheet.getByLabel('Household password').fill(HOUSEHOLD_PASSWORD)
  await sheet.getByRole('button', { name: 'Remove' }).click()
  await expect(sheet).toBeHidden()
  await expect(page.getByText('Kavita Rao was removed.')).toBeVisible()
  await expect(row(page, 'Kavita Rao')).toHaveCount(0)
  expect(at.sent.map((s) => s.method)).toEqual(['POST', 'DELETE'])
})

test('every control in the sheets is a full target and inside the screen', async ({ page }) => {
  await household(page, [RAVI, KAVITA])
  await page.goto('/people')
  const width = page.viewportSize()!.width
  for (const name of ['Add someone', 'Change Kavita Rao', 'Remove Kavita Rao']) {
    await page.getByRole('button', { name }).click()
    const sheet = page.locator('dialog[open]')
    await expect(sheet).toBeVisible()
    for (const control of await sheet
      .locator('button, select, textarea, input:not(.visually-hidden)')
      .all()) {
      await control.scrollIntoViewIfNeeded()
      const box = (await control.boundingBox())!
      const what = await control.evaluate((el) => el.outerHTML)
      expect(box.height, what).toBeGreaterThanOrEqual(44)
      expect(box.x, what).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width, what).toBeLessThanOrEqual(width)
    }
    await sheet.getByRole('button', { name: 'Close' }).click()
    await expect(sheet).toBeHidden()
  }
})

test('on the real app: added, renamed and removed', async ({ page }, info) => {
  // Each preset has its own person: both run at once on one synthetic vault.
  const first = info.project.name === 'iphone-15' ? 'Meera' : 'Arjun'
  await page.goto(`http://127.0.0.1:${DEV_APP_PORT}/people`)
  const send = async (title: string, button: string, name?: string) => {
    const sheet = page.getByRole('dialog', { name: title })
    if (name !== undefined) await sheet.getByLabel('Name', { exact: true }).fill(name)
    await sheet.getByLabel('Household password').fill(HOUSEHOLD_PASSWORD)
    await sheet.getByRole('button', { name: button, exact: true }).click()
    // The password check is slow on purpose, and slower still while other tests use the machine.
    await expect(sheet).toBeHidden({ timeout: 15_000 })
  }
  await page.getByRole('button', { name: 'Add someone' }).click()
  await send('Add someone', 'Add', `${first} Rao`)
  await expect(row(page, `${first} Rao`).getByText('No papers in their folder')).toBeVisible()
  await page.getByRole('button', { name: `Change ${first} Rao` }).click()
  await send(`Change ${first} Rao`, 'Save', `${first} Iyer`)
  await expect(row(page, `${first} Iyer`)).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: `Remove ${first} Iyer` }).click()
  await send(`Remove ${first} Iyer?`, 'Remove')
  await expect(row(page, `${first} Iyer`)).toHaveCount(0)
})
