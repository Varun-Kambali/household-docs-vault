// A screen that showed "did not answer" reads again by itself when the Mac is back (tester
// finding blind-5), and a screen that read fine is left alone.
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { useComingUp } from '../coming/useComingUp.ts'
import { usePeopleList } from '../common/usePeopleList.ts'
import { useRead } from '../home/useRead.ts'
import { useSummary } from '../people/useSummary.ts'
import { useSearch } from '../search/useSearch.ts'
import { announceMacBack } from './reach.ts'

let away = true
const fetchMock = vi.fn<(url: string) => Promise<Response>>((url: string) => {
  if (away) return Promise.reject(new TypeError('Failed to fetch'))
  void url
  return Promise.resolve(new Response('{}', { status: 200 }))
})

beforeEach(() => {
  away = true
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

const hooks: [string, () => { error: string | null }][] = [
  ['Home (useRead)', () => useRead((signal) => fetch('/v1/board', { signal }).then(() => 1), 'k')],
  ['Coming up', () => useComingUp()],
  ['a person page', () => useSummary('p1')],
  ['the people list', () => usePeopleList()],
  ['Search', () => ({ error: useSearch('passport').state.error })],
]

describe.each(hooks)('%s', (_name, hook) => {
  test('reads again when the Mac is back after a failed read', async () => {
    const { result } = renderHook(hook)
    await waitFor(() => expect(result.current.error).not.toBeNull())
    const before = fetchMock.mock.calls.length
    away = false
    await act(async () => announceMacBack())
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(before))
  })

  test('a read that worked is not asked again', async () => {
    away = false
    const { result } = renderHook(hook)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    await act(async () => new Promise((resolve) => setTimeout(resolve, 700)))
    const before = fetchMock.mock.calls.length
    await act(async () => announceMacBack())
    await act(async () => new Promise((resolve) => setTimeout(resolve, 200)))
    expect(fetchMock.mock.calls.length).toBe(before)
    void result
  })
})
