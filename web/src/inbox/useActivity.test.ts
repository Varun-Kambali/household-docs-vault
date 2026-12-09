import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, test } from 'vitest'

import { activityDay, activityDays, activityEntry, stubApi } from '../test/api.ts'
import { useActivity } from './useActivity.ts'

describe('useActivity', () => {
  test('asking for older days before any are loaded reads nothing', () => {
    const { calls } = stubApi(() => 'hang')
    const { result } = renderHook(() => useActivity(0))
    act(() => result.current.more())
    expect(calls).toHaveLength(1)
  })

  test('a read dropped by a newer version is not an error', () => {
    stubApi(() => 'hang')
    const { result, rerender, unmount } = renderHook(({ v }) => useActivity(v), {
      initialProps: { v: 0 },
    })
    rerender({ v: 1 })
    unmount()
    expect(result.current.error).toBeNull()
  })

  test('opens only the newest day initially and caches closed/opened days until version changes', async () => {
    const d1 = activityDay({ day: '2026-12-09' })
    const d2 = activityDay({ day: '2026-12-08' })
    const { calls } = stubApi((call) => {
      if (call.path.startsWith('/v1/activity/days')) return { body: activityDays([d1, d2], false) }
      if (call.path === '/v1/activity?day=2026-12-09')
        return { body: [activityEntry({ id: 2, time: '2026-12-09T10:00:00+05:30' })] }
      if (call.path === '/v1/activity?day=2026-12-08')
        return { body: [activityEntry({ id: 1, time: '2026-12-08T10:00:00+05:30' })] }
      return undefined
    })

    const { result, rerender } = renderHook(({ v }) => useActivity(v), { initialProps: { v: 0 } })
    await waitFor(() => expect(result.current.days).toHaveLength(2))
    expect([...result.current.openDays]).toEqual(['2026-12-09'])
    await waitFor(() =>
      expect(result.current.dayEntries.get('2026-12-09')?.entries).toHaveLength(1),
    )
    expect(calls.filter((c) => c.path === '/v1/activity?day=2026-12-08')).toHaveLength(0)

    // Opening the second day fetches it once; toggling closed and open again uses the cache.
    act(() => result.current.toggleDay('2026-12-08'))
    await waitFor(() =>
      expect(result.current.dayEntries.get('2026-12-08')?.entries).toHaveLength(1),
    )
    act(() => result.current.toggleDay('2026-12-08'))
    act(() => result.current.toggleDay('2026-12-08'))
    expect(calls.filter((c) => c.path === '/v1/activity?day=2026-12-08')).toHaveLength(1)

    // Bumping version re-fetches days and open days.
    rerender({ v: 1 })
    await waitFor(() =>
      expect(calls.filter((c) => c.path === '/v1/activity?day=2026-12-08')).toHaveLength(2),
    )
    expect(calls.filter((c) => c.path === '/v1/activity?day=2026-12-09')).toHaveLength(2)
  })

  test('more() pages older days with before=<oldest day>', async () => {
    const d1 = activityDay({ day: '2026-12-09' })
    const d2 = activityDay({ day: '2026-12-08' })
    const { calls } = stubApi((call) => {
      if (call.path === '/v1/activity/days?limit=30') return { body: activityDays([d1], true) }
      if (call.path === '/v1/activity/days?before=2026-12-09&limit=30')
        return { body: activityDays([d2], false) }
      if (call.path.startsWith('/v1/activity?day=')) return { body: [] }
      return undefined
    })

    const { result } = renderHook(() => useActivity(0))
    await waitFor(() => expect(result.current.days).toHaveLength(1))
    expect(result.current.hasMore).toBe(true)

    act(() => result.current.more())
    await waitFor(() => expect(result.current.days).toHaveLength(2))
    expect(result.current.hasMore).toBe(false)
    expect(calls.some((c) => c.path === '/v1/activity/days?before=2026-12-09&limit=30')).toBe(true)
  })
})
