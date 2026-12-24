// Holds papers in IndexedDB when Send is pressed, until the Mac confirms them: `arca`, store
// `held`, version 1, one row a paper with its pages' bytes (plain ArrayBuffers, which WebKit Private
// Browsing and Safari keep reliably) inside it. The app before an update goes on using this store
// until Reload is tapped, so the database is never upgraded and a row keeps that shape, with
// `person` added: then it lists, sends and asks about every paper held here, and this app about
// every paper it holds. What each row holds, without the bytes, is kept beside it (see idb.ts).
import { useEffect, useSyncExternalStore } from 'react'

import { beside, database, inTable, isOutOfSpace, type Table } from './idb.ts'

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

const ROWS: Table = {
  // Exactly as the app before this one makes it.
  db: database('arca', (db) => {
    if (!db.objectStoreNames.contains('held')) {
      db.createObjectStore('held', { keyPath: 'clientId' })
    }
  }),
  store: 'held',
}

/** A row of `held`, bytes and all. */
type Row = Omit<HeldPaper, 'pages'> & { v: 1; pages: HeldPage[] }

const describePage = ({ name, type, bytes }: HeldPage): HeldPageInfo => ({
  name,
  type,
  size: bytes.byteLength,
})

// Without the row's own `v`, which says nothing here.
const describe = ({ clientId, pages, person, addedAt, attempts, lastError }: Row): HeldPaper => ({
  clientId,
  pages: pages.map(describePage),
  ...(person === undefined ? {} : { person }),
  addedAt,
  attempts,
  lastError,
})

const held = beside<string, HeldPaper>({
  rows: ROWS,
  list: {
    db: database('arca-list', (db) => db.createObjectStore('papers', { keyPath: 'clientId' })),
    store: 'papers',
  },
  keyOf: (paper) => paper.clientId,
  describe: (row) => describe(row as Row),
  unreadable: (clientId) => ({
    clientId,
    pages: [{ name: 'A paper', type: '', size: 0 }],
    addedAt: 0,
    attempts: 0,
    lastError: UNREADABLE,
  }),
})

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

async function refreshSnapshot(): Promise<HeldPaper[]> {
  const papers = (await held.list()).sort((a, b) => a.addedAt - b.addedAt)
  snapshot = papers
  loadedOnce = true
  notify()
  return papers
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
  const row: Row = {
    v: 1,
    clientId: input.clientId,
    pages,
    ...(input.person === undefined ? {} : { person: input.person }),
    addedAt,
    attempts: 0,
    lastError: null,
  }

  try {
    await held.add(describe(row), row)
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

/** One paper's pages with their bytes, and its person, for sending it. Null when it is no longer
 * held; throws when it is held and cannot be read. */
export async function heldRow(
  clientId: string,
): Promise<{ pages: HeldPage[]; person?: string } | null> {
  const row = await inTable<Row | undefined>(ROWS, 'readonly', (store) => store.get(clientId))
  return row ?? null
}

export async function dropPaper(clientId: string): Promise<void> {
  await held.remove([clientId])
  await refreshSnapshot()
}

export async function noteAttempt(
  clientId: string,
  error: string | null,
): Promise<HeldPaper | undefined> {
  await held.change(clientId, (paper) => ({
    ...paper,
    attempts: paper.attempts + 1,
    lastError: error,
  }))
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
  held.reset()
  persistAsked = false
  lastAddedAt = 0
  snapshot = []
  loadedOnce = false
  notify()
}
