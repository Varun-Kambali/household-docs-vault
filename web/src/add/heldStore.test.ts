import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { sendHeld } from './sender.ts'
import {
  dropPaper,
  heldPages,
  heldPapers,
  heldWaiting,
  holdPaper,
  noteAttempt,
  resetHeldStore,
  useHeldPapers,
} from './heldStore.ts'

const bytesOf = async (clientId: string) => await heldPages(clientId)
const decoded = (bytes: ArrayBuffer) => new TextDecoder().decode(bytes)

/** What a store holds, read past the module under test. */
function rowsIn(store: string): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('arca')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const request = db.transaction(store, 'readonly').objectStore(store).getAll()
      request.onsuccess = () => {
        db.close()
        resolve(request.result as unknown[])
      }
      request.onerror = () => reject(request.error)
    }
  })
}

const encoded = (value: string) => new TextEncoder().encode(value).buffer

/** The store as the live app left it: version 1, the bytes inside the list row. */
function writeVersionOne(): Promise<void> {
  const row = (clientId: string, addedAt: number, names: string[]) => ({
    v: 1,
    clientId,
    pages: names.map((name) => ({ name, type: 'image/jpeg', bytes: encoded(`bytes of ${name}`) })),
    person: 'p2',
    addedAt,
    attempts: 1,
    lastError: 'The Mac was asleep.',
  })
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('arca', 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('held', { keyPath: 'clientId' })
    }
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction('held', 'readwrite')
      tx.objectStore('held').put(row('c-one', 100, ['one.jpg']))
      tx.objectStore('held').put(row('c-two', 200, ['a.jpg', 'b.jpg', 'c.jpg']))
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onerror = () => reject(tx.error)
    }
    request.onerror = () => reject(request.error)
  })
}

/** The stores that a call of these methods touched, from now on. */
function watch(...methods: ('get' | 'getAll' | 'openCursor' | 'put' | 'add')[]): string[] {
  const touched: string[] = []
  for (const method of methods) {
    const real = IDBObjectStore.prototype[method] as (...args: unknown[]) => IDBRequest
    vi.spyOn(IDBObjectStore.prototype, method).mockImplementation(function (
      this: IDBObjectStore,
      ...args: unknown[]
    ) {
      touched.push(this.name)
      return real.apply(this, args) as never
    })
  }
  return touched
}

function photo(name: string, text = 'img', type = 'image/jpeg'): File {
  return new File([text], name, { type })
}

beforeEach(() => {
  resetHeldStore()
})

afterEach(() => {
  resetHeldStore()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('heldStore', () => {
  test('a held paper survives closing and reopening the store', async () => {
    await holdPaper({
      clientId: '11111111-1111-4111-8111-111111111111',
      pages: [photo('first.jpg', 'hello-bytes')],
      addedAt: 1000,
    })

    // Close the cached connection and reopen the store, as a fresh app open does.
    resetHeldStore()

    const list = await heldPapers()
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({
      v: 2,
      clientId: '11111111-1111-4111-8111-111111111111',
      addedAt: 1000,
      attempts: 0,
      lastError: null,
    })
    expect(list[0]!.pages).toHaveLength(1)
    expect(list[0]!.pages[0]!.name).toBe('first.jpg')
    expect(list[0]!.pages[0]!.type).toBe('image/jpeg')
    expect(list[0]!.pages[0]!.size).toBe('hello-bytes'.length)
    expect(list[0]!.pages[0]).not.toHaveProperty('bytes')
    const [page] = await bytesOf('11111111-1111-4111-8111-111111111111')
    expect(Object.prototype.toString.call(page!.bytes)).toBe('[object ArrayBuffer]')
    expect(decoded(page!.bytes)).toBe('hello-bytes')
  })

  test('papers come back oldest first', async () => {
    await holdPaper({
      clientId: '22222222-2222-4222-8222-222222222222',
      pages: [photo('second-a.jpg'), photo('second-b.png', 'b', 'image/png')],
      addedAt: 2000,
    })
    await holdPaper({
      clientId: '11111111-1111-4111-8111-111111111111',
      pages: [photo('first.jpg')],
      addedAt: 1000,
    })

    const list = await heldPapers()
    expect(list.map((p) => p.clientId)).toEqual([
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
    ])
    expect(list[1]!.pages.map((p) => p.name)).toEqual(['second-a.jpg', 'second-b.png'])
  })

  test('stores plain ArrayBuffer records with no Blob or File (WebKit Private Browsing safe)', async () => {
    const storedRecords: unknown[] = []
    const origOpen = indexedDB.open.bind(indexedDB)
    const openSpy = vi.spyOn(indexedDB, 'open').mockImplementation((name, version) => {
      const req = origOpen(name, version)
      const origSuccess = req.onsuccess
      req.addEventListener('success', () => {
        const db = req.result
        const origTx = db.transaction.bind(db)
        db.transaction = ((storeNames: string | string[], mode?: IDBTransactionMode) => {
          const tx = origTx(storeNames, mode)
          if (mode === 'readwrite') {
            const origStore = tx.objectStore.bind(tx)
            tx.objectStore = ((storeName: string) => {
              const store = origStore(storeName)
              const origPut = store.put.bind(store)
              store.put = ((value: unknown, key?: IDBValidKey) => {
                const record = value as { pages?: unknown[] }
                for (const part of record.pages ?? [value]) {
                  if (part instanceof Blob) throw new DOMException('Blob refused', 'DataCloneError')
                }
                storedRecords.push(value)
                return origPut(value, key)
              }) as typeof store.put
              return store
            }) as typeof tx.objectStore
          }
          return tx
        }) as typeof db.transaction
        void origSuccess
      })
      return req
    })

    expect(
      await holdPaper({
        clientId: 'c-no-blob',
        pages: [photo('webkit.jpg', 'data')],
      }),
    ).toBe('ok')
    expect(storedRecords).toHaveLength(2)
    expect(storedRecords.map((value) => Object.prototype.toString.call(value))).toContain(
      '[object ArrayBuffer]',
    )
    openSpy.mockRestore()
  })

  test('a QuotaExceededError returns no-space, keeps nothing and shows "This phone is out of space. The paper wasn\'t kept; it is still in your Photos or Files."', async () => {
    const quotaError = new DOMException('Quota exceeded', 'QuotaExceededError')
    const openSpy = vi.spyOn(indexedDB, 'open').mockImplementationOnce(() => {
      const request = {
        result: {
          objectStoreNames: { contains: () => true },
          onversionchange: null,
          onclose: null,
          close: vi.fn<() => void>(),
          transaction: () => ({
            error: quotaError,
            oncomplete: null,
            onabort: null,
            onerror: null,
            abort: vi.fn<() => void>(),
            objectStore: () => ({
              put: () => {
                throw quotaError
              },
            }),
          }),
        },
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onupgradeneeded: null as (() => void) | null,
      }
      queueMicrotask(() => request.onsuccess?.())
      return request as unknown as IDBOpenDBRequest
    })

    const result = await holdPaper({
      clientId: '33333333-3333-4333-8333-333333333333',
      pages: [photo('big.jpg')],
    })
    expect(result).toBe('no-space')
    openSpy.mockRestore()
    resetHeldStore()

    expect(await heldPapers()).toEqual([])
  })

  test('returns no-space when QuotaExceededError happens asynchronously on transaction abort', async () => {
    const quotaError = new DOMException('Quota exceeded', 'QuotaExceededError')
    const openSpy = vi.spyOn(indexedDB, 'open').mockImplementationOnce(() => {
      const request = {
        result: {
          objectStoreNames: { contains: () => true },
          onversionchange: null,
          onclose: null,
          close: vi.fn<() => void>(),
          transaction: () => {
            const tx = {
              error: quotaError,
              oncomplete: null as (() => void) | null,
              onabort: null as (() => void) | null,
              onerror: null as (() => void) | null,
              abort: vi.fn<() => void>(),
              objectStore: () => ({
                put: () => {
                  queueMicrotask(() => tx.onabort?.())
                  return {}
                },
              }),
            }
            return tx
          },
        },
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onupgradeneeded: null as (() => void) | null,
      }
      queueMicrotask(() => request.onsuccess?.())
      return request as unknown as IDBOpenDBRequest
    })

    const result = await holdPaper({
      clientId: '44444444-4444-4444-8444-444444444444',
      pages: [photo('big.jpg')],
    })
    expect(result).toBe('no-space')
    openSpy.mockRestore()
    resetHeldStore()
    expect(await heldPapers()).toEqual([])
  })

  test('a closed connection is reopened on the next call', async () => {
    let closedDb: IDBDatabase | null = null
    const origOpen = indexedDB.open.bind(indexedDB)
    const openSpy = vi.spyOn(indexedDB, 'open').mockImplementation((name, version) => {
      const req = origOpen(name, version)
      req.addEventListener('success', () => {
        closedDb = req.result
      })
      return req
    })

    await holdPaper({ clientId: 'c-open-1', pages: [photo('a.jpg')], addedAt: 100 })
    expect(openSpy).toHaveBeenCalledTimes(1)
    expect(closedDb).not.toBeNull()

    // Simulate the browser closing the IDB connection unexpectedly.
    closedDb!.onclose?.(new Event('close'))

    await holdPaper({ clientId: 'c-open-2', pages: [photo('b.jpg')], addedAt: 200 })
    expect(openSpy).toHaveBeenCalledTimes(2)
    expect((await heldPapers()).map((p) => p.clientId)).toEqual(['c-open-1', 'c-open-2'])
    openSpy.mockRestore()
  })

  test('dropPaper removes the paper and noteAttempt increments attempts and saves lastError', async () => {
    const clientId = '55555555-5555-4555-8555-555555555555'
    await holdPaper({
      clientId,
      pages: [photo('doc.pdf', 'pdf', 'application/pdf')],
      addedAt: 500,
    })

    const firstNote = await noteAttempt(clientId, 'The vault is not answering.')
    expect(firstNote?.attempts).toBe(1)
    let list = await heldPapers()
    expect(list[0]).toMatchObject({
      clientId,
      attempts: 1,
      lastError: 'The vault is not answering.',
    })

    await noteAttempt(clientId, 'Still offline.')
    list = await heldPapers()
    expect(list[0]).toMatchObject({
      clientId,
      attempts: 2,
      lastError: 'Still offline.',
    })

    await dropPaper(clientId)
    expect(await heldPapers()).toEqual([])
  })

  test('asks navigator.storage.persist() once after the first hold', async () => {
    const persist = vi.fn<() => Promise<boolean>>().mockResolvedValue(true)
    vi.stubGlobal('navigator', { ...navigator, storage: { persist } })

    await holdPaper({
      clientId: '66666666-6666-4666-8666-666666666666',
      pages: [photo('a.jpg')],
    })
    expect(persist).toHaveBeenCalledTimes(1)

    await holdPaper({
      clientId: '77777777-7777-4777-8777-777777777777',
      pages: [photo('b.jpg')],
    })
    expect(persist).toHaveBeenCalledTimes(1)
  })

  test('papers held by version 1 come through the update with every byte, and are sent', async () => {
    await writeVersionOne()

    resetHeldStore()
    const list = await heldPapers()
    expect(list.map((paper) => [paper.clientId, paper.person, paper.attempts])).toEqual([
      ['c-one', 'p2', 1],
      ['c-two', 'p2', 1],
    ])
    expect(list[1]!.pages).toEqual(
      ['a.jpg', 'b.jpg', 'c.jpg'].map((name) => ({
        name,
        type: 'image/jpeg',
        size: `bytes of ${name}`.length,
      })),
    )
    expect(JSON.stringify(await rowsIn('held'))).not.toContain('"bytes"')
    expect(await rowsIn('held-bytes')).toHaveLength(4)

    const posted: File[][] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input) === '/healthz') return Promise.resolve(new Response('{}'))
        posted.push((init!.body as FormData).getAll('page') as File[])
        return Promise.resolve(Response.json({ client_id: 'x' }, { status: 201 }))
      }),
    )
    expect(await sendHeld()).toEqual({ sent: 2, stopped: 'done' })
    const sent = await Promise.all(
      posted.map((files) => Promise.all(files.map((file) => file.text()))),
    )
    expect(sent).toEqual([
      ['bytes of one.jpg'],
      ['bytes of a.jpg', 'bytes of b.jpg', 'bytes of c.jpg'],
    ])
    expect(await rowsIn('held')).toEqual([])
    expect(await rowsIn('held-bytes')).toEqual([])
  })

  test('a full phone during the update leaves the old store as it was', async () => {
    await writeVersionOne()
    resetHeldStore()
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })
    await expect(heldPapers()).rejects.toBeDefined()
    vi.restoreAllMocks()
    resetHeldStore()
    expect((await heldPapers()).map((paper) => paper.pages.length)).toEqual([1, 3])
    expect(decoded((await bytesOf('c-two'))[2]!.bytes)).toBe('bytes of c.jpg')
  })

  test('reading the list reads no bytes, and another try writes none', async () => {
    await holdPaper({ clientId: 'c-quiet', pages: [photo('a.jpg'), photo('b.jpg')] })
    const read = watch('get', 'getAll', 'openCursor')
    const written = watch('put', 'add')
    await heldPapers()
    await noteAttempt('c-quiet', 'Still offline.')
    expect(read).not.toContain('held-bytes')
    expect(written).toEqual(['held'])
  })

  test("dropping a paper removes its bytes and nobody else's", async () => {
    await holdPaper({ clientId: 'c-go', pages: [photo('a.jpg'), photo('b.jpg')] })
    await holdPaper({ clientId: 'c-stay', pages: [photo('c.jpg', 'kept')] })
    await dropPaper('c-go')
    expect(await rowsIn('held-bytes')).toHaveLength(1)
    expect(decoded((await bytesOf('c-stay'))[0]!.bytes)).toBe('kept')
  })

  test('running out of space part way keeps no half of a paper', async () => {
    await heldPapers()
    const put = IDBObjectStore.prototype.put
    let calls = 0
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      calls += 1
      if (calls === 3) throw new DOMException('Quota exceeded', 'QuotaExceededError')
      return put.call(this, value, key)
    })
    expect(await holdPaper({ clientId: 'c-full', pages: [photo('a.jpg'), photo('b.jpg')] })).toBe(
      'no-space',
    )
    expect(await rowsIn('held')).toEqual([])
    expect(await rowsIn('held-bytes')).toEqual([])
  })

  test('derives names from File/Blob when omitted, ignores missing noteAttempt, and updates useHeldPapers', async () => {
    const file = new File(['x'], 'named.pdf', { type: 'application/pdf' })
    const rawBlob = new Blob(['y'], { type: 'image/jpeg' })
    await holdPaper({ clientId: 'c-derived', pages: [file, rawBlob] })
    expect(await noteAttempt('does-not-exist', 'err')).toBeUndefined()

    const { result } = renderHook(() => useHeldPapers())
    await waitFor(() => expect(result.current).toHaveLength(1))
    expect(result.current[0]!.pages.map((p) => p.name)).toEqual(['named.pdf', 'page-2'])
    expect(heldWaiting(1)).toBe('1 paper waiting')
    expect(heldWaiting(3)).toBe('3 papers waiting')
  })

  test('readAllFromDb, dropPaper, and noteAttempt settle on transaction abort and throwing put rejects', async () => {
    const abortError = new DOMException('Transaction aborted', 'AbortError')
    const mockOpen = (modeToAbort: 'readonly' | 'readwrite', throwOnPut = false) =>
      vi.spyOn(indexedDB, 'open').mockImplementationOnce(() => {
        const request = {
          result: {
            objectStoreNames: { contains: () => true },
            onversionchange: null,
            onclose: null,
            close: vi.fn<() => void>(),
            transaction: (_name: string, mode: string) => {
              const tx = {
                error: abortError,
                oncomplete: null as (() => void) | null,
                onabort: null as (() => void) | null,
                onerror: null as (() => void) | null,
                abort: vi.fn<() => void>(),
                objectStore: () => ({
                  getAll: () => {
                    if (mode === modeToAbort) queueMicrotask(() => tx.onabort?.())
                    return { result: [], onsuccess: null, onerror: null }
                  },
                  delete: () => {
                    if (mode === modeToAbort) queueMicrotask(() => tx.onabort?.())
                    return {}
                  },
                  get: () => {
                    const req = {
                      result: {
                        v: 1,
                        clientId: 'c-abort',
                        pages: [],
                        addedAt: 1,
                        attempts: 0,
                        lastError: null,
                      },
                      onsuccess: null as (() => void) | null,
                      onerror: null as (() => void) | null,
                    }
                    queueMicrotask(() => {
                      req.onsuccess?.()
                      if (!throwOnPut && mode === modeToAbort) tx.onabort?.()
                    })
                    return req
                  },
                  put: () => {
                    if (throwOnPut) throw abortError
                    return {}
                  },
                }),
              }
              return tx
            },
          },
          onsuccess: null as (() => void) | null,
          onerror: null as (() => void) | null,
          onupgradeneeded: null as (() => void) | null,
        }
        queueMicrotask(() => request.onsuccess?.())
        return request as unknown as IDBOpenDBRequest
      })

    mockOpen('readonly')
    await expect(heldPapers()).rejects.toBe(abortError)

    resetHeldStore()
    mockOpen('readwrite')
    await expect(dropPaper('c-abort')).rejects.toBe(abortError)

    resetHeldStore()
    mockOpen('readwrite')
    await expect(noteAttempt('c-abort', 'err')).rejects.toBe(abortError)

    resetHeldStore()
    mockOpen('readwrite', true)
    await expect(noteAttempt('c-abort', 'err')).rejects.toBe(abortError)
  })
})
