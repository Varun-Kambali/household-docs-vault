import { renderHook, waitFor } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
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

function blob(text: string, type = 'image/jpeg'): Blob {
  return new Blob([text], { type })
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  resetHeldStore()
})

afterEach(() => {
  resetHeldStore()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('heldStore', () => {
  test('holds a paper and reads it back oldest first', async () => {
    const p1 = {
      clientId: '11111111-1111-4111-8111-111111111111',
      pages: [blob('first')],
      names: ['first.jpg'],
      addedAt: 1000,
    }
    const p2 = {
      clientId: '22222222-2222-4222-8222-222222222222',
      pages: [blob('second-a'), blob('second-b', 'image/png')],
      names: ['second-a.jpg', 'second-b.png'],
      addedAt: 2000,
    }

    // Insert newer first, older second to verify oldest-first sorting.
    expect(await holdPaper(p2)).toBe('ok')
    expect(await holdPaper(p1)).toBe('ok')

    const list = await heldPapers()
    expect(list).toHaveLength(2)
    expect(list.map((p) => p.clientId)).toEqual([p1.clientId, p2.clientId])
    expect(list[0]).toMatchObject({
      v: 1,
      clientId: p1.clientId,
      names: ['first.jpg'],
      addedAt: 1000,
      attempts: 0,
      lastError: null,
    })
    expect(list[0]!.pages).toHaveLength(1)
    expect(list[0]!.pages[0]).toBeInstanceOf(Blob)
    expect(list[1]!.names).toEqual(['second-a.jpg', 'second-b.png'])
    expect(list[1]!.pages).toHaveLength(2)
  })

  test('returns no-space on QuotaExceededError and keeps nothing', async () => {
    const quotaError = new DOMException('Quota exceeded', 'QuotaExceededError')
    const openSpy = vi.spyOn(indexedDB, 'open').mockImplementationOnce(() => {
      const request = {
        result: {
          objectStoreNames: { contains: () => true },
          onversionchange: null,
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
                  throw quotaError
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
      clientId: '33333333-3333-4333-8333-333333333333',
      pages: [blob('big')],
      names: ['big.jpg'],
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
      pages: [blob('big')],
      names: ['big.jpg'],
    })
    expect(result).toBe('no-space')
    openSpy.mockRestore()
    resetHeldStore()
    expect(await heldPapers()).toEqual([])
  })

  test('dropPaper removes the paper and noteAttempt increments attempts and saves lastError', async () => {
    const clientId = '55555555-5555-4555-8555-555555555555'
    await holdPaper({
      clientId,
      pages: [blob('doc')],
      names: ['doc.pdf'],
      addedAt: 500,
    })

    await noteAttempt(clientId, 'The vault is not answering.')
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
      pages: [blob('a')],
      names: ['a.jpg'],
    })
    expect(persist).toHaveBeenCalledTimes(1)

    await holdPaper({
      clientId: '77777777-7777-4777-8777-777777777777',
      pages: [blob('b')],
      names: ['b.jpg'],
    })
    expect(persist).toHaveBeenCalledTimes(1)
  })

  test('the version-1 store opens after an app update', async () => {
    // Seed an existing v1 arca/held database directly, as an earlier build of the app left it.
    const existing: HeldPaper = {
      v: 1,
      clientId: '88888888-8888-4888-8888-888888888888',
      pages: [blob('prior-build')],
      names: ['prior.jpg'],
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

    // A fresh app open after an update reads the same v1 store with its papers intact.
    resetHeldStore()
    const list = await heldPapers()
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({
      v: 1,
      clientId: existing.clientId,
      names: ['prior.jpg'],
      addedAt: 1234,
      attempts: 1,
      lastError: 'The Mac was asleep.',
    })
  })

  test('derives names from File/Blob when omitted, ignores missing noteAttempt, and updates useHeldPapers', async () => {
    const file = new File(['x'], 'named.pdf', { type: 'application/pdf' })
    const rawBlob = new Blob(['y'], { type: 'image/jpeg' })
    await holdPaper({ clientId: 'c-derived', pages: [file, rawBlob] })
    await noteAttempt('does-not-exist', 'err')

    const { result } = renderHook(() => useHeldPapers())
    await waitFor(() => expect(result.current).toHaveLength(1))
    expect(result.current[0]!.names).toEqual(['named.pdf', 'page-2'])
    expect(heldWaiting(1)).toBe('1 paper waiting')
    expect(heldWaiting(3)).toBe('3 papers waiting')
  })
})
