/// <reference lib="dom" />
// The first opening after an update: the new page is served while the old service worker, and the
// old app it keeps for when the Mac is away, are still in charge until Reload is tapped. Building
// the old app here would need its source, so it is stood in for by its own calls on the two
// databases it uses, copied as they are: version 1, bytes inside the row.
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
