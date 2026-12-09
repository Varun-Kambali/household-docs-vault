import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { heldPapers, holdPaper, resetHeldStore } from './heldStore.ts'
import { sendHeld, sendPaperOutcome } from './sender.ts'
import { resetTrayStore, useTrayState } from './trayStore.ts'
import { setUpdateHold, useUpdateReady } from '../app/updates.ts'
import { stubApi } from '../test/api.ts'
import { renderHook } from '@testing-library/react'

function blob(text: string): Blob {
  return new Blob([text], { type: 'image/jpeg' })
}

beforeEach(() => {
  resetHeldStore()
  resetTrayStore()
  setUpdateHold(false)
})

afterEach(() => {
  setUpdateHold(false)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('sender', () => {
  test('sends oldest first, drops only after confirmation, and keeps clientId across retries', async () => {
    await holdPaper({
      clientId: 'c-old',
      pages: [blob('old')],
      names: ['old.jpg'],
      addedAt: 100,
    })
    await holdPaper({
      clientId: 'c-new',
      pages: [blob('new')],
      names: ['new.jpg'],
      addedAt: 200,
    })

    const attempted: string[] = []
    let failSecond = true
    const send = vi.fn<(paper: { clientId: string }) => Promise<'sent' | 'retry'>>(
      async (paper) => {
        attempted.push(paper.clientId)
        if (paper.clientId === 'c-new' && failSecond) return 'retry'
        return 'sent'
      },
    )

    const firstRun = await sendHeld(send)
    expect(firstRun).toEqual({ sent: 1, stopped: 'retry' })
    expect(attempted).toEqual(['c-old', 'c-new'])

    // Only c-old was dropped; c-new stayed with attempts = 1 and identical clientId.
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

  test('stops at the first retry or sign-in without attempting later papers', async () => {
    await holdPaper({ clientId: 'c-1', pages: [blob('1')], names: ['1.jpg'], addedAt: 100 })
    await holdPaper({ clientId: 'c-2', pages: [blob('2')], names: ['2.jpg'], addedAt: 200 })

    const sendRetry = vi.fn<(paper: { clientId: string }) => Promise<'retry'>>(async () => 'retry')
    expect(await sendHeld(sendRetry)).toEqual({ sent: 0, stopped: 'retry' })
    expect(sendRetry).toHaveBeenCalledTimes(1)
    expect(sendRetry.mock.calls[0]![0]).toMatchObject({ clientId: 'c-1' })

    const sendSignIn = vi.fn<(paper: { clientId: string }) => Promise<'sign-in'>>(
      async () => 'sign-in',
    )
    expect(await sendHeld(sendSignIn)).toEqual({ sent: 0, stopped: 'sign-in' })
    expect(sendSignIn).toHaveBeenCalledTimes(1)
    expect((await heldPapers()).map((p) => p.clientId)).toEqual(['c-1', 'c-2'])
  })

  test('maps 200/201 -> sent, 400/413 -> drop + refusal sentence, 5xx/network -> retry, 401 -> sign-in', async () => {
    await holdPaper({ clientId: 'c-200', pages: [blob('a')], names: ['a.jpg'], addedAt: 100 })
    await holdPaper({ clientId: 'c-400', pages: [blob('b')], names: ['bad.jpg'], addedAt: 200 })
    await holdPaper({ clientId: 'c-413', pages: [blob('c')], names: ['huge.jpg'], addedAt: 300 })
    await holdPaper({ clientId: 'c-500', pages: [blob('d')], names: ['later.jpg'], addedAt: 400 })
    await holdPaper({ clientId: 'c-401', pages: [blob('e')], names: ['last.jpg'], addedAt: 500 })

    // Test individual outcomes via sendPaperOutcome directly for clarity, plus full sendHeld flow.
    stubApi(() => ({
      status: 200,
      body: { client_id: 'c-200', item_id: 1, state: 'reading', title: 'a.jpg' },
    }))
    const list = await heldPapers()
    expect(await sendPaperOutcome(list[0]!)).toBe('sent')

    stubApi(() => ({ status: 400, body: { detail: 'Attach at least one page.' } }))
    expect(await sendPaperOutcome(list[1]!)).toEqual({
      status: 'refused',
      reason: 'Attach at least one page.',
    })

    stubApi(() => ({
      status: 413,
      body: { detail: 'That file is too large. Files can be up to 25 MB.' },
    }))
    expect(await sendPaperOutcome(list[2]!)).toEqual({
      status: 'refused',
      reason: 'That file is too large. Files can be up to 25 MB.',
    })

    stubApi(() => ({ status: 503, body: { detail: 'Service unavailable.' } }))
    expect(await sendPaperOutcome(list[3]!)).toMatchObject({ status: 'retry' })

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    expect(await sendPaperOutcome(list[3]!)).toMatchObject({ status: 'retry' })

    stubApi(() => ({ status: 401, body: { detail: 'Sign in to use Arca.' } }))
    expect(await sendPaperOutcome(list[4]!)).toBe('sign-in')

    // Now run sendHeld end-to-end: c-200 sent, c-400 & c-413 dropped with refusals, c-500 stops on retry.
    const responses = [
      { status: 200, body: { client_id: 'c-200', item_id: 1, state: 'reading', title: 'a.jpg' } },
      { status: 400, body: { detail: 'Attach at least one page.' } },
      { status: 413, body: { detail: 'That file is too large.' } },
      { status: 500, body: { detail: 'Server error.' } },
    ]
    let idx = 0
    stubApi(() => responses[idx++]!)

    const res = await sendHeld()
    expect(res).toEqual({ sent: 1, stopped: 'retry' })
    expect((await heldPapers()).map((p) => p.clientId)).toEqual(['c-500', 'c-401'])

    const { result: trayState } = renderHook(() => useTrayState())
    expect(trayState.current.refused).toEqual([
      { name: 'bad.jpg', reason: 'Attach at least one page.', paperClientId: 'c-400' },
      { name: 'huge.jpg', reason: 'That file is too large.', paperClientId: 'c-413' },
    ])
  })

  test('uses navigator.locks.request("arca-send") when available, and in-tab guard otherwise', async () => {
    await holdPaper({ clientId: 'c-lock', pages: [blob('a')], names: ['a.jpg'], addedAt: 100 })

    const request = vi.fn<(_name: string, fn: () => Promise<unknown>) => Promise<unknown>>(
      async (_name, fn) => fn(),
    )
    vi.stubGlobal('navigator', { ...navigator, locks: { request } })

    await sendHeld(async () => 'sent')
    expect(request).toHaveBeenCalledTimes(1)
    expect(request.mock.calls[0]![0]).toBe('arca-send')

    // Without navigator.locks, concurrent calls serialize one at a time via the in-tab guard.
    vi.stubGlobal('navigator', { ...navigator, locks: undefined })
    await holdPaper({ clientId: 'c-1', pages: [blob('1')], names: ['1.jpg'], addedAt: 100 })
    await holdPaper({ clientId: 'c-2', pages: [blob('2')], names: ['2.jpg'], addedAt: 200 })

    let inFlight = 0
    let maxInFlight = 0
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((r) => (releaseFirst = r))
    let calls = 0

    const p1 = sendHeld(async () => {
      calls += 1
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      if (calls === 1) await firstGate
      inFlight -= 1
      return 'sent'
    })
    const p2 = sendHeld(async () => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      inFlight -= 1
      return 'sent'
    })

    releaseFirst()
    await Promise.all([p1, p2])
    expect(maxInFlight).toBe(1)
    expect(await heldPapers()).toEqual([])
  })

  test('holds the update prompt while a send runs and releases it when done', async () => {
    await holdPaper({ clientId: 'c-upd', pages: [blob('a')], names: ['a.jpg'], addedAt: 100 })

    // Register a waiting service worker via updates.ts so useUpdateReady reflects held state.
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
})
