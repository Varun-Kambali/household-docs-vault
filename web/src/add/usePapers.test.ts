import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { PaperOut } from '../api/types.ts'
import { stubApi } from '../test/api.ts'
import { usePapers } from './usePapers.ts'

function paper(over: Partial<PaperOut> = {}): PaperOut {
  return {
    client_id: '11111111-1111-4111-8111-111111111111',
    item_id: 1,
    state: 'reading',
    title: 'bill.jpg',
    document_id: null,
    where: null,
    reason: null,
    ...over,
  }
}

describe('usePapers', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  test('reads /v1/papers/recent and polls every 3 s while any paper is reading', async () => {
    let stage: 'reading' | 'filed' = 'reading'
    const { calls } = stubApi(() => ({
      body: [
        paper({
          state: stage,
          title: stage === 'filed' ? 'Invoice - Croma' : 'bill.jpg',
          document_id: stage === 'filed' ? 'doc-1' : null,
          where: stage === 'filed' ? 'Ravi Rao/Purchases' : null,
        }),
      ],
    }))

    const { result } = renderHook(() => usePapers())
    expect(result.current.state).toBe('loading')
    expect(result.current.error).toBeNull()
    await act(async () => {
      await Promise.resolve()
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.path).toBe('/v1/papers/recent')
    expect(result.current.state).toBe('ready')
    expect(result.current.error).toBeNull()
    expect(result.current.recent[0]?.state).toBe('reading')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2999)
    })
    expect(calls).toHaveLength(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(calls).toHaveLength(2)

    stage = 'filed'
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000)
    })
    expect(calls).toHaveLength(3)
    expect(result.current.recent[0]?.state).toBe('filed')

    // Stops polling once no paper is reading.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9000)
    })
    expect(calls).toHaveLength(3)
  })

  test('stops polling when the page is hidden and resumes when visible again', async () => {
    const { calls } = stubApi(() => ({ body: [paper({ state: 'reading' })] }))
    renderHook(() => usePapers())
    await act(async () => {
      await Promise.resolve()
    })
    expect(calls).toHaveLength(1)

    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9000)
    })
    expect(calls).toHaveLength(1)

    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
      await Promise.resolve()
    })
    expect(calls).toHaveLength(2)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000)
    })
    expect(calls).toHaveLength(3)
  })

  test('stops polling on unmount and refresh reads immediately', async () => {
    const { calls } = stubApi(() => ({ body: [paper({ state: 'reading' })] }))
    const { result, unmount } = renderHook(() => usePapers())
    await act(async () => {
      await Promise.resolve()
    })
    expect(calls).toHaveLength(1)

    await act(async () => {
      result.current.refresh()
      await Promise.resolve()
    })
    expect(calls).toHaveLength(2)

    unmount()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9000)
    })
    expect(calls).toHaveLength(2)
  })

  test('keeps the last list and continues polling on error while any paper is reading', async () => {
    let fail = false
    const { calls } = stubApi(() => {
      if (fail) return { status: 500, body: { detail: 'This could not be read.' } }
      return { body: [paper({ state: 'reading', title: 'still-reading.jpg' })] }
    })

    const { result } = renderHook(() => usePapers())
    await act(async () => {
      await Promise.resolve()
    })
    expect(result.current.state).toBe('ready')
    expect(result.current.recent).toHaveLength(1)

    fail = true
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000)
    })
    expect(calls).toHaveLength(2)
    expect(result.current.state).toBe('error')
    expect(result.current.error).toBe('This could not be read.')
    expect(result.current.recent.map((p) => p.title)).toEqual(['still-reading.jpg'])

    // Error did not stop the 3 s polling while the last known list had a reading paper.
    fail = false
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000)
    })
    expect(calls).toHaveLength(3)
    expect(result.current.state).toBe('ready')
    expect(result.current.error).toBeNull()
  })
})
