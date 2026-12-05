import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import { useToday } from './useToday.ts'

afterEach(() => vi.useRealTimers())

test('moves on to the next day just after local midnight', async () => {
  vi.useFakeTimers({ now: new Date(2026, 10, 29, 23, 59, 30) })
  const { result } = renderHook(() => useToday())
  expect(result.current).toBe('2026-11-29')
  await act(() => vi.advanceTimersByTimeAsync(60_000))
  expect(result.current).toBe('2026-11-30')
})

test('moves on when the tab comes back to the front after a night', () => {
  vi.useFakeTimers({ now: new Date(2026, 10, 29, 22, 0, 0) })
  const { result } = renderHook(() => useToday())
  vi.setSystemTime(new Date(2026, 10, 30, 8, 0, 0))
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  expect(result.current).toBe('2026-11-30')
})
