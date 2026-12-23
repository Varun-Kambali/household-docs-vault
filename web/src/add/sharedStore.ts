// Files another app shared to Arca, kept in IndexedDB until they leave the Add tray. The service
// worker writes them and Add reads them. They are not dropped as soon as Add has shown them: on
// Android the next share replaces the open page, and with it everything held only in memory. A
// database of its own, so the worker and the page never wait for each other over the held papers.
//
// The worker before this one writes to `arca-shared`, version 1, bytes inside the row, and after an
// update it is still in charge until the person taps Reload. That database is never upgraded, moved
// or rewritten: what it holds is taken from where it is and deleted there. The reading of it can go
// once every phone has opened this version.
import { isOutOfSpace, waitForTx } from './idb.ts'
import { maxBytesOf } from './pick.ts'

// What is known of each file is in one store and its bytes in another: the list is read on every
// visit to Add, and a recording can be 200 MB.
export type SharedFile = {
  /** Negative for a file still in the old database. */
  id: number
  /** The same for the files that were shared together. */
  share: string
  name: string
  type: string
  /** Over the limit: only its name is kept, so Add can say why. */
  tooLarge: boolean
  /** Whose visit was chosen for it in the tray, kept for when the page is replaced. */
  person?: string
}

const DB_NAME = 'arca-shared-files'
const STORE_NAME = 'files'
const BYTES_STORE = 'bytes'
// The person chosen for a file in the old database: its row is not written again.
const PERSONS_STORE = 'persons'
const OLD_DB = 'arca-shared'
const OLD_STORE = 'files'

/** A row as the old database keeps it, bytes and all. */
type OldRow = Omit<SharedFile, 'tooLarge' | 'person'> & { bytes: ArrayBuffer | null }

function openDb(name: string, create: (db: IDBDatabase) => void): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1)
    request.onupgradeneeded = () => create(request.result)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

const openCurrent = (): Promise<IDBDatabase> =>
  openDb(DB_NAME, (db) => {
    db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true })
    db.createObjectStore(BYTES_STORE)
    db.createObjectStore(PERSONS_STORE, { keyPath: 'id' })
  })

// Exactly as the old worker makes it, so that it still works if this one opened it first.
const openOld = (): Promise<IDBDatabase> =>
  openDb(OLD_DB, (db) => {
    db.createObjectStore(OLD_STORE, { keyPath: 'id', autoIncrement: true })
  })

async function inStores(
  opening: Promise<IDBDatabase>,
  stores: string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction, fail: (error: unknown) => void) => void,
): Promise<void> {
  const db = await opening
  try {
    const tx = db.transaction(stores, mode)
    await waitForTx(tx, (fail) => work(tx, fail))
  } finally {
    db.close()
  }
}

/** All of one share or none of it. */
export async function keepShared(files: readonly File[]): Promise<'ok' | 'no-space'> {
  const share = crypto.randomUUID()
  // Every byte is read before the transaction opens: one that waits for a read closes by itself.
  const read = await Promise.all(
    files.map(async (file) => ({
      file,
      bytes: file.size > maxBytesOf(file) ? null : await file.arrayBuffer(),
    })),
  )
  try {
    await inStores(openCurrent(), [STORE_NAME, BYTES_STORE], 'readwrite', (tx, fail) => {
      for (const { file, bytes } of read) {
        const { name, type } = file
        const added = tx
          .objectStore(STORE_NAME)
          .add({ share, name, type, tooLarge: bytes === null })
        if (bytes === null) continue
        added.onsuccess = () => {
          try {
            tx.objectStore(BYTES_STORE).put(bytes, added.result)
          } catch (error) {
            fail(error)
          }
        }
      }
    })
  } catch (error) {
    if (isOutOfSpace(error)) return 'no-space'
    throw error
  }
  return 'ok'
}

async function currentFiles(): Promise<{ rows: SharedFile[]; persons: Map<number, string> }> {
  let files!: IDBRequest
  let persons!: IDBRequest
  await inStores(openCurrent(), [STORE_NAME, PERSONS_STORE], 'readonly', (tx) => {
    files = tx.objectStore(STORE_NAME).getAll()
    persons = tx.objectStore(PERSONS_STORE).getAll()
  })
  return {
    rows: files.result as SharedFile[],
    persons: new Map(
      (persons.result as { id: number; person: string }[]).map((row) => [row.id, row.person]),
    ),
  }
}

// A cursor, so that one file's bytes are in memory at a time, and none are kept.
async function oldFiles(): Promise<SharedFile[]> {
  const rows: SharedFile[] = []
  await inStores(openOld(), [OLD_STORE], 'readonly', (tx) => {
    const request = tx.objectStore(OLD_STORE).openCursor()
    request.onsuccess = () => {
      const cursor = request.result
      if (cursor === null) return
      const { id, share, name, type, bytes } = cursor.value as OldRow
      rows.push({ id: -id, share, name, type, tooLarge: bytes === null })
      cursor.continue()
    }
  })
  return rows
}

/** Oldest first. A database that cannot be read does not hide what the other holds. */
export async function sharedFiles(): Promise<SharedFile[]> {
  const [before, now] = await Promise.allSettled([oldFiles(), currentFiles()])
  const earlier = before.status === 'fulfilled' ? before.value : []
  const later = now.status === 'fulfilled' ? now.value : { rows: [], persons: new Map() }
  const rows = [
    ...earlier.map((row) => {
      const person = later.persons.get(row.id) as string | undefined
      return person === undefined ? row : { ...row, person }
    }),
    ...later.rows,
  ]
  const failed = before.status === 'rejected' ? before : now.status === 'rejected' ? now : null
  if (failed !== null && rows.length === 0) throw failed.reason
  return rows
}

export async function sharedBytes(id: number): Promise<ArrayBuffer | undefined> {
  const [opening, store] = id < 0 ? [openOld(), OLD_STORE] : [openCurrent(), BYTES_STORE]
  let request!: IDBRequest
  await inStores(opening, [store], 'readonly', (tx) => {
    request = tx.objectStore(store).get(Math.abs(id))
  })
  if (id >= 0) return request.result as ArrayBuffer | undefined
  return (request.result as OldRow | undefined)?.bytes ?? undefined
}

export function setSharedPerson(ids: readonly number[], person: string): Promise<void> {
  return inStores(openCurrent(), [STORE_NAME, PERSONS_STORE], 'readwrite', (tx) => {
    for (const id of ids) {
      if (id < 0) {
        tx.objectStore(PERSONS_STORE).put({ id, person })
        continue
      }
      const files = tx.objectStore(STORE_NAME)
      const request = files.get(id)
      request.onsuccess = () => {
        const row = request.result as SharedFile | undefined
        if (row !== undefined) files.put({ ...row, person })
      }
    }
  })
}

export async function dropShared(ids: readonly number[]): Promise<void> {
  const before = ids.filter((id) => id < 0)
  if (before.length > 0) {
    await inStores(openOld(), [OLD_STORE], 'readwrite', (tx) => {
      for (const id of before) tx.objectStore(OLD_STORE).delete(-id)
    })
  }
  await inStores(openCurrent(), [STORE_NAME, BYTES_STORE, PERSONS_STORE], 'readwrite', (tx) => {
    for (const id of ids) {
      if (id < 0) {
        tx.objectStore(PERSONS_STORE).delete(id)
        continue
      }
      tx.objectStore(STORE_NAME).delete(id)
      tx.objectStore(BYTES_STORE).delete(id)
    }
  })
}

export async function clearShared(): Promise<void> {
  await inStores(openOld(), [OLD_STORE], 'readwrite', (tx) => {
    tx.objectStore(OLD_STORE).clear()
  })
  await inStores(openCurrent(), [STORE_NAME, BYTES_STORE, PERSONS_STORE], 'readwrite', (tx) => {
    tx.objectStore(STORE_NAME).clear()
    tx.objectStore(BYTES_STORE).clear()
    tx.objectStore(PERSONS_STORE).clear()
  })
}
