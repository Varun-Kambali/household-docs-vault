import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'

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
})
