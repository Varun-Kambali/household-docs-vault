import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import { useMedia } from './useMedia.ts'

afterEach(() => vi.unstubAllGlobals())

test('follows the query as the window changes, and stops listening at the end', () => {
  let matches = false
  const listeners = new Set<() => void>()
  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return matches
    },
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  }))
  const { result, unmount } = renderHook(() => useMedia('(max-width: 60rem)'))
  expect(result.current).toBe(false)
  matches = true
  act(() => listeners.forEach((listener) => listener()))
  expect(result.current).toBe(true)
  unmount()
  expect(listeners.size).toBe(0)
})

test('is no without matchMedia, and with one that only answers `matches`', () => {
  vi.stubGlobal('matchMedia', undefined)
  expect(renderHook(() => useMedia('(max-width: 60rem)')).result.current).toBe(false)
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  expect(renderHook(() => useMedia('(max-width: 60rem)')).result.current).toBe(true)
})
