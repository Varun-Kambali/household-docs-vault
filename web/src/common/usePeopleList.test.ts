import { renderHook, waitFor } from '@testing-library/react'
import { describe, expect, test } from 'vitest'

import { PEOPLE, stubApi } from '../test/api.ts'
import { usePeopleList } from './usePeopleList.ts'

describe('usePeopleList', () => {
  test('gives the people in the order the API sends them', async () => {
    stubApi(() => ({ body: PEOPLE }))
    const { result } = renderHook(() => usePeopleList())
    await waitFor(() => expect(result.current.people).toEqual(PEOPLE))
    expect(result.current.error).toBeNull()
  })

  test('keeps the refusal, and reload asks again', async () => {
    let fail = true
    const { calls } = stubApi(() =>
      fail ? { status: 500, body: { detail: 'No household.' } } : { body: PEOPLE },
    )
    const { result } = renderHook(() => usePeopleList())
    await waitFor(() => expect(result.current.error).toBe('No household.'))
    fail = false
    result.current.reload()
    await waitFor(() => expect(result.current.people).toEqual(PEOPLE))
    expect(calls).toHaveLength(2)
  })

  test('a read cut short by leaving the page is not an error', async () => {
    stubApi(() => 'hang')
    const { result, unmount } = renderHook(() => usePeopleList())
    unmount()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(result.current.error).toBeNull()
  })
})
