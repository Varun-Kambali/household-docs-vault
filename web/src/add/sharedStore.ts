// Files another app shared to Arca, kept in IndexedDB until they leave the Add tray. The service
// worker writes them and Add reads them. They are not dropped as soon as Add has shown them: on
// Android the next share replaces the open page, and with it everything held only in memory. A
// database of its own, so the worker and the page never wait for each other over the held papers.
import { isQuotaError, waitForTx } from './idb.ts'
import { maxBytesOf } from './pick.ts'

// What is known of each file is in one store and its bytes in another: the list is read on every
// visit to Add, and a recording can be 200 MB.
export type SharedFile = {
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

const DB_NAME = 'arca-shared'
const DB_VERSION = 2
const STORE_NAME = 'files'
const BYTES_STORE = 'bytes'

/** A row as version 1 kept it, bytes and all. */
type FirstRow = Omit<SharedFile, 'tooLarge'> & { bytes: ArrayBuffer | null }

// Inside the upgrade: a share is in the old shape or the new and never between.
function moveBytesOut(tx: IDBTransaction): void {
  const request = tx.objectStore(STORE_NAME).openCursor()
  request.onsuccess = () => {
    const cursor = request.result
    if (cursor === null) return
    try {
      const { bytes, ...row } = cursor.value as FirstRow
      if (bytes !== null) tx.objectStore(BYTES_STORE).put(bytes, row.id)
      cursor.update({ ...row, tooLarge: bytes === null })
      cursor.continue()
    } catch {
      tx.abort()
    }
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = (event) => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true })
      }
      db.createObjectStore(BYTES_STORE)
      if (event.oldVersion === 1) moveBytesOut(request.transaction!)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function inStores(
  mode: IDBTransactionMode,
  work: (files: IDBObjectStore, bytes: IDBObjectStore, fail: (error: unknown) => void) => void,
): Promise<void> {
  const db = await openDb()
  try {
    const tx = db.transaction([STORE_NAME, BYTES_STORE], mode)
    await waitForTx(tx, (fail) =>
      work(tx.objectStore(STORE_NAME), tx.objectStore(BYTES_STORE), fail),
    )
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
    await inStores('readwrite', (store, blobs, fail) => {
      for (const { file, bytes } of read) {
        const { name, type } = file
        const added = store.add({ share, name, type, tooLarge: bytes === null })
        if (bytes === null) continue
        added.onsuccess = () => {
          try {
            blobs.put(bytes, added.result)
          } catch (error) {
            fail(error)
          }
        }
      }
    })
  } catch (error) {
    if (isQuotaError(error)) return 'no-space'
    throw error
  }
  return 'ok'
}

export async function sharedFiles(): Promise<SharedFile[]> {
  let rows: SharedFile[] = []
  await inStores('readonly', (store) => {
    const request = store.getAll()
    request.onsuccess = () => {
      rows = request.result as SharedFile[]
    }
  })
  return rows
}

export async function sharedBytes(id: number): Promise<ArrayBuffer | undefined> {
  let bytes: ArrayBuffer | undefined
  await inStores('readonly', (_, blobs) => {
    const request = blobs.get(id)
    request.onsuccess = () => {
      bytes = request.result as ArrayBuffer | undefined
    }
  })
  return bytes
}

export function setSharedPerson(ids: readonly number[], person: string): Promise<void> {
  return inStores('readwrite', (store) => {
    for (const id of ids) {
      const request = store.get(id)
      request.onsuccess = () => {
        const row = request.result as SharedFile | undefined
        if (row !== undefined) store.put({ ...row, person })
      }
    }
  })
}

export function dropShared(ids: readonly number[]): Promise<void> {
  return inStores('readwrite', (store, blobs) => {
    for (const id of ids) {
      store.delete(id)
      blobs.delete(id)
    }
  })
}

export function clearShared(): Promise<void> {
  return inStores('readwrite', (store, blobs) => {
    store.clear()
    blobs.clear()
  })
}
