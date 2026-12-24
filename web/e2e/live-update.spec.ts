/// <reference lib="dom" />
// The first opening after an update: the new page is served while the old service worker, and the
// old app it keeps for when the Mac is away, are still in charge until Reload is tapped. Building
// the old app here would need its source, so it is stood in for by its own calls on the two
// databases both apps use: version 1, bytes inside the row.
import type { Page } from '@playwright/test'

import { FIXTURE_PORT } from './env.ts'
import { expect, test } from './fixtures.ts'

// Not a loopback name, so that this is a phone and a paper can be held (see reach.spec.ts).
test.use({ serviceWorkers: 'block', baseURL: `http://phone.localhost:${FIXTURE_PORT}` })

/** The old app: hold a paper, as `heldStore.ts` did. */
const oldHold = (page: Page, name: string, addedAt: number): Promise<void> =>
  page.evaluate(
    (held) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('arca', 1)
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains('held')) {
            request.result.createObjectStore('held', { keyPath: 'clientId' })
          }
        }
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const tx = request.result.transaction('held', 'readwrite')
          const bytes = new TextEncoder().encode(`bytes of ${held.name}`).buffer
          tx.objectStore('held').put({
            v: 1,
            clientId: crypto.randomUUID(),
            pages: [{ name: held.name, type: 'image/jpeg', bytes }],
            addedAt: held.addedAt,
            attempts: 0,
            lastError: null,
          })
          tx.oncomplete = () => {
            request.result.close()
            resolve()
          }
          tx.onerror = () => reject(tx.error)
        }
      }),
    { name, addedAt },
  )

/** The old app: the names it lists as held. */
const oldList = (page: Page): Promise<string[]> =>
  page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const request = indexedDB.open('arca', 1)
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const all = request.result.transaction('held').objectStore('held').getAll()
          all.onsuccess = () => {
            request.result.close()
            const rows = all.result as { addedAt: number; pages: { name: string }[] }[]
            resolve(rows.toSorted((a, b) => a.addedAt - b.addedAt).map((r) => r.pages[0]!.name))
          }
        }
      }),
  )

/** The old worker: keep a shared photo, as `sharedStore.ts` did. */
const oldShare = (page: Page, name: string): Promise<void> =>
  page.evaluate(
    (file) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('arca-shared', 1)
        request.onupgradeneeded = () => {
          request.result.createObjectStore('files', { keyPath: 'id', autoIncrement: true })
        }
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const tx = request.result.transaction('files', 'readwrite')
          const bytes = new TextEncoder().encode(`bytes of ${file}`).buffer
          tx.objectStore('files').add({ share: file, name: file, type: 'image/jpeg', bytes })
          tx.oncomplete = () => {
            request.result.close()
            resolve()
          }
          tx.onerror = () => reject(tx.error)
        }
      }),
    name,
  )

/** The old app: Discard on a held paper. */
const oldDiscard = (page: Page, name: string): Promise<void> =>
  page.evaluate(
    (file) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('arca', 1)
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const tx = request.result.transaction('held', 'readwrite')
          const walk = tx.objectStore('held').openCursor()
          walk.onsuccess = () => {
            const cursor = walk.result
            if (cursor === null) return
            if ((cursor.value as { pages: { name: string }[] }).pages[0]!.name === file)
              cursor.delete()
            cursor.continue()
          }
          tx.oncomplete = () => {
            request.result.close()
            resolve()
          }
        }
      }),
    name,
  )

/** The old app's sender: every held row as it is, with no person, deleted once the Mac has it.
 * Returns the fields it posted. */
const oldSend = (page: Page): Promise<string[][]> =>
  page.evaluate(async () => {
    type Row = { clientId: string; pages: { name: string; type: string; bytes: ArrayBuffer }[] }
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open('arca', 1)
      request.onsuccess = () => resolve(request.result)
    })
    const rows = await new Promise<Row[]>((resolve) => {
      const all = db.transaction('held').objectStore('held').getAll()
      all.onsuccess = () => resolve(all.result as Row[])
    })
    const posted: string[][] = []
    for (const row of rows) {
      const form = new FormData()
      form.append('client_id', row.clientId)
      for (const { name, type, bytes } of row.pages)
        form.append('page', new File([bytes], name, { type }))
      const answer = await fetch('/v1/papers', { method: 'POST', body: form })
      if (!answer.ok) continue
      const fields: string[] = []
      form.forEach((_, field) => fields.push(field))
      posted.push(fields)
      await new Promise<void>((resolve) => {
        const tx = db.transaction('held', 'readwrite')
        tx.objectStore('held').delete(row.clientId)
        tx.oncomplete = () => resolve()
      })
    }
    db.close()
    return posted
  })

const wake = (page: Page): Promise<boolean> =>
  page.evaluate(() => window.dispatchEvent(new Event('focus')))

const sentPages = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { sentPages: string[] }).sentPages)

test('the old app and worker go on working beside the new page, which sends what they keep', async ({
  page,
  context,
  macAway,
  macBack,
}, testInfo) => {
  const tag = testInfo.project.name
  const [first, second, shared] = [
    `old-held-${tag}.jpg`,
    `old-tab-${tag}.jpg`,
    `old-share-${tag}.jpg`,
  ]
  // Read in the page, at the call: WebKit does not show the harness a form's file contents.
  await page.addInitScript(() => {
    const sent: string[] = []
    Object.assign(window, { sentPages: sent })
    const real = window.fetch
    window.fetch = async (input, init) => {
      const files = init?.body instanceof FormData ? (init.body.getAll('page') as File[]) : []
      const texts = await Promise.all(files.map((file) => file.text()))
      const answer = await real(input, init)
      if (answer.ok) sent.push(...texts)
      return answer
    }
  })
  // A tab of the same origin that runs none of the new app: the old one, still open.
  const oldTab = await context.newPage()
  await oldTab.goto('/healthz')
  await oldHold(oldTab, first, 1)

  await macAway(page)
  await page.goto('/add')
  await expect(page.locator('.paper-row', { hasText: first })).toContainText('Waiting')

  // With the new page open, the old app still lists its own and holds more, and can be shared to.
  expect(await oldList(oldTab)).toEqual([first])
  await oldHold(oldTab, second, 2)
  await oldShare(oldTab, shared)
  expect(await oldList(oldTab)).toEqual([first, second])

  await page.bringToFront()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.locator('.paper-row', { hasText: second })).toContainText('Waiting')
  await expect(page.getByRole('button', { name: `Remove ${shared}` })).toBeVisible()

  await macBack(page)
  await page.locator('.mac-away').getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => sentPages(page)).toEqual([`bytes of ${first}`, `bytes of ${second}`])
  await page.getByRole('button', { name: 'Send' }).click()
  await expect
    .poll(() => sentPages(page))
    .toEqual([`bytes of ${first}`, `bytes of ${second}`, `bytes of ${shared}`])
  // Sent papers are gone from where they were, and the old app can still hold.
  expect(await oldList(oldTab)).toEqual([])
  await oldHold(oldTab, first, 3)
  expect(await oldList(oldTab)).toEqual([first])
})

test("a paper the new page holds is the old app's too: listed, counted and discarded there", async ({
  page,
  context,
  macAway,
  macBack,
}, testInfo) => {
  const name = `for-old-discard-${testInfo.project.name}.jpg`
  let posts = 0
  context.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/v1/papers')) posts += 1
  })
  const oldTab = await context.newPage()
  await oldTab.goto('/healthz')

  await macAway(page)
  await page.goto('/add')
  await page
    .locator('input[type="file"][accept="image/*,.heic,.heif"]')
    .setInputFiles([{ name, mimeType: 'image/jpeg', buffer: Buffer.from(name) }])
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.locator('.paper-row', { hasText: name })).toContainText('Waiting')

  // The old sign-out asks about as many papers as this list has.
  expect(await oldList(oldTab)).toEqual([name])
  await oldDiscard(oldTab, name)
  await wake(page)
  await expect(page.locator('.paper-row', { hasText: name })).toHaveCount(0)
  await macBack(page)
  await page.locator('.mac-away').getByRole('button', { name: 'Try again' }).click()
  await expect(page.locator('.mac-away')).toHaveCount(0)
  expect(posts).toBe(0)
})

test('a recording the new page holds and the old app sends arrives once', async ({
  page,
  context,
  macAway,
  macBack,
}, testInfo) => {
  const name = `sound-for-the-old-app-${testInfo.project.name}.m4a`
  let posts = 0
  context.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/v1/papers')) posts += 1
  })
  const oldTab = await context.newPage()
  await oldTab.goto('/healthz')

  await macAway(page)
  await page.goto('/add')
  await page
    .locator('input[type="file"][accept^="application/pdf"]')
    .setInputFiles([{ name, mimeType: 'audio/mp4', buffer: Buffer.from('ID3 sound') }])
  await expect(page.getByText('The Mac will ask whose visit this was.')).toBeVisible()
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.locator('.paper-row', { hasText: name })).toContainText('Waiting')

  // No person goes with it, so the Mac asks whose visit it was.
  expect(await oldSend(oldTab)).toEqual([['client_id', 'page']])
  await macBack(page)
  await wake(page)
  await page.locator('.mac-away').getByRole('button', { name: 'Try again' }).click()
  await expect(page.locator('.mac-away')).toHaveCount(0)
  await expect(page.getByText('Waiting on this phone')).toHaveCount(0)
  expect(posts).toBe(1)
})
