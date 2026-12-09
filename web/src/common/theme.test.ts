import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi, type Mock } from 'vitest'

import { applyStoredTheme, useTheme } from './theme.ts'

function systemSays(dark: boolean): {
  setDark: (next: boolean) => void
  removeListener: Mock<(type: string, listener: (event: MediaQueryListEvent) => void) => void>
} {
  let matches = dark
  const listeners = new Set<(event: MediaQueryListEvent) => void>()
  const removeListener = vi.fn<
    (type: string, listener: (event: MediaQueryListEvent) => void) => void
  >((type, listener) => {
    if (type === 'change') listeners.delete(listener)
  })
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      get matches() {
        return matches && query.includes('dark')
      },
      media: query,
      addEventListener: (type: string, listener: (event: MediaQueryListEvent) => void) => {
        if (type === 'change') listeners.add(listener)
      },
      removeEventListener: removeListener,
    })),
  )
  return {
    setDark: (next: boolean) => {
      matches = next
      for (const listener of [...listeners]) {
        listener({ matches: next } as MediaQueryListEvent)
      }
    },
    removeListener,
  }
}

let media: ReturnType<typeof systemSays>

beforeEach(() => {
  localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
  media = systemSays(false)
})
afterEach(() => vi.unstubAllGlobals())

describe('useTheme', () => {
  test('toggle switches the theme, writes data-theme and remembers it', () => {
    const { result } = renderHook(() => useTheme())
    expect(result.current.theme).toBe('light')
    expect(document.documentElement.dataset.theme).toBe('light')
    act(() => result.current.toggle())
    expect(result.current.theme).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(localStorage.getItem('arca.theme')).toBe('dark')
    act(() => result.current.toggle())
    expect(result.current.theme).toBe('light')
    expect(localStorage.getItem('arca.theme')).toBe('light')
  })

  test('with nothing stored, the system setting decides', () => {
    systemSays(true)
    const { result } = renderHook(() => useTheme())
    expect(result.current.theme).toBe('dark')
  })

  test('a stored choice beats the system setting', () => {
    systemSays(true)
    localStorage.setItem('arca.theme', 'light')
    const { result } = renderHook(() => useTheme())
    expect(result.current.theme).toBe('light')
  })

  test('a stored value that is not a theme is ignored', () => {
    localStorage.setItem('arca.theme', 'sepia')
    const { result } = renderHook(() => useTheme())
    expect(result.current.theme).toBe('light')
  })

  test('with no saved choice, a system change to dark mid-page turns the page dark', () => {
    const { result, unmount } = renderHook(() => useTheme())
    expect(result.current.theme).toBe('light')
    expect(document.documentElement.dataset.theme).toBe('light')
    act(() => media.setDark(true))
    expect(result.current.theme).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    act(() => media.setDark(false))
    expect(result.current.theme).toBe('light')
    expect(document.documentElement.dataset.theme).toBe('light')
    unmount()
    expect(media.removeListener).toHaveBeenCalledTimes(1)
  })

  test('a saved choice ignores a system change', () => {
    localStorage.setItem('arca.theme', 'light')
    const { result } = renderHook(() => useTheme())
    expect(result.current.theme).toBe('light')
    act(() => media.setDark(true))
    expect(result.current.theme).toBe('light')
    expect(document.documentElement.dataset.theme).toBe('light')
  })

  test('toggling mid-page saves a choice and stops following system changes', () => {
    const { result } = renderHook(() => useTheme())
    expect(result.current.theme).toBe('light')
    act(() => result.current.toggle())
    expect(result.current.theme).toBe('dark')
    expect(localStorage.getItem('arca.theme')).toBe('dark')
    act(() => media.setDark(false))
    expect(result.current.theme).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
  })
})

describe('applyStoredTheme', () => {
  test('puts a stored choice on the page before anything renders', () => {
    localStorage.setItem('arca.theme', 'dark')
    applyStoredTheme()
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  test('leaves the page alone when nothing is stored, or the value is not a theme', () => {
    applyStoredTheme()
    expect(document.documentElement.dataset.theme).toBeUndefined()
    localStorage.setItem('arca.theme', 'sepia')
    applyStoredTheme()
    expect(document.documentElement.dataset.theme).toBeUndefined()
  })
})
