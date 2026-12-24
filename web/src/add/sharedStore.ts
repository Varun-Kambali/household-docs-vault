// Files another app shared to Arca, kept in IndexedDB until they leave the Add tray. The service
// worker writes them and Add reads them. They are not dropped as soon as Add has shown them: on
// Android the next share replaces the open page, and with it everything held only in memory. A
// database of its own, so the worker and the page never wait for each other over the held papers.
//
// `arca-shared`, store `files`, version 1, one row a file with its bytes. After an update the worker
// before it stays in charge until Reload is tapped, and writes the same rows. What each row holds,
// without the bytes, and the person chosen for it are kept beside it (see idb.ts).
import { beside, database, inTable, isOutOfSpace, waitForTx, type Table } from './idb.ts'
import { maxBytesOf } from './pick.ts'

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
  /** Its row could not be read, so even its name is not known. */
  unreadable?: true
}

/** A row of `files`, bytes and all. */
type Row = Omit<SharedFile, 'tooLarge' | 'person' | 'unreadable'> & { bytes: ArrayBuffer | null }

const ROWS: Table = {
  // Exactly as the worker before this one makes it.
  db: database('arca-shared', (db) => {
    db.createObjectStore('files', { keyPath: 'id', autoIncrement: true })
  }),
  store: 'files',
}

const kept = beside<number, SharedFile>({
  rows: ROWS,
  list: {
    db: database('arca-shared-list', (db) => db.createObjectStore('files', { keyPath: 'id' })),
    store: 'files',
  },
  keyOf: (file) => file.id,
  describe: (row) => {
    const { id, share, name, type, bytes } = row as Row
    return { id, share, name, type, tooLarge: bytes === null }
  },
  unreadable: (id) => ({
    id,
    share: String(id),
    name: 'A shared file',
    type: '',
    tooLarge: false,
    unreadable: true,
  }),
})

/** All of one share or none of it. */
export async function keepShared(files: readonly File[]): Promise<'ok' | 'no-space'> {
  const share = crypto.randomUUID()
  // Every byte is read before the transaction opens: one that waits for a read closes by itself.
  const rows: Omit<Row, 'id'>[] = await Promise.all(
    files.map(async (file) => ({
      share,
      name: file.name,
      type: file.type,
      bytes: file.size > maxBytesOf(file) ? null : await file.arrayBuffer(),
    })),
  )
  try {
    const tx = (await ROWS.db.open()).transaction(ROWS.store, 'readwrite')
    await waitForTx(tx, () => {
      for (const row of rows) tx.objectStore(ROWS.store).add(row)
    })
  } catch (error) {
    if (isOutOfSpace(error)) return 'no-space'
    throw error
  }
  return 'ok'
}

/** Oldest first. */
export const sharedFiles = (): Promise<SharedFile[]> => kept.list()

export async function sharedBytes(id: number): Promise<ArrayBuffer | undefined> {
  const row = await inTable<Row | undefined>(ROWS, 'readonly', (store) => store.get(id))
  return row?.bytes ?? undefined
}

export async function setSharedPerson(ids: readonly number[], person: string): Promise<void> {
  for (const id of ids) await kept.change(id, (file) => ({ ...file, person }))
}

export const dropShared = (ids: readonly number[]): Promise<void> => kept.remove(ids)

export const clearShared = (): Promise<void> => kept.clear()

export const resetSharedStore = (): void => kept.reset()
