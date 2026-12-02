import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import { listOut, row, stubApi } from '../test/api.ts'
import { useCounts } from './useCounts.ts'

afterEach(() => vi.unstubAllGlobals())

const ROWS = [
  row({ document_id: 'a', owner: 'p1', people: ['p1'], area: 'identity' }),
  row({ document_id: 'b', owner: 'p1', people: ['p1'], area: 'insurance' }),
  row({ document_id: 'c', owner: 'p2', people: ['p2'], area: 'insurance' }),
  // Held together: it counts once for each person it names, and once for its area.
  row({ document_id: 'd', owner: 'p1', people: ['p1', 'p2'], area: 'vehicle' }),
  row({ document_id: 'e', owner: 'home', people: ['home'], area: 'utilities' }),
]

test('counts papers per person and per area from one list call', async () => {
  const { calls } = stubApi(() => ({ body: listOut({ rows: ROWS }) }))
  const { result } = renderHook(() => useCounts())
  expect(result.current).toBeNull()
  await waitFor(() => expect(result.current).not.toBeNull())
  const counts = result.current!
  expect(counts.total).toBe(5)
  expect(Object.fromEntries(counts.byPerson)).toEqual({ p1: 3, p2: 2, home: 1 })
  expect(Object.fromEntries(counts.byArea)).toEqual({
    identity: 1,
    insurance: 2,
    vehicle: 1,
    utilities: 1,
  })
  // Each person's areas come in the order the sidebar lists the areas.
  expect(counts.areasOf.get('p1')).toEqual(['insurance', 'identity', 'vehicle'])
  expect(counts.areasOf.get('p2')).toEqual(['insurance', 'vehicle'])
  expect(calls).toHaveLength(1)
  expect(calls[0]!.path).toBe('/v1/search/list')
  expect(calls[0]!.body).toMatchObject({
    query: { intent: 'list', people: [], types: [], areas: [], words: '' },
  })
})

test('an empty vault counts nothing', async () => {
  stubApi(() => ({ body: listOut({ rows: [] }) }))
  const { result } = renderHook(() => useCounts())
  await waitFor(() => expect(result.current).not.toBeNull())
  expect(result.current!.total).toBe(0)
  expect(result.current!.byArea.size).toBe(0)
})

test('stays null when the list cannot be read', async () => {
  const { fetchMock } = stubApi(() => ({ status: 500, body: { detail: 'Broken.' } }))
  const { result } = renderHook(() => useCounts())
  await waitFor(() => expect(fetchMock).toHaveBeenCalled())
  await Promise.all(fetchMock.mock.results.map((r) => r.value))
  expect(result.current).toBeNull()
})

test('a paper in an area the sidebar does not know still counts for its people', async () => {
  stubApi(() => ({
    body: listOut({ rows: [row({ owner: 'p1', people: ['p1'], area: 'elsewhere' as never })] }),
  }))
  const { result } = renderHook(() => useCounts())
  await waitFor(() => expect(result.current).not.toBeNull())
  expect(result.current!.byPerson.get('p1')).toBe(1)
  expect(result.current!.byArea.size).toBe(0)
  expect(result.current!.areasOf.size).toBe(0)
})

test('leaving drops the read that is still on its way, without an error', async () => {
  const { fetchMock } = stubApi(() => 'hang')
  const { result, unmount } = renderHook(() => useCounts())
  await waitFor(() => expect(fetchMock).toHaveBeenCalled())
  unmount()
  expect(result.current).toBeNull()
})

test('reads again when the round goes up', async () => {
  const { calls } = stubApi(() => ({ body: listOut({ rows: ROWS }) }))
  const { result, rerender } = renderHook(({ round }) => useCounts(round), {
    initialProps: { round: 0 },
  })
  await waitFor(() => expect(result.current).not.toBeNull())
  rerender({ round: 1 })
  await waitFor(() => expect(calls).toHaveLength(2))
  expect(result.current).not.toBeNull()
})
