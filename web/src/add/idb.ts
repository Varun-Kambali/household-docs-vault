// What the stores on this phone share. No React here: the service worker uses it too.
export function isQuotaError(error: unknown): boolean {
  const err = error as { name?: string; code?: number } | null | undefined
  return err?.name === 'QuotaExceededError' || err?.code === 22
}

// A phone with no room to make or grow a database often says only that it gave up.
export function isOutOfSpace(error: unknown): boolean {
  return isQuotaError(error) || (error as { name?: string } | null)?.name === 'AbortError'
}

export function waitForTx(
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
    // A request that fails aborts the transaction, and only then does tx.error say why. The error
    // event comes first, while it is still null: a full phone would not be known as one.
    tx.onabort = () => fail(tx.error)
    if (setup !== undefined) {
      try {
        setup(abortAndFail)
      } catch (error) {
        abortAndFail(error)
      }
    }
  })
}

/** One database at version 1, opened once and again after the browser closes it. */
export function database(name: string, create: (db: IDBDatabase) => void) {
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

export type Table = { db: ReturnType<typeof database>; store: string }

/** A transaction of its own on one store, resolved with the last request's result. */
export async function inTable<T>(
  { db, store }: Table,
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest,
): Promise<T> {
  const tx = (await db.open()).transaction(store, mode)
  let request!: IDBRequest
  await waitForTx(tx, () => {
    request = work(tx.objectStore(store))
  })
  return request.result as T
}

/**
 * Rows that carry bytes, and beside them what is known of each without its bytes.
 *
 * A row can be 120 MB, and a list that carried them would get the page killed. Whether the row is
 * there is the only truth about whether something is held, because the app before an update reads,
 * writes and deletes the same rows. What is beside is made from a row, read once: it can be thrown
 * away at any time, and one that cannot be written (a full phone) is kept for this page only.
 */
export function beside<K extends IDBValidKey, D>({
  rows,
  list,
  keyOf,
  describe,
  unreadable,
}: {
  rows: Table
  list: Table
  keyOf: (item: D) => K
  describe: (row: unknown, key: K) => D
  unreadable: (key: K) => D
}) {
  const unwritten = new Map<K, D>()
  // Made while what is beside could not be read: kept from the disk, and gives way to it.
  const guessed = new Map<K, D>()
  let tail: Promise<unknown> = Promise.resolve()

  // One at a time, so that a row's bytes are read once however many ask at once.
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const done = tail.then(work)
    tail = done.catch(() => undefined)
    return done
  }

  async function write(item: D): Promise<void> {
    try {
      await inTable(list, 'readwrite', (store) => store.put(item))
      unwritten.delete(keyOf(item))
    } catch {
      unwritten.set(keyOf(item), item)
    }
  }

  // A failed read is not an empty list: nothing may be written over what could not be seen.
  async function known() {
    const written = await inTable<D[]>(list, 'readonly', (store) => store.getAll()).catch(
      () => null,
    )
    const beside = (written ?? []).map((item) => [keyOf(item), item] as const)
    const have = new Map([...guessed, ...beside, ...unwritten])
    const keep = async (item: D): Promise<void> => {
      if (written === null) guessed.set(keyOf(item), item)
      else await write(item)
    }
    return { have, keep }
  }

  // Tidying only: what cannot be deleted now is dropped by a later listing.
  async function forget(keys: readonly K[]): Promise<void> {
    for (const key of keys) {
      unwritten.delete(key)
      guessed.delete(key)
    }
    if (keys.length === 0) return
    await inTable(list, 'readwrite', (store) => {
      let last!: IDBRequest
      for (const key of keys) last = store.delete(key)
      return last
    }).catch(() => undefined)
  }

  async function readAll(): Promise<D[]> {
    // What is beside is read first: one written after the keys were read must not look left over.
    const { have, keep } = await known()
    const keys = await inTable<K[]>(rows, 'readonly', (store) => store.getAllKeys())
    const found: D[] = []
    for (const key of keys) {
      let item = have.get(key)
      if (item === undefined) {
        try {
          // One row at a time: each is let go before the next is read.
          const row = await inTable<unknown>(rows, 'readonly', (store) => store.get(key))
          if (row === undefined) continue
          item = describe(row, key)
          await keep(item)
        } catch {
          // Listed all the same, so that it can be discarded.
          item = unreadable(key)
        }
      }
      found.push(item)
    }
    const held = new Set(keys)
    await forget([...have.keys()].filter((key) => !held.has(key)))
    return found
  }

  return {
    /** Everything there is a row for. */
    list: (): Promise<D[]> => inTurn(readAll),

    /** Write a row, and what is already known of it so that it is not read back. */
    add: (item: D, row: unknown): Promise<void> =>
      inTurn(async () => {
        await inTable(rows, 'readwrite', (store) => store.put(row))
        await write(item)
      }),

    /** Change what is beside a row. The row is not read or written. */
    change: (key: K, next: (item: D) => D): Promise<void> =>
      inTurn(async () => {
        const { have, keep } = await known()
        const item = have.get(key)
        if (item !== undefined) await keep(next(item))
      }),

    remove: (keys: readonly K[]): Promise<void> =>
      inTurn(async () => {
        if (keys.length === 0) return
        await inTable(rows, 'readwrite', (store) => {
          let last!: IDBRequest
          for (const key of keys) last = store.delete(key)
          return last
        })
        await forget(keys)
      }),

    clear: (): Promise<void> =>
      inTurn(async () => {
        await inTable(rows, 'readwrite', (store) => store.clear())
        unwritten.clear()
        guessed.clear()
        await inTable(list, 'readwrite', (store) => store.clear()).catch(() => undefined)
      }),

    reset(): void {
      rows.db.reset()
      list.db.reset()
      unwritten.clear()
      guessed.clear()
      tail = Promise.resolve()
    },
  }
}
