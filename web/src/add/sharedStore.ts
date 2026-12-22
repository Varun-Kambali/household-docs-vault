// Files another app shared to Arca, kept in IndexedDB until they leave the Add tray. The service
// worker writes them and Add reads them. They are not dropped as soon as Add has shown them: on
// Android the next share replaces the open page, and with it everything held only in memory. A
// database of its own, so the worker and the page never wait for each other over the held papers.
import { isQuotaError, waitForTx } from './idb.ts'
import { MAX_UPLOAD_BYTES } from './pick.ts'

export type SharedFile = {
  id: number
  /** The same for the files that were shared together. */
  share: string
  name: string
  type: string
  /** Null when the file is over the limit: only its name is kept, so Add can say why. */
  bytes: ArrayBuffer | null
}

const DB_NAME = 'arca-shared'
const DB_VERSION = 1
const STORE_NAME = 'files'

function openDb(): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function inStore(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => void,
): Promise<void> {
  const db = await openDb()
  try {
    const tx = db.transaction(STORE_NAME, mode)
    await waitForTx(tx, () => work(tx.objectStore(STORE_NAME)))
  } finally {
    db.close()
  }
}

/** All of one share or none of it. */
export async function keepShared(files: readonly File[]): Promise<'ok' | 'no-space'> {
  const share = crypto.randomUUID()
  // Every byte is read before the transaction opens: one that waits for a read closes by itself.
  const rows: Omit<SharedFile, 'id'>[] = await Promise.all(
    files.map(async (file) => ({
      share,
      name: file.name,
      type: file.type,
      bytes: file.size > MAX_UPLOAD_BYTES ? null : await file.arrayBuffer(),
    })),
  )
  try {
    await inStore('readwrite', (store) => {
      for (const row of rows) store.add(row)
    })
  } catch (error) {
    if (isQuotaError(error)) return 'no-space'
    throw error
  }
  return 'ok'
}

export async function sharedFiles(): Promise<SharedFile[]> {
  let rows: SharedFile[] = []
  await inStore('readonly', (store) => {
    const request = store.getAll()
    request.onsuccess = () => {
      rows = request.result as SharedFile[]
    }
  })
  return rows
}

export function dropShared(ids: readonly number[]): Promise<void> {
  return inStore('readwrite', (store) => {
    for (const id of ids) store.delete(id)
  })
}

export function clearShared(): Promise<void> {
  return inStore('readwrite', (store) => {
    store.clear()
  })
}
