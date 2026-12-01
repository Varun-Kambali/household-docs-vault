import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { useComingCount } from './useComingCount.ts'

function answerWith(counts: unknown[]): void {
  const queue = [...counts]
  vi.stubGlobal(
    'fetch',
    vi.fn(() => {
      const n = queue.shift()
      return Promise.resolve(
        new Response(JSON.stringify({ reminders: [], count_due_now: n }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    }),
  )
}

afterEach(() => vi.useRealTimers())

describe('useComingCount', () => {
  test('reads once, and again only when asked to refresh', async () => {
    answerWith([2, 1])
    const { result } = renderHook(() => useComingCount())
    await waitFor(() => expect(result.current.count).toBe(2))
    expect(fetch).toHaveBeenCalledTimes(1)
    act(() => result.current.refresh())
    await waitFor(() => expect(result.current.count).toBe(1))
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  test('is null when the reply has no number or cannot be read', async () => {
    answerWith([undefined])
    const { result } = renderHook(() => useComingCount())
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    expect(result.current.count).toBeNull()
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('down'))),
    )
    act(() => result.current.refresh())
    await waitFor(() => expect(result.current.count).toBeNull())
  })

  test('reads again when the tab comes back to the front', async () => {
    answerWith([2, 0])
    const { result } = renderHook(() => useComingCount())
    await waitFor(() => expect(result.current.count).toBe(2))
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(fetch).toHaveBeenCalledTimes(1)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await waitFor(() => expect(result.current.count).toBe(0))
  })

  test('reads again just after local midnight, for a tab left open overnight', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(2026, 10, 29, 23, 59, 30) })
    answerWith([2, 0])
    const { result } = renderHook(() => useComingCount())
    await waitFor(() => expect(result.current.count).toBe(2))
    await act(() => vi.advanceTimersByTimeAsync(60_000))
    await waitFor(() => expect(result.current.count).toBe(0))
  })
})
