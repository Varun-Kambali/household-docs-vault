// Holds papers in IndexedDB when Send is pressed, until the Mac confirms them. New ones go into
// `arca-held`: the list in one store (`papers`) and the pages' bytes in another (`pages`, plain
// ArrayBuffers, which WebKit Private Browsing and Safari keep reliably). A recording can be 200 MB:
// the list is read and rewritten often and must never carry it, or the phone kills the page.
//
// The app before this one kept them in `arca`, version 1, bytes inside the list row. That database
// is never upgraded, moved or rewritten: on the first opening after an update the old service
// worker and the old app it keeps are still in charge, and must go on using it. What it holds is
// listed, sent from where it is, and then deleted there. The reading of `arca` can go once every
// phone has opened this version and has nothing left in it.
import { useEffect, useSyncExternalStore } from 'react'

import { isOutOfSpace, waitForTx } from './idb.ts'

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
  /** 1 while it is still in the old database. */
  v: 1 | 2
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

export const UNREADABLE =
  'This phone could not read this paper. If it stays, discard it and add it again.'

const DB_NAME = 'arca-held'
const STORE_NAME = 'papers'
const BYTES_STORE = 'pages'
// What happened to the tries of an old paper: writing that into its own row would rewrite its bytes.
const NOTES_STORE = 'notes'
const OLD_DB = 'arca'
const OLD_STORE = 'held'

// A page's bytes are under [clientId, its number].
const pagesOf = (clientId: string): IDBKeyRange =>
  IDBKeyRange.bound([clientId, 0], [clientId, Number.MAX_SAFE_INTEGER])

/** A row as the old database keeps it, bytes and all. */
type OldRow = Omit<HeldPaper, 'v' | 'pages'> & { v: 1; pages: HeldPage[] }

type Note = { clientId: string; attempts: number; lastError: string | null }

/** One database, opened once and again after the browser closes it. */
function database(name: string, create: (db: IDBDatabase) => void) {
  let opening: Promise<IDBDatabase> | null = null
  let opened: IDBDatabase | null = null
  return {
    open(): Promise<IDBDatabase> {
      if (opening !== null) return opening
      opening = new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name, 1)
        request.onupgradeneeded = () => create(request.result)
        request.onsuccess = () => {
          const db = request.result
          opened = db
          const clear = (): void => {
            if (opened === db) opened = null
            opening = null
          }
          db.onclose = clear
          db.onversionchange = () => {
            db.close()
            clear()
          }
          resolve(db)
        }
        request.onerror = () => {
          opening = null
          reject(request.error)
        }
      })
      return opening
    },
    reset(): void {
      opened?.close()
      opened = null
      opening = null
    },
  }
}

const current = database(DB_NAME, (db) => {
  db.createObjectStore(STORE_NAME, { keyPath: 'clientId' })
  db.createObjectStore(BYTES_STORE)
  db.createObjectStore(NOTES_STORE, { keyPath: 'clientId' })
})
// Exactly as the old app makes it, so that it still works if this one opened it first.
const old = database(OLD_DB, (db) => {
  if (!db.objectStoreNames.contains(OLD_STORE)) {
    db.createObjectStore(OLD_STORE, { keyPath: 'clientId' })
  }
})

let persistAsked = false
let lastAddedAt = 0
let snapshot: HeldPaper[] = []
let loadedOnce = false
const watchers = new Set<() => void>()
// Old rows as described, so that each one's bytes are read from the disk once.
const described = new Map<string, HeldPaper>()
// The notes on old papers when the phone has no room to write them down.
const unwritten = new Map<string, Note>()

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

const describe = ({ name, type, bytes }: HeldPage): HeldPageInfo => ({
  name,
  type,
  size: bytes.byteLength,
})

/** One request in a transaction of its own, resolved when that has finished. */
async function one<T>(
  db: Promise<IDBDatabase>,
  store: string,
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest,
): Promise<T> {
  const tx = (await db).transaction(store, mode)
  let request!: IDBRequest
  await waitForTx(tx, () => {
    request = work(tx.objectStore(store))
  })
  return request.result as T
}

async function readCurrent(): Promise<HeldPaper[]> {
  try {
    await current.open()
  } catch (error) {
    // Opening a database that is there takes no room: this one was never made, so holds nothing.
    if (isOutOfSpace(error)) return []
    throw error
  }
  return one(current.open(), STORE_NAME, 'readonly', (store) => store.getAll())
}

async function noteOn(clientId: string): Promise<Note | undefined> {
  const written = await one<Note | undefined>(current.open(), NOTES_STORE, 'readonly', (store) =>
    store.get(clientId),
  ).catch(() => undefined)
  return unwritten.get(clientId) ?? written
}

// One row at a time: each is let go before the next is read.
async function oldPaper(clientId: string): Promise<HeldPaper | undefined> {
  const known = described.get(clientId)
  if (known !== undefined) return known
  try {
    const row = await one<OldRow | undefined>(old.open(), OLD_STORE, 'readonly', (store) =>
      store.get(clientId),
    )
    if (row === undefined) return undefined
    const paper: HeldPaper = { ...row, pages: row.pages.map(describe) }
    described.set(clientId, paper)
    return paper
  } catch {
    // Listed all the same, so it can be discarded and the ones behind it are not held up.
    const page = { name: 'A paper', type: '', size: 0 }
    return { v: 1, clientId, pages: [page], addedAt: 0, attempts: 0, lastError: UNREADABLE }
  }
}

async function readOld(): Promise<HeldPaper[]> {
  const keys = await one<string[]>(old.open(), OLD_STORE, 'readonly', (store) => store.getAllKeys())
  const papers: HeldPaper[] = []
  for (const clientId of keys) {
    const paper = await oldPaper(clientId)
    if (paper === undefined) continue
    const note = await noteOn(clientId)
    papers.push(
      note === undefined
        ? paper
        : { ...paper, attempts: paper.attempts + note.attempts, lastError: note.lastError },
    )
  }
  return papers
}

// A database that cannot be read, such as a new one on a full phone, must not hide what the other
// holds. With nothing to show from the other, the failure is told.
async function readBoth(): Promise<HeldPaper[]> {
  const read = await Promise.allSettled([readCurrent(), readOld()])
  const found = new Map<string, HeldPaper>()
  for (const half of read) {
    if (half.status === 'rejected') continue
    for (const paper of half.value) {
      if (!found.has(paper.clientId)) found.set(paper.clientId, paper)
    }
  }
  const failed = read.find((half) => half.status === 'rejected')
  if (failed !== undefined && found.size === 0) throw failed.reason
  return [...found.values()].sort((a, b) => a.addedAt - b.addedAt)
}

async function refreshSnapshot(): Promise<HeldPaper[]> {
  const rows = await readBoth()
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

  const addedAt = input.addedAt ?? Math.max(Date.now(), lastAddedAt + 1)
  if (addedAt > lastAddedAt) lastAddedAt = addedAt
  const record: HeldPaper = {
    v: 2,
    clientId: input.clientId,
    pages: pages.map(describe),
    ...(input.person === undefined ? {} : { person: input.person }),
    addedAt,
    attempts: 0,
    lastError: null,
  }

  try {
    const tx = (await current.open()).transaction([STORE_NAME, BYTES_STORE], 'readwrite')
    await waitForTx(tx, () => {
      pages.forEach((page, index) => {
        tx.objectStore(BYTES_STORE).put(page.bytes, [input.clientId, index])
      })
      tx.objectStore(STORE_NAME).put(record)
    })
  } catch (error) {
    if (isOutOfSpace(error)) return 'no-space'
    throw error
  }

  askPersistOnce()
  await refreshSnapshot()
  return 'ok'
}

export async function heldPapers(): Promise<HeldPaper[]> {
  return refreshSnapshot()
}

const oldRow = (clientId: string): Promise<OldRow | undefined> =>
  one(old.open(), OLD_STORE, 'readonly', (store) => store.get(clientId))

const isOld = async (clientId: string): Promise<boolean> =>
  (await one(old.open(), OLD_STORE, 'readonly', (store) => store.getKey(clientId))) !== undefined

/** One paper's pages with their bytes, for sending it. Null when it is no longer held; throws when
 * it is held and cannot be read. */
export async function heldPages(clientId: string): Promise<HeldPage[] | null> {
  const before = await oldRow(clientId).catch(() => undefined)
  let pages: (HeldPageInfo | HeldPage)[]
  let bytes: (ArrayBuffer | undefined)[]
  if (before !== undefined) {
    pages = before.pages
    bytes = before.pages.map((page) => page.bytes)
  } else {
    const tx = (await current.open()).transaction([STORE_NAME, BYTES_STORE], 'readonly')
    let row!: IDBRequest
    let all!: IDBRequest
    await waitForTx(tx, () => {
      row = tx.objectStore(STORE_NAME).get(clientId)
      all = tx.objectStore(BYTES_STORE).getAll(pagesOf(clientId))
    })
    const found = row.result as HeldPaper | undefined
    if (found === undefined) return null
    pages = found.pages
    bytes = all.result as ArrayBuffer[]
  }
  return pages.map(({ name, type }, index) => {
    const held = bytes[index]
    if (held === undefined) throw new Error(UNREADABLE)
    return { name, type, bytes: held }
  })
}

export async function dropPaper(clientId: string): Promise<void> {
  const before = await isOld(clientId).catch(() => false)
  if (before) {
    await one(old.open(), OLD_STORE, 'readwrite', (store) => store.delete(clientId))
    described.delete(clientId)
    unwritten.delete(clientId)
  }
  const removed = (async () => {
    const tx = (await current.open()).transaction(
      [STORE_NAME, BYTES_STORE, NOTES_STORE],
      'readwrite',
    )
    await waitForTx(tx, () => {
      tx.objectStore(STORE_NAME).delete(clientId)
      tx.objectStore(BYTES_STORE).delete(pagesOf(clientId))
      tx.objectStore(NOTES_STORE).delete(clientId)
    })
  })()
  // An old paper is gone by now, and a full phone may have no new database to tidy.
  await (before ? removed.catch(() => undefined) : removed)
  await refreshSnapshot()
}

export async function noteAttempt(
  clientId: string,
  error: string | null,
): Promise<HeldPaper | undefined> {
  if (await isOld(clientId).catch(() => false)) {
    const attempts = ((await noteOn(clientId))?.attempts ?? 0) + 1
    const note: Note = { clientId, attempts, lastError: error }
    try {
      await one(current.open(), NOTES_STORE, 'readwrite', (store) => store.put(note))
      unwritten.delete(clientId)
    } catch {
      unwritten.set(clientId, note)
    }
  } else {
    const tx = (await current.open()).transaction(STORE_NAME, 'readwrite')
    await waitForTx(tx, (fail) => {
      const store = tx.objectStore(STORE_NAME)
      const getReq = store.get(clientId)
      getReq.onsuccess = () => {
        const existing = getReq.result as HeldPaper | undefined
        if (existing === undefined) return
        try {
          store.put({ ...existing, attempts: existing.attempts + 1, lastError: error })
        } catch (putError) {
          fail(putError)
        }
      }
    })
  }
  return (await refreshSnapshot()).find((paper) => paper.clientId === clientId)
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
  current.reset()
  old.reset()
  described.clear()
  unwritten.clear()
  persistAsked = false
  lastAddedAt = 0
  snapshot = []
  loadedOnce = false
  notify()
}
