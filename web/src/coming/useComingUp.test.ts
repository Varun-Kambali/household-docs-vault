import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'

import { reminder, reminderSettings, stubApi } from '../test/api.ts'
import { useComingUp } from './useComingUp.ts'

describe('useComingUp', () => {
  test('reads the list and the horizon together, and again on reload', async () => {
    const { calls } = stubApi((call) =>
      call.path === '/v1/coming-up'
        ? { body: { reminders: [reminder()], count_due_now: 0 } }
        : { body: reminderSettings({ horizon_days: 90 }) },
    )
    const { result } = renderHook(() => useComingUp())
    await waitFor(() => expect(result.current.read?.horizon).toBe(90))
    expect(result.current.read?.list.reminders).toHaveLength(1)
    act(() => result.current.reload())
    await waitFor(() => expect(calls.filter((c) => c.path === '/v1/coming-up')).toHaveLength(2))
  })

  test('a read that is left is dropped without an error', async () => {
    stubApi(() => 'hang')
    const { result, unmount } = renderHook(() => useComingUp())
    unmount()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
    expect(result.current.error).toBeNull()
  })

  test('says what failed and clears it after a good read', async () => {
    let fail = true
    stubApi((call) =>
      fail
        ? { status: 500, body: { detail: 'The reminders could not be read.' } }
        : call.path === '/v1/coming-up'
          ? { body: { reminders: [], count_due_now: 0 } }
          : { body: reminderSettings() },
    )
    const { result } = renderHook(() => useComingUp())
    await waitFor(() => expect(result.current.error).toBe('The reminders could not be read.'))
    fail = false
    act(() => result.current.reload())
    await waitFor(() => expect(result.current.error).toBeNull())
    expect(result.current.read).not.toBeNull()
  })
})
