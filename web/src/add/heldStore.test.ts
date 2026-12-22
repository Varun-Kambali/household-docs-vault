import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import {
  dropPaper,
  heldPapers,
  heldWaiting,
  holdPaper,
  noteAttempt,
  resetHeldStore,
  useHeldPapers,
  type HeldPaper,
} from './heldStore.ts'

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
      v: 1,
      clientId: '11111111-1111-4111-8111-111111111111',
      addedAt: 1000,
      attempts: 0,
      lastError: null,
    })
    expect(list[0]!.pages).toHaveLength(1)
    expect(list[0]!.pages[0]!.name).toBe('first.jpg')
    expect(list[0]!.pages[0]!.type).toBe('image/jpeg')
    expect(Object.prototype.toString.call(list[0]!.pages[0]!.bytes)).toBe('[object ArrayBuffer]')
    expect(new TextDecoder().decode(list[0]!.pages[0]!.bytes)).toBe('hello-bytes')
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
                const record = value as { pages: { bytes: unknown }[] }
                for (const page of record.pages) {
                  if (page instanceof Blob || page.bytes instanceof Blob)
                    throw new DOMException('Blob refused', 'DataCloneError')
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
    expect(storedRecords).toHaveLength(1)
    const firstPage = (storedRecords[0] as { pages: { bytes: unknown }[] }).pages[0]!
    expect(Object.prototype.toString.call(firstPage.bytes)).toBe('[object ArrayBuffer]')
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

  test('a store written by version 1 opens after an app update', async () => {
    const bytes = new TextEncoder().encode('prior-build').buffer
    const existing: HeldPaper = {
      v: 1,
      clientId: '88888888-8888-4888-8888-888888888888',
      pages: [{ name: 'prior.jpg', type: 'image/jpeg', bytes }],
      addedAt: 1234,
      attempts: 1,
      lastError: 'The Mac was asleep.',
    }
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('arca', 1)
      req.onupgradeneeded = () => {
        req.result.createObjectStore('held', { keyPath: 'clientId' })
      }
      req.onsuccess = () => {
        const db = req.result
        const tx = db.transaction('held', 'readwrite')
        tx.objectStore('held').put(existing)
        tx.oncomplete = () => {
          db.close()
          resolve()
        }
        tx.onerror = () => reject(tx.error)
      }
      req.onerror = () => reject(req.error)
    })

    resetHeldStore()
    const list = await heldPapers()
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({
      v: 1,
      clientId: existing.clientId,
      addedAt: 1234,
      attempts: 1,
      lastError: 'The Mac was asleep.',
    })
    expect(list[0]!.pages[0]!.name).toBe('prior.jpg')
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
