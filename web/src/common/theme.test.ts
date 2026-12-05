import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { applyStoredTheme, useTheme } from './theme.ts'

function systemSays(dark: boolean): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({ matches: dark && query.includes('dark'), media: query })),
  )
}

beforeEach(() => {
  localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
  systemSays(false)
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
