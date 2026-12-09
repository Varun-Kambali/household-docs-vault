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

function readAllFromDb(db: IDBDatabase): Promise<HeldPaper[]> {
  return new Promise<HeldPaper[]>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly')
    const req = tx.objectStore(STORE_NAME).getAll()
    req.onsuccess = () => {
      const rows = (req.result as HeldPaper[]).slice().sort((a, b) => a.addedAt - b.addedAt)
      resolve(rows)
    }
    req.onerror = () => reject(req.error)
  })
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

  const outcome = await new Promise<'ok' | 'no-space'>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    let settled = false
    const fail = (err: unknown): void => {
      if (settled) return
      settled = true
      if (isQuotaError(err)) resolve('no-space')
      else reject(err)
    }
    tx.oncomplete = () => {
      settled = true
      resolve('ok')
    }
    tx.onabort = () => fail(tx.error)
    tx.onerror = () => fail(tx.error)
    try {
      tx.objectStore(STORE_NAME).put(record)
    } catch (error) {
      try {
        tx.abort()
      } catch {
        // Ignore abort errors after synchronous put throw.
      }
      fail(error)
    }
  })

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
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.objectStore(STORE_NAME).delete(clientId)
  })
  await refreshSnapshot()
}

export async function noteAttempt(
  clientId: string,
  error: string | null,
): Promise<HeldPaper | undefined> {
  const db = await openDb()
  let updated: HeldPaper | undefined
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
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
        store.put(updated)
      }
    }
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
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
