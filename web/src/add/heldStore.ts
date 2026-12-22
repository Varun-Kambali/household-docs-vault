// Holds papers in IndexedDB (`arca`, store `held`, version 1) when Send is pressed, storing
// plain ArrayBuffer pages (`{ name, type, bytes }`) so WebKit Private Browsing and Safari store
// them reliably across reloads, Mac sleeps and sign-ins until the Mac confirms them.
import { useEffect, useSyncExternalStore } from 'react'

export type HeldPage = {
  name: string
  type: string
  bytes: ArrayBuffer
}

export type HeldPaper = {
  v: 1
  clientId: string
  pages: HeldPage[]
  addedAt: number
  attempts: number
  lastError: string | null
}

export type HoldInput = {
  clientId: string
  pages: readonly Blob[]
  names?: readonly string[]
  addedAt?: number
}

const DB_NAME = 'arca'
const DB_VERSION = 1
const STORE_NAME = 'held'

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

function isQuotaError(error: unknown): boolean {
  const err = error as { name?: string; code?: number } | null | undefined
  return err?.name === 'QuotaExceededError' || err?.code === 22
}

function openDb(): Promise<IDBDatabase> {
  if (dbPromise !== null) return dbPromise
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'clientId' })
      }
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

function waitForTx(
  tx: IDBTransaction,
  setup?: (fail: (error: unknown) => void) => void,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false
    const fail = (error: unknown): void => {
      if (settled) return
      settled = true
      reject(error)
    }
    const abortAndFail = (error: unknown): void => {
      try {
        tx.abort()
      } catch {
        // Ignore abort errors after synchronous request throw.
      }
      fail(error)
    }
    tx.oncomplete = () => {
      if (settled) return
      settled = true
      resolve()
    }
    tx.onabort = () => fail(tx.error)
    tx.onerror = () => fail(tx.error)
    if (setup !== undefined) {
      try {
        setup(abortAndFail)
      } catch (error) {
        abortAndFail(error)
      }
    }
  })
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
    v: 1,
    clientId: input.clientId,
    pages,
    addedAt,
    attempts: 0,
    lastError: null,
  }

  const tx = db.transaction(STORE_NAME, 'readwrite')
  let outcome: 'ok' | 'no-space' = 'ok'
  try {
    await waitForTx(tx, () => {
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

export async function dropPaper(clientId: string): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(STORE_NAME, 'readwrite')
  await waitForTx(tx, () => {
    tx.objectStore(STORE_NAME).delete(clientId)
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
