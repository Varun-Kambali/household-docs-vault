// Holds papers in IndexedDB (`arca`, store `held`, version 1) when Send is pressed, so a
// paper stays safe on the phone across reloads, Mac sleeps and sign-ins until the Mac confirms it.
import { useEffect, useSyncExternalStore } from 'react'

export type HeldPaper = {
  v: 1
  clientId: string
  pages: Blob[]
  names: string[]
  addedAt: number
  attempts: number
  lastError: string | null
}

export type HoldInput = {
  clientId: string
  pages: Blob[]
  names?: string[]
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
      db.onversionchange = () => {
        db.close()
        cachedDb = null
        dbPromise = null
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
  const db = await openDb()
  const addedAt = input.addedAt ?? Math.max(Date.now(), lastAddedAt + 1)
  if (addedAt > lastAddedAt) lastAddedAt = addedAt
  const names =
    input.names ??
    input.pages.map((page, index) => (page instanceof File ? page.name : `page-${index + 1}`))
  const record: HeldPaper = {
    v: 1,
    clientId: input.clientId,
    pages: input.pages,
    names,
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

export async function noteAttempt(clientId: string, error: string | null): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    const store = tx.objectStore(STORE_NAME)
    const getReq = store.get(clientId)
    getReq.onsuccess = () => {
      const existing = getReq.result as HeldPaper | undefined
      if (existing !== undefined) {
        store.put({
          ...existing,
          attempts: existing.attempts + 1,
          lastError: error,
        })
      }
    }
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
  await refreshSnapshot()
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
