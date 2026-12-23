import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, test } from 'vitest'

import { activityDay, activityDays, activityEntry, stubApi } from '../test/api.ts'
import { announceMacBack } from '../app/reach.ts'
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

  test('a day that could not be read is read again when the Mac is back', async () => {
    const day = '/v1/activity?day=2026-12-09'
    let away = true
    stubApi((call) => {
      if (call.path.startsWith('/v1/activity/days')) {
        return { body: activityDays([activityDay({ day: '2026-12-09' })], false) }
      }
      if (call.path !== day) return undefined
      return away
        ? { status: 500, body: { detail: 'This could not be read.' } }
        : { body: [activityEntry({ id: 2, time: '2026-12-09T10:00:00+05:30' })] }
    })
    const { result } = renderHook(() => useActivity(0))
    await waitFor(() =>
      expect(result.current.dayEntries.get('2026-12-09')?.error).toMatch(/could not be read/),
    )
    away = false
    act(() => announceMacBack())
    await waitFor(() =>
      expect(result.current.dayEntries.get('2026-12-09')?.entries).toHaveLength(1),
    )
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

  test('a late day answer for an older version never replaces a newer version', async () => {
    const d1 = activityDay({ day: '2026-12-09' })
    let resolveV0!: (reply: { body: unknown }) => void
    let resolveV1!: (reply: { body: unknown }) => void
    let dayCall = 0
    stubApi((call) => {
      if (call.path.startsWith('/v1/activity/days')) return { body: activityDays([d1], false) }
      if (call.path === '/v1/activity?day=2026-12-09') {
        dayCall += 1
        return new Promise((resolve) => {
          if (dayCall === 1) resolveV0 = resolve
          else resolveV1 = resolve
        })
      }
      return undefined
    })

    const { result, rerender } = renderHook(({ v }) => useActivity(v), { initialProps: { v: 0 } })
    await waitFor(() => expect(dayCall).toBe(1))

    rerender({ v: 1 })
    await waitFor(() => expect(dayCall).toBe(2))

    await act(async () => {
      resolveV1({ body: [activityEntry({ id: 2, detail: 'Fresh v1' })] })
    })
    expect(result.current.dayEntries.get('2026-12-09')?.entries?.[0]?.detail).toBe('Fresh v1')

    // v0 resolves late (ignoring abort): must not overwrite v1.
    await act(async () => {
      resolveV0({ body: [activityEntry({ id: 1, detail: 'Stale v0' })] })
    })
    expect(result.current.dayEntries.get('2026-12-09')?.entries?.[0]?.detail).toBe('Fresh v1')
  })

  test('more() ignores a second call while running and drops its answer if version changed', async () => {
    const d1 = activityDay({ day: '2026-12-09' })
    const d2 = activityDay({ day: '2026-12-08' })
    let moreCalls = 0
    let resolveMore!: (reply: { body: unknown }) => void
    stubApi((call) => {
      if (call.path.startsWith('/v1/activity/days?before=')) {
        moreCalls += 1
        return new Promise((resolve) => {
          resolveMore = resolve
        })
      }
      if (call.path.startsWith('/v1/activity/days')) return { body: activityDays([d1], true) }
      if (call.path.startsWith('/v1/activity?day=')) return { body: [] }
      return undefined
    })

    const { result, rerender } = renderHook(({ v }) => useActivity(v), { initialProps: { v: 0 } })
    await waitFor(() => expect(result.current.days).toHaveLength(1))

    act(() => {
      result.current.more()
      result.current.more()
    })
    expect(moreCalls).toBe(1)

    rerender({ v: 1 })
    await act(async () => {
      resolveMore({ body: activityDays([d2], false) })
    })
    await waitFor(() => expect(result.current.days).toHaveLength(1))
    expect(result.current.days?.[0]?.day).toBe('2026-12-09')
    expect(result.current.hasMore).toBe(true)
  })

  test('refreshing after loading more than 90 days keeps the older days behind the newest 90', async () => {
    const makeDay = (index: number) => {
      const date = new Date(Date.UTC(2026, 11, 9 - index))
      return activityDay({ day: date.toISOString().slice(0, 10) })
    }
    const allDays = Array.from({ length: 95 }, (_, i) => makeDay(i))
    const first90 = allDays.slice(0, 90)
    const last5 = allDays.slice(90, 95)

    stubApi((call) => {
      if (call.path === '/v1/activity/days?limit=30') {
        return { body: activityDays(allDays.slice(0, 30), true) }
      }
      if (call.path.startsWith('/v1/activity/days?before=')) {
        const before = new URL(call.path, 'http://localhost').searchParams.get('before')!
        const start = allDays.findIndex((d) => d.day < before)
        const slice = allDays.slice(start, start + 30)
        return { body: activityDays(slice, start + 30 < allDays.length) }
      }
      if (call.path === '/v1/activity/days?limit=90') {
        return { body: activityDays(first90, true) }
      }
      if (call.path.startsWith('/v1/activity?day=')) return { body: [] }
      return undefined
    })

    const { result, rerender } = renderHook(({ v }) => useActivity(v), { initialProps: { v: 0 } })
    await waitFor(() => expect(result.current.days).toHaveLength(30))
    for (const expected of [60, 90, 95]) {
      act(() => result.current.more())
      await waitFor(() => expect(result.current.days).toHaveLength(expected))
    }
    expect(result.current.hasMore).toBe(false)

    // Refresh (version 1): fetches newest 90, must keep the 5 older days after them.
    rerender({ v: 1 })
    await waitFor(() => expect(result.current.days).toHaveLength(95))
    expect(result.current.days!.slice(90).map((d) => d.day)).toEqual(last5.map((d) => d.day))
    expect(result.current.hasMore).toBe(false)
  })
})
