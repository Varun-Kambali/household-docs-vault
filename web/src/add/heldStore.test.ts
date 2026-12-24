import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { sendHeld } from './sender.ts'
import {
  dropPaper,
  heldRow,
  heldPapers,
  heldWaiting,
  holdPaper,
  noteAttempt,
  resetHeldStore,
  UNREADABLE,
  useHeldPapers,
} from './heldStore.ts'

const bytesOf = async (clientId: string) => (await heldRow(clientId))?.pages ?? null
const decoded = (bytes: ArrayBuffer) => new TextDecoder().decode(bytes)

/** What a store holds, read past the module under test. */
function rowsIn(name: string, store: string): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(name)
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

/** The live app's own calls: version 1 of `arca`, the bytes inside the list row. */
function liveHold(clientId: string, addedAt: number, names: string[]): Promise<void> {
  const row = {
    v: 1,
    clientId,
    pages: names.map((name) => ({ name, type: 'image/jpeg', bytes: encoded(`bytes of ${name}`) })),
    person: 'p2',
    addedAt,
    attempts: 1,
    lastError: 'The Mac was asleep.',
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('arca', 1)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains('held')) {
        db.createObjectStore('held', { keyPath: 'clientId' })
      }
    }
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction('held', 'readwrite')
      tx.objectStore('held').put(row)
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onerror = () => reject(tx.error)
    }
    request.onerror = () => reject(request.error)
  })
}

type LiveRow = {
  v: number
  clientId: string
  person?: string
  pages: { name: string; type: string; bytes: ArrayBuffer }[]
}

const liveRows = async () => (await rowsIn('arca', 'held')) as LiveRow[]

/** The live app's Discard, and its sender once the Mac has a paper. */
function liveDrop(clientId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('arca', 1)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const tx = open.result.transaction('held', 'readwrite')
      tx.objectStore('held').delete(clientId)
      tx.oncomplete = () => {
        open.result.close()
        resolve()
      }
    }
  })
}

/** Make reads of one paper's row fail, as a browser does when it cannot read what it wrote. */
function unreadable(clientId: string): void {
  const get = IDBObjectStore.prototype.get
  vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (
    this: IDBObjectStore,
    key: IDBValidKey | IDBKeyRange,
  ) {
    if (this.name === 'held' && key === clientId) {
      throw new DOMException('cannot read', 'NotReadableError')
    }
    return get.call(this, key)
  })
}

async function writeLivePapers(): Promise<void> {
  await liveHold('c-one', 100, ['one.jpg'])
  await liveHold('c-two', 200, ['a.jpg', 'b.jpg', 'c.jpg'])
}

/** A Mac that takes every paper, and what it was sent. */
function takingMac(): { ids: string[]; texts: string[][] } {
  const got = { ids: [] as string[], texts: [] as string[][] }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === '/healthz') return new Response('{}')
      const form = init!.body as FormData
      got.ids.push(String(form.get('client_id')))
      got.texts.push(await Promise.all((form.getAll('page') as File[]).map((file) => file.text())))
      return Response.json({ client_id: 'x' }, { status: 201 })
    }),
  )
  return got
}

/** The stores that a call of these methods touched, from now on, as `database/store`. */
function watch(...methods: ('get' | 'getAll' | 'openCursor' | 'put' | 'add')[]): string[] {
  const touched: string[] = []
  for (const method of methods) {
    const real = IDBObjectStore.prototype[method] as (...args: unknown[]) => IDBRequest
    vi.spyOn(IDBObjectStore.prototype, method).mockImplementation(function (
      this: IDBObjectStore,
      ...args: unknown[]
    ) {
      touched.push(`${this.transaction.db.name}/${this.name}`)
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
    const [page] = (await bytesOf('11111111-1111-4111-8111-111111111111'))!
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
    const [row] = storedRecords as LiveRow[]
    expect(Object.prototype.toString.call(row!.pages[0]!.bytes)).toBe('[object ArrayBuffer]')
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
        if (name === 'arca') closedDb = req.result
      })
      return req
    })
    const opens = () => openSpy.mock.calls.filter(([name]) => name === 'arca').length

    await holdPaper({ clientId: 'c-open-1', pages: [photo('a.jpg')], addedAt: 100 })
    expect(opens()).toBe(1)
    expect(closedDb).not.toBeNull()

    // Simulate the browser closing the IDB connection unexpectedly.
    closedDb!.onclose?.(new Event('close'))

    await holdPaper({ clientId: 'c-open-2', pages: [photo('b.jpg')], addedAt: 200 })
    expect(opens()).toBe(2)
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

  test('papers the live app holds are listed, sent from where they are, and then removed', async () => {
    await writeLivePapers()
    await holdPaper({ clientId: 'c-mid', pages: [photo('mid.jpg', 'new bytes')], addedAt: 150 })

    const list = await heldPapers()
    expect(list.map((paper) => [paper.clientId, paper.attempts])).toEqual([
      ['c-one', 1],
      ['c-mid', 0],
      ['c-two', 1],
    ])
    expect(list[2]!.pages).toEqual(
      ['a.jpg', 'b.jpg', 'c.jpg'].map((name) => ({
        name,
        type: 'image/jpeg',
        size: `bytes of ${name}`.length,
      })),
    )
    expect(JSON.stringify(list)).not.toContain('"bytes"')

    const mac = takingMac()
    expect(await sendHeld()).toEqual({ sent: 3, stopped: 'done' })
    expect(mac.ids).toEqual(['c-one', 'c-mid', 'c-two'])
    expect(mac.texts).toEqual([
      ['bytes of one.jpg'],
      ['new bytes'],
      ['bytes of a.jpg', 'bytes of b.jpg', 'bytes of c.jpg'],
    ])
    expect(await rowsIn('arca', 'held')).toEqual([])
  })

  test('the live app can still open its store and hold after this one has been', async () => {
    await heldPapers()
    await holdPaper({ clientId: 'c-new', pages: [photo('new.jpg')], addedAt: 100 })
    await liveHold('c-late', 200, ['late.jpg'])
    expect((await heldPapers()).map((paper) => paper.clientId)).toEqual(['c-new', 'c-late'])
    expect(await rowsIn('arca', 'held')).toHaveLength(2)
  })

  test('a paper is held where the live app looks, in its row shape, with the person', async () => {
    await holdPaper({ clientId: 'c-new', pages: [photo('a.jpg', 'new')], person: 'p2', addedAt: 5 })
    const [row] = await liveRows()
    expect(row).toMatchObject({
      v: 1,
      clientId: 'c-new',
      person: 'p2',
      addedAt: 5,
      attempts: 0,
      lastError: null,
    })
    expect(row!.pages).toMatchObject([{ name: 'a.jpg', type: 'image/jpeg' }])
    expect(decoded(row!.pages[0]!.bytes)).toBe('new')
  })

  test('a paper the live app drops is no longer listed, and nothing of it is left', async () => {
    await holdPaper({ clientId: 'c-gone', pages: [photo('a.jpg')] })
    await liveDrop('c-gone')
    expect(await heldPapers()).toEqual([])
    expect(await rowsIn('arca-list', 'papers')).toEqual([])
    expect(await heldRow('c-gone')).toBeNull()
  })

  test('a retry writes what is known of a paper, never its row', async () => {
    await writeLivePapers()
    await heldPapers()
    const written = watch('put', 'add')
    await noteAttempt('c-two', 'Still offline.')
    expect(written).toEqual(['arca-list/papers'])
    resetHeldStore()
    expect((await heldPapers())[1]).toMatchObject({ attempts: 2, lastError: 'Still offline.' })
  })

  test("a row's bytes are read once however many ask, and never again", async () => {
    await writeLivePapers()
    const read = watch('get', 'getAll', 'openCursor')
    const rows = () => read.filter((store) => store === 'arca/held').length
    const lists = await Promise.all([heldPapers(), heldPapers(), heldPapers()])
    expect(rows()).toBe(2)
    expect(JSON.stringify(lists)).not.toContain('"bytes"')
    resetHeldStore()
    await heldPapers()
    await noteAttempt('c-two', 'Still offline.')
    expect(rows()).toBe(2)
  })

  test("a new paper's bytes are not read to list it", async () => {
    const read = watch('get', 'getAll', 'openCursor')
    await holdPaper({ clientId: 'c-quiet', pages: [photo('a.jpg'), photo('b.jpg')] })
    await heldPapers()
    expect(read).not.toContain('arca/held')
  })

  test('on a full phone, papers already held stay listed and are sent', async () => {
    await writeLivePapers()
    resetHeldStore()
    const open = indexedDB.open.bind(indexedDB)
    vi.spyOn(indexedDB, 'open').mockImplementation((name, version) => {
      if (name !== 'arca-list') return open(name, version)
      // No room even to make the database beside: the browser says only that it gave up.
      const request = {
        error: new DOMException('gave up', 'AbortError'),
        onerror: null as (() => void) | null,
      }
      queueMicrotask(() => request.onerror?.())
      return request as unknown as IDBOpenDBRequest
    })
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })
    expect(await holdPaper({ clientId: 'c-no', pages: [photo('no.jpg')] })).toBe('no-space')
    expect((await heldPapers()).map((paper) => paper.clientId)).toEqual(['c-one', 'c-two'])
    await noteAttempt('c-two', 'Still offline.')
    expect((await heldPapers())[1]).toMatchObject({ attempts: 2, lastError: 'Still offline.' })
    const mac = takingMac()
    expect(await sendHeld()).toEqual({ sent: 2, stopped: 'done' })
    expect(mac.ids).toEqual(['c-one', 'c-two'])
    expect(await rowsIn('arca', 'held')).toEqual([])
  })

  test("dropping a paper removes it and nobody else's", async () => {
    await holdPaper({ clientId: 'c-go', pages: [photo('a.jpg'), photo('b.jpg')] })
    await holdPaper({ clientId: 'c-stay', pages: [photo('c.jpg', 'kept')] })
    await dropPaper('c-go')
    expect((await liveRows()).map((row) => row.clientId)).toEqual(['c-stay'])
    expect(await rowsIn('arca-list', 'papers')).toHaveLength(1)
    expect(decoded((await bytesOf('c-stay'))![0]!.bytes)).toBe('kept')
  })

  test('a row that cannot be read is listed with its reason and holds nothing up', async () => {
    await liveHold('c-bad', 100, ['a.jpg'])
    await liveHold('c-good', 200, ['b.jpg'])
    unreadable('c-bad')
    const mac = takingMac()
    expect(await sendHeld()).toEqual({ sent: 1, stopped: 'done' })
    expect(mac.ids).toEqual(['c-good'])
    expect(await heldPapers()).toMatchObject([{ clientId: 'c-bad', lastError: UNREADABLE }])
  })

  test('a paper that becomes unreadable after it was listed gets its reason', async () => {
    await holdPaper({ clientId: 'c-bad', pages: [photo('a.jpg')], addedAt: 100 })
    await heldPapers()
    unreadable('c-bad')
    takingMac()
    expect(await sendHeld()).toEqual({ sent: 0, stopped: 'done' })
    expect(await heldPapers()).toMatchObject([{ attempts: 1, lastError: UNREADABLE }])
  })

  test('an unreadable paper holds nothing up when nothing can be written about it', async () => {
    await holdPaper({ clientId: 'c-bad', pages: [photo('a.jpg')], addedAt: 100 })
    await holdPaper({ clientId: 'c-good', pages: [photo('b.jpg')], addedAt: 200 })
    unreadable('c-bad')
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })
    const mac = takingMac()
    expect(await sendHeld()).toEqual({ sent: 1, stopped: 'done' })
    expect(mac.ids).toEqual(['c-good'])
    expect(await heldPapers()).toMatchObject([{ clientId: 'c-bad', lastError: UNREADABLE }])
  })

  test('running out of space keeps no part of a paper', async () => {
    await heldPapers()
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })
    expect(await holdPaper({ clientId: 'c-full', pages: [photo('a.jpg'), photo('b.jpg')] })).toBe(
      'no-space',
    )
    expect(await rowsIn('arca', 'held')).toEqual([])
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

  test('a failed read or drop is told to the caller', async () => {
    await holdPaper({ clientId: 'c-abort', pages: [photo('a.jpg')] })
    const fail = () => {
      throw new DOMException('gone', 'InvalidStateError')
    }
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(fail)
    await expect(dropPaper('c-abort')).rejects.toThrow('gone')
    vi.spyOn(IDBObjectStore.prototype, 'getAllKeys').mockImplementation(fail)
    await expect(heldPapers()).rejects.toThrow('gone')
  })

  test('a store that will not open does not count as empty', async () => {
    await writeLivePapers()
    resetHeldStore()
    const open = indexedDB.open.bind(indexedDB)
    vi.spyOn(indexedDB, 'open').mockImplementation((name, version) => {
      if (name !== 'arca') return open(name, version)
      const request = {
        error: new DOMException('gave up', 'AbortError'),
        onerror: null as (() => void) | null,
      }
      queueMicrotask(() => request.onerror?.())
      return request as unknown as IDBOpenDBRequest
    })
    await expect(heldPapers()).rejects.toThrow('gave up')
  })

  test('the person sent is the one on the row, whatever was noted beside it', async () => {
    await liveHold('c-twice', 100, ['a.jpg'])
    await heldPapers()
    await liveDrop('c-twice')
    await holdPaper({ clientId: 'c-twice', pages: [photo('a.jpg')], person: 'p3', addedAt: 100 })
    // What is beside still says p2, as after a reload with a description that was not replaced.
    await new Promise<void>((resolve) => {
      const open = indexedDB.open('arca-list')
      open.onsuccess = () => {
        const tx = open.result.transaction('papers', 'readwrite')
        const store = tx.objectStore('papers')
        const get = store.get('c-twice')
        get.onsuccess = () => store.put({ ...(get.result as object), person: 'p2' })
        tx.oncomplete = () => {
          open.result.close()
          resolve()
        }
      }
    })
    const persons: unknown[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input) === '/healthz') return new Response('{}')
        persons.push((init!.body as FormData).get('person'))
        return Response.json({ client_id: 'x' }, { status: 201 })
      }),
    )
    await sendHeld()
    expect(persons).toEqual(['p3'])
  })
})
