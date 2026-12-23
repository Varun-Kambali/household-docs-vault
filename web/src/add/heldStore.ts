// Holds papers in IndexedDB (`arca`, version 2) when Send is pressed, until the Mac confirms them.
// The list of papers is in one store (`held`) and the pages' bytes in another (`held-bytes`, plain
// ArrayBuffers, which WebKit Private Browsing and Safari keep reliably). A recording can be 200 MB:
// the list is read and rewritten often and must never carry it, or the phone kills the page.
import { useEffect, useSyncExternalStore } from 'react'

import { isQuotaError, waitForTx } from './idb.ts'

export type HeldPage = {
  name: string
  type: string
  bytes: ArrayBuffer
}

export type HeldPageInfo = {
  name: string
  type: string
  size: number
}

export type HeldPaper = {
  v: 2
  clientId: string
  pages: HeldPageInfo[]
  /** Whose visit a recording was. */
  person?: string
  addedAt: number
  attempts: number
  lastError: string | null
}

export type HoldInput = {
  clientId: string
  pages: readonly Blob[]
  names?: readonly string[]
  person?: string
  addedAt?: number
}

const DB_NAME = 'arca'
const DB_VERSION = 2
const STORE_NAME = 'held'
const BYTES_STORE = 'held-bytes'

// A page's bytes are under [clientId, its number].
const pagesOf = (clientId: string): IDBKeyRange =>
  IDBKeyRange.bound([clientId, 0], [clientId, Number.MAX_SAFE_INTEGER])

/** A row as version 1 kept it, bytes and all. */
type FirstRow = Omit<HeldPaper, 'v' | 'pages'> & { v: 1; pages: HeldPage[] }

const described = ({ name, type, bytes }: HeldPage): HeldPageInfo => ({
  name,
  type,
  size: bytes.byteLength,
})

// Inside the upgrade, so that a paper is in the old shape or the new and never between: a failure
// leaves version 1 as it was. One paper at a time, to have only one in memory.
function moveBytesOut(tx: IDBTransaction): void {
  const request = tx.objectStore(STORE_NAME).openCursor()
  request.onsuccess = () => {
    const cursor = request.result
    if (cursor === null) return
    try {
      const row = cursor.value as FirstRow
      row.pages.forEach((page, index) => {
        tx.objectStore(BYTES_STORE).put(page.bytes, [row.clientId, index])
      })
      cursor.update({ ...row, v: 2, pages: row.pages.map(described) })
      cursor.continue()
    } catch {
      tx.abort()
    }
  }
}

let dbPromise: Promise<IDBDatabase> | null = null
let cachedDb: IDBDatabase | null = null
let persistAsked = false
let lastAddedAt = 0
let snapshot: HeldPaper[] = []
let loadedOnce = false
const watchers = new Set<() => void>()

function notify(): void {
  for (const watcher of [...watchers]) watcher()
}

function subscribe(onChange: () => void): () => void {
  watchers.add(onChange)
  return () => {
    watchers.delete(onChange)
  }
}

function getSnapshot(): HeldPaper[] {
  return snapshot
}

function openDb(): Promise<IDBDatabase> {
  if (dbPromise !== null) return dbPromise
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = (event) => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'clientId' })
      }
      db.createObjectStore(BYTES_STORE)
      if (event.oldVersion === 1) moveBytesOut(request.transaction!)
    }
    request.onsuccess = () => {
      const db = request.result
      cachedDb = db
      const clear = (): void => {
        if (cachedDb === db) cachedDb = null
        dbPromise = null
      }
      db.onclose = clear
      db.onversionchange = () => {
        db.close()
        clear()
      }
      resolve(db)
    }
    request.onerror = () => {
      dbPromise = null
      reject(request.error)
    }
  })
  return dbPromise
}

async function readAllFromDb(db: IDBDatabase): Promise<HeldPaper[]> {
  const tx = db.transaction(STORE_NAME, 'readonly')
  let rows: HeldPaper[] = []
  await waitForTx(tx, (fail) => {
    const req = tx.objectStore(STORE_NAME).getAll()
    req.onsuccess = () => {
      rows = (req.result as HeldPaper[]).slice().sort((a, b) => a.addedAt - b.addedAt)
    }
    req.onerror = () => fail(req.error)
  })
  return rows
}

async function refreshSnapshot(): Promise<HeldPaper[]> {
  const db = await openDb()
  const rows = await readAllFromDb(db)
  snapshot = rows
  loadedOnce = true
  notify()
  return rows
}

function askPersistOnce(): void {
  if (persistAsked) return
  persistAsked = true
  void navigator.storage?.persist?.().catch(() => undefined)
}

export async function holdPaper(input: HoldInput): Promise<'ok' | 'no-space'> {
  // Read page bytes before opening the IDB transaction so async reads never stall or auto-commit it.
  const pages: HeldPage[] = await Promise.all(
    input.pages.map(async (page, index) => ({
      name: input.names?.[index] ?? (page instanceof File ? page.name : `page-${index + 1}`),
      type: page.type,
      bytes: await page.arrayBuffer(),
    })),
  )

  const db = await openDb()
  const addedAt = input.addedAt ?? Math.max(Date.now(), lastAddedAt + 1)
  if (addedAt > lastAddedAt) lastAddedAt = addedAt
  const record: HeldPaper = {
    v: 2,
    clientId: input.clientId,
    pages: pages.map(described),
    ...(input.person === undefined ? {} : { person: input.person }),
    addedAt,
    attempts: 0,
    lastError: null,
  }

  const tx = db.transaction([STORE_NAME, BYTES_STORE], 'readwrite')
  let outcome: 'ok' | 'no-space' = 'ok'
  try {
    await waitForTx(tx, () => {
      pages.forEach((page, index) => {
        tx.objectStore(BYTES_STORE).put(page.bytes, [input.clientId, index])
      })
      tx.objectStore(STORE_NAME).put(record)
    })
  } catch (error) {
    if (isQuotaError(error)) outcome = 'no-space'
    else throw error
  }

  if (outcome === 'ok') {
    askPersistOnce()
    await refreshSnapshot()
  }
  return outcome
}

export async function heldPapers(): Promise<HeldPaper[]> {
  return refreshSnapshot()
}

/** One paper's pages with their bytes, for sending it. Empty when it is no longer held. */
export async function heldPages(clientId: string): Promise<HeldPage[]> {
  const db = await openDb()
  const tx = db.transaction([STORE_NAME, BYTES_STORE], 'readonly')
  let pages: HeldPageInfo[] = []
  let bytes: ArrayBuffer[] = []
  await waitForTx(tx, () => {
    const row = tx.objectStore(STORE_NAME).get(clientId)
    row.onsuccess = () => {
      pages = (row.result as HeldPaper | undefined)?.pages ?? []
    }
    const all = tx.objectStore(BYTES_STORE).getAll(pagesOf(clientId))
    all.onsuccess = () => {
      bytes = all.result as ArrayBuffer[]
    }
  })
  return pages.map(({ name, type }, index) => ({ name, type, bytes: bytes[index]! }))
}

export async function dropPaper(clientId: string): Promise<void> {
  const db = await openDb()
  const tx = db.transaction([STORE_NAME, BYTES_STORE], 'readwrite')
  await waitForTx(tx, () => {
    tx.objectStore(STORE_NAME).delete(clientId)
    tx.objectStore(BYTES_STORE).delete(pagesOf(clientId))
  })
  await refreshSnapshot()
}

export async function noteAttempt(
  clientId: string,
  error: string | null,
): Promise<HeldPaper | undefined> {
  const db = await openDb()
  const tx = db.transaction(STORE_NAME, 'readwrite')
  let updated: HeldPaper | undefined
  await waitForTx(tx, (fail) => {
    const store = tx.objectStore(STORE_NAME)
    const getReq = store.get(clientId)
    getReq.onsuccess = () => {
      const existing = getReq.result as HeldPaper | undefined
      if (existing !== undefined) {
        updated = {
          ...existing,
          attempts: existing.attempts + 1,
          lastError: error,
        }
        try {
          store.put(updated)
        } catch (putError) {
          fail(putError)
        }
      }
    }
  })
  await refreshSnapshot()
  return updated
}

export function useHeldPapers(): HeldPaper[] {
  const papers = useSyncExternalStore(subscribe, getSnapshot)
  useEffect(() => {
    if (!loadedOnce) {
      void heldPapers().catch(() => undefined)
    }
  }, [])
  return papers
}

export function heldWaiting(count: number): string {
  return count === 1 ? '1 paper waiting' : `${count} papers waiting`
}

export function resetHeldStore(): void {
  if (cachedDb !== null) {
    cachedDb.close()
    cachedDb = null
  }
  dbPromise = null
  persistAsked = false
  lastAddedAt = 0
  snapshot = []
  loadedOnce = false
  notify()
}
