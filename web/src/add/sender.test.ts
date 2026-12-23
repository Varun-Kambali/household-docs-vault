import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { setUpdateHold, useUpdateReady } from '../app/updates.ts'
import { stubApi } from '../test/api.ts'
import { heldPapers, holdPaper, resetHeldStore } from './heldStore.ts'
import {
  discardHeldPaper,
  onRunStalled,
  sendHeld,
  sendPaperOutcome,
  type SendFn,
} from './sender.ts'
import { resetTrayStore, useTrayState } from './trayStore.ts'

function photo(name: string, text = 'img', type = 'image/jpeg'): File {
  return new File([text], name, { type })
}

function stubHealthOk(): void {
  stubApi((call) => (call.path === '/healthz' ? { body: { status: 'ok' } } : undefined))
}

beforeEach(() => {
  resetHeldStore()
  resetTrayStore()
  setUpdateHold(false)
  stubHealthOk()
})

afterEach(() => {
  setUpdateHold(false)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('sender', () => {
  test('sends one at a time oldest first and drops each after the Mac confirms', async () => {
    await holdPaper({ clientId: 'c-old', pages: [photo('old.jpg')], addedAt: 100 })
    await holdPaper({ clientId: 'c-new', pages: [photo('new.jpg')], addedAt: 200 })

    const attempted: string[] = []
    let failSecond = true
    const send = vi.fn<SendFn>(async (paper) => {
      attempted.push(paper.clientId)
      if (paper.clientId === 'c-new' && failSecond) return 'retry'
      return 'sent'
    })

    const firstRun = await sendHeld(send)
    expect(firstRun).toEqual({ sent: 1, stopped: 'retry' })
    expect(attempted).toEqual(['c-old', 'c-new'])

    let remaining = await heldPapers()
    expect(remaining).toHaveLength(1)
    expect(remaining[0]!.clientId).toBe('c-new')
    expect(remaining[0]!.attempts).toBe(1)

    failSecond = false
    const secondRun = await sendHeld(send)
    expect(secondRun).toEqual({ sent: 1, stopped: 'done' })
    expect(attempted).toEqual(['c-old', 'c-new', 'c-new'])
    expect(await heldPapers()).toEqual([])
  })

  test('a dropped connection keeps the paper and the resend uses the same client id', async () => {
    await holdPaper({ clientId: 'c-drop', pages: [photo('drop.jpg')], addedAt: 100 })
    await holdPaper({ clientId: 'c-next', pages: [photo('next.jpg')], addedAt: 200 })

    const postedIds: string[] = []
    let dropConnection = true
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const path = new URL(String(input), 'http://localhost').pathname
        if (path === '/healthz') {
          return Promise.resolve(
            new Response(JSON.stringify({ status: 'ok' }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          )
        }
        const cid = init?.body instanceof FormData ? String(init.body.get('client_id')) : ''
        postedIds.push(cid)
        if (dropConnection) return Promise.reject(new TypeError('Failed to fetch'))
        return Promise.resolve(
          new Response(
            JSON.stringify({
              client_id: cid,
              item_id: 1,
              state: 'reading',
              title: 'page.jpg',
              document_id: null,
              where: null,
              reason: null,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        )
      }),
    )

    // Network error stops the run immediately after c-drop without trying c-next.
    expect(await sendHeld()).toEqual({ sent: 0, stopped: 'retry' })
    expect(postedIds).toEqual(['c-drop'])
    expect((await heldPapers())[0]).toMatchObject({ clientId: 'c-drop', attempts: 1 })

    // Resend uses the exact same client_id and finishes both.
    dropConnection = false
    expect(await sendHeld()).toEqual({ sent: 2, stopped: 'done' })
    expect(postedIds).toEqual(['c-drop', 'c-drop', 'c-next'])
    expect(await heldPapers()).toEqual([])
  })

  test('sign-in stops the run; after sign-in it resumes', async () => {
    await holdPaper({ clientId: 'c-1', pages: [photo('1.jpg')], addedAt: 100 })
    await holdPaper({ clientId: 'c-2', pages: [photo('2.jpg')], addedAt: 200 })

    let signedIn = false
    const posted: string[] = []
    stubApi((call) => {
      if (call.path === '/healthz') return { body: { status: 'ok' } }
      if (call.method === 'POST' && call.path === '/v1/papers') {
        if (!signedIn) return { status: 401, body: { detail: 'Sign in to use Arca.' } }
        posted.push('ok')
        return {
          status: 201,
          body: { client_id: 'x', item_id: 1, state: 'reading', title: '1.jpg' },
        }
      }
      return undefined
    })

    expect(await sendHeld()).toEqual({ sent: 0, stopped: 'sign-in' })
    const waiting = await heldPapers()
    expect(waiting.map((p) => p.clientId)).toEqual(['c-1', 'c-2'])
    expect(waiting[0]!.attempts).toBe(0)
    expect(waiting[0]!.lastError).toBeNull()

    signedIn = true
    expect(await sendHeld()).toEqual({ sent: 2, stopped: 'done' })
    expect(posted).toHaveLength(2)
    expect(await heldPapers()).toEqual([])
  })

  test('415 and other 4xx (except 401, 408, 429) drop as refusals and send the next paper', async () => {
    await holdPaper({ clientId: 'c-415', pages: [photo('weird.heif')], addedAt: 100 })
    await holdPaper({ clientId: 'c-ok', pages: [photo('good.jpg')], addedAt: 200 })

    let callNum = 0
    stubApi((call) => {
      if (call.path === '/healthz') return { body: { status: 'ok' } }
      if (call.method === 'POST' && call.path === '/v1/papers') {
        callNum += 1
        if (callNum === 1) {
          return { status: 415, body: { detail: 'Arca can add photos, PDFs and recordings.' } }
        }
        return {
          status: 201,
          body: { client_id: 'c-ok', item_id: 2, state: 'reading', title: 'good.jpg' },
        }
      }
      return undefined
    })

    expect(await sendHeld()).toEqual({ sent: 1, stopped: 'done' })
    expect(await heldPapers()).toEqual([])
    const { result: trayState } = renderHook(() => useTrayState())
    expect(trayState.current.refused).toEqual([
      {
        name: 'weird.heif',
        reason: 'Arca can add photos, PDFs and recordings.',
        paperClientId: 'c-415',
      },
    ])
  })

  test('three 500s on paper A then the run moves on to send paper B', async () => {
    await holdPaper({ clientId: 'c-A', pages: [photo('a.jpg')], addedAt: 100 })
    await holdPaper({ clientId: 'c-B', pages: [photo('b.jpg')], addedAt: 200 })

    const attempted: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const path = new URL(String(input), 'http://localhost').pathname
        if (path === '/healthz') {
          return Promise.resolve(
            new Response(JSON.stringify({ status: 'ok' }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          )
        }
        const cid = init?.body instanceof FormData ? String(init.body.get('client_id')) : ''
        attempted.push(cid)
        if (cid === 'c-A') {
          return Promise.resolve(
            new Response(JSON.stringify({ detail: 'Reader crashed.' }), {
              status: 500,
              headers: { 'Content-Type': 'application/json' },
            }),
          )
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              client_id: 'c-B',
              item_id: 2,
              state: 'reading',
              title: 'b.jpg',
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } },
          ),
        )
      }),
    )

    // Attempt 1 & 2 (< 3): stops on paper A.
    expect(await sendHeld()).toEqual({ sent: 0, stopped: 'retry' })
    expect(await sendHeld()).toEqual({ sent: 0, stopped: 'retry' })
    expect(attempted).toEqual(['c-A', 'c-A'])

    // Attempt 3 (>= 3): moves on and sends paper B, while keeping paper A held.
    expect(await sendHeld()).toEqual({ sent: 1, stopped: 'done' })
    expect(attempted).toEqual(['c-A', 'c-A', 'c-A', 'c-B'])
    const remaining = await heldPapers()
    expect(remaining).toHaveLength(1)
    expect(remaining[0]).toMatchObject({
      clientId: 'c-A',
      attempts: 3,
      lastError: 'Reader crashed.',
    })
  })

  test('the probe failing means no POST', async () => {
    await holdPaper({ clientId: 'c-away', pages: [photo('away.jpg')], addedAt: 100 })

    const fetchMock = vi
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockRejectedValue(new TypeError('offline'))
    vi.stubGlobal('fetch', fetchMock)

    expect(await sendHeld()).toEqual({ sent: 0, stopped: 'retry' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0]![0])).toBe('/healthz')
    // Probe failure does not increment attempts on the held paper.
    expect((await heldPapers())[0]!.attempts).toBe(0)
  })

  test('maps 200/201 -> sent, 400/413/415 -> refused, 408/429/5xx/network -> server/network retry, 401 -> sign-in', async () => {
    await holdPaper({ clientId: 'c-1', pages: [photo('a.jpg')], addedAt: 100 })
    const [paper] = await heldPapers()

    stubApi(() => ({ status: 200, body: { client_id: 'c-1', item_id: 1, state: 'reading' } }))
    expect(await sendPaperOutcome(paper!)).toBe('sent')

    stubApi(() => ({ status: 400, body: { detail: 'Attach at least one page.' } }))
    expect(await sendPaperOutcome(paper!)).toEqual({
      status: 'refused',
      reason: 'Attach at least one page.',
    })

    stubApi(() => ({ status: 413, body: { detail: 'Too large.' } }))
    expect(await sendPaperOutcome(paper!)).toEqual({ status: 'refused', reason: 'Too large.' })

    stubApi(() => ({ status: 415, body: { detail: 'Unsupported.' } }))
    expect(await sendPaperOutcome(paper!)).toEqual({ status: 'refused', reason: 'Unsupported.' })

    stubApi(() => ({ status: 503, body: { detail: 'Service unavailable.' } }))
    expect(await sendPaperOutcome(paper!)).toEqual({
      status: 'retry',
      reason: 'Service unavailable.',
      kind: 'server',
    })

    stubApi(() => ({ status: 429, body: { detail: 'Slow down.' } }))
    expect(await sendPaperOutcome(paper!)).toEqual({
      status: 'retry',
      reason: 'Slow down.',
      kind: 'server',
    })

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    expect(await sendPaperOutcome(paper!)).toMatchObject({ status: 'retry', kind: 'network' })

    stubApi(() => ({ status: 401, body: { detail: 'Sign in to use Arca.' } }))
    expect(await sendPaperOutcome(paper!)).toBe('sign-in')
  })

  test('two senders at once send each paper once', async () => {
    vi.stubGlobal('navigator', { ...navigator, locks: undefined })
    await holdPaper({ clientId: 'c-1', pages: [photo('1.jpg')], addedAt: 100 })
    await holdPaper({ clientId: 'c-2', pages: [photo('2.jpg')], addedAt: 200 })

    const sentIds: string[] = []
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((r) => (releaseFirst = r))
    let calls = 0

    const send = vi.fn<SendFn>(async (paper) => {
      calls += 1
      sentIds.push(paper.clientId)
      if (calls === 1) await firstGate
      return 'sent'
    })

    const run1 = sendHeld(send)
    const run2 = sendHeld(send)

    await vi.waitFor(() => expect(calls).toBe(1))
    releaseFirst()
    await Promise.all([run1, run2])

    expect(sentIds).toEqual(['c-1', 'c-2'])
    expect(await heldPapers()).toEqual([])
  })

  test('uses navigator.locks.request("arca-send") when available and for discardHeldPaper', async () => {
    await holdPaper({ clientId: 'c-lock', pages: [photo('a.jpg')], addedAt: 100 })
    await holdPaper({ clientId: 'c-keep', pages: [photo('b.jpg')], addedAt: 200 })

    const request = vi.fn<(_name: string, fn: () => Promise<unknown>) => Promise<unknown>>(
      async (_name, fn) => fn(),
    )
    vi.stubGlobal('navigator', { ...navigator, locks: { request } })

    await discardHeldPaper('c-lock')
    expect(request).toHaveBeenCalledTimes(1)
    expect(request.mock.calls[0]![0]).toBe('arca-send')
    expect((await heldPapers()).map((p) => p.clientId)).toEqual(['c-keep'])

    await sendHeld(async () => 'sent')
    expect(request).toHaveBeenCalledTimes(2)
    expect(request.mock.calls[1]![0]).toBe('arca-send')
    expect(await heldPapers()).toEqual([])
  })

  test('holds the update prompt while a send runs and releases it when done', async () => {
    await holdPaper({ clientId: 'c-upd', pages: [photo('a.jpg')], addedAt: 100 })

    const { registerUpdates } = await import('../app/updates.ts')
    const worker = {
      state: 'installed',
      addEventListener: vi.fn<() => void>(),
      postMessage: vi.fn<() => void>(),
    }
    const stop = await registerUpdates({
      controller: {},
      register: async () => ({
        waiting: worker,
        installing: null,
        addEventListener: vi.fn<() => void>(),
        update: vi.fn<() => Promise<void>>(),
      }),
      addEventListener: vi.fn<() => void>(),
      removeEventListener: vi.fn<() => void>(),
    } as unknown as ServiceWorkerContainer)

    const { result } = renderHook(() => useUpdateReady())
    expect(result.current.ready).toBe(true)

    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const sending = sendHeld(async () => {
      await gate
      return 'sent'
    })

    await vi.waitFor(() => expect(result.current.ready).toBe(false))
    release()
    await sending
    expect(result.current.ready).toBe(true)
    stop()
  })

  test('notifies onRunStalled after releasing lock on failed probe or network failure, not on done or sign-in', async () => {
    const events: string[] = []
    let lockFreeInListener = false
    let heldLock = false
    const origLocks = navigator.locks
    vi.stubGlobal('navigator', {
      ...navigator,
      locks: {
        request: async (_name: string, fn: () => Promise<unknown>) => {
          expect(heldLock).toBe(false)
          heldLock = true
          try {
            return await fn()
          } finally {
            heldLock = false
          }
        },
      },
    })

    const off = onRunStalled(() => {
      events.push('stalled')
      lockFreeInListener = !heldLock
    })

    // Empty queue ('done'): does not notify.
    expect(await sendHeld(async () => 'sent')).toEqual({ sent: 0, stopped: 'done' })
    expect(events).toEqual([])

    // Failed probe ('retry'): notifies after releasing lock.
    await holdPaper({ clientId: 'c-stall-1', pages: [photo('a.jpg')], addedAt: 100 })
    expect(
      await sendHeld(
        async () => 'sent',
        async () => 'mac-away',
      ),
    ).toEqual({ sent: 0, stopped: 'retry' })
    expect(events).toEqual(['stalled'])
    expect(lockFreeInListener).toBe(true)

    // Network failure ('retry'): notifies after releasing lock.
    lockFreeInListener = false
    expect(
      await sendHeld(
        async () => ({ status: 'retry', reason: 'network down', kind: 'network' }),
        async () => 'ok',
      ),
    ).toEqual({ sent: 0, stopped: 'retry' })
    expect(events).toEqual(['stalled', 'stalled'])
    expect(lockFreeInListener).toBe(true)

    // 'sign-in': does not notify.
    expect(
      await sendHeld(
        async () => 'sign-in',
        async () => 'ok',
      ),
    ).toEqual({ sent: 0, stopped: 'sign-in' })
    expect(events).toEqual(['stalled', 'stalled'])

    // 'sent' ('done'): does not notify.
    expect(
      await sendHeld(
        async () => 'sent',
        async () => 'ok',
      ),
    ).toEqual({ sent: 1, stopped: 'done' })
    expect(events).toEqual(['stalled', 'stalled'])

    off()
    if (origLocks !== undefined) {
      vi.stubGlobal('navigator', { ...navigator, locks: origLocks })
    }
  })

  test('times out a stalled upload based on page size and returns a network retry outcome', async () => {
    const bytes = new Uint8Array(100 * 1024)
    await holdPaper({
      clientId: 'c-timeout',
      pages: [new File([bytes], 'big.jpg', { type: 'image/jpeg' })],
      addedAt: 100,
    })
    const [paper] = await heldPapers()

    const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('aborted', 'AbortError'))
          })
        }),
    )
    vi.stubGlobal('fetch', fetchMock)
    // Only the upload's own timer is faked: the bytes are read from IndexedDB first, in real time.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const outcomePromise = sendPaperOutcome(paper!)
      while (fetchMock.mock.calls.length === 0) await new Promise((r) => setImmediate(r))
      // 60 s base + 2 s for 100 KB = 62 s.
      await vi.advanceTimersByTimeAsync(61_999)
      expect(fetchMock.mock.calls[0]![1]?.signal?.aborted).toBe(false)

      await vi.advanceTimersByTimeAsync(1)
      expect(await outcomePromise).toEqual({
        status: 'retry',
        kind: 'network',
        reason: 'The Mac did not answer in time.',
      })
    } finally {
      vi.useRealTimers()
    }
  })

  test('noteAttempt failing stops the run as retry instead of rejecting', async () => {
    const heldStore = await import('./heldStore.ts')
    await holdPaper({ clientId: 'c-quota', pages: [photo('a.jpg')], addedAt: 100 })
    const noteSpy = vi
      .spyOn(heldStore, 'noteAttempt')
      .mockRejectedValueOnce(new DOMException('Quota exceeded', 'QuotaExceededError'))

    const result = await sendHeld(
      async () => ({ status: 'retry', reason: 'Server busy.', kind: 'server' }),
      async () => 'ok',
    )
    expect(result).toEqual({ sent: 0, stopped: 'retry' })
    noteSpy.mockRestore()
  })
})
