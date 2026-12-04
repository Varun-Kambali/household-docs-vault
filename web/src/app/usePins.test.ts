import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { type Pin, usePins } from './usePins.ts'

const KEY = 'arca.pins'
const kiran: Pin = { kind: 'person', id: 'p3' }
const ravi: Pin = { kind: 'person', id: 'p1' }
const tax: Pin = { kind: 'area', id: 'tax' }

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

describe('usePins', () => {
  test('starts empty and keeps pins in the order they were pinned', () => {
    const { result } = renderHook(() => usePins())
    expect(result.current.pins).toEqual([])
    act(() => result.current.toggle(kiran))
    act(() => result.current.toggle(tax))
    act(() => result.current.toggle(ravi))
    expect(result.current.pins).toEqual([kiran, tax, ravi])
    expect(result.current.isPinned(tax)).toBe(true)
    expect(result.current.isPinned({ kind: 'area', id: 'rent' })).toBe(false)
  })

  test('toggling a pin again removes it and keeps the others in place', () => {
    const { result } = renderHook(() => usePins())
    act(() => result.current.toggle(kiran))
    act(() => result.current.toggle(tax))
    act(() => result.current.toggle(kiran))
    expect(result.current.pins).toEqual([tax])
    expect(result.current.isPinned(kiran)).toBe(false)
  })

  test('stores the pins in the browser and reads them back', () => {
    const first = renderHook(() => usePins())
    act(() => first.result.current.toggle(kiran))
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual([kiran])
    const second = renderHook(() => usePins())
    expect(second.result.current.pins).toEqual([kiran])
  })

  test('drops ids the household or the area list no longer has', () => {
    localStorage.setItem(KEY, JSON.stringify([kiran, ravi, tax, { kind: 'area', id: 'gone' }]))
    const { result } = renderHook(() =>
      usePins((pin) => (pin.kind === 'area' ? pin.id === 'tax' : pin.id === 'p1')),
    )
    expect(result.current.pins).toEqual([ravi, tax])
    expect(result.current.isPinned(kiran)).toBe(false)
  })

  test('keeps a pinned person while the household is still unknown', () => {
    localStorage.setItem(KEY, JSON.stringify([kiran]))
    const { result, rerender } = renderHook(
      ({ known }: { known: (pin: Pin) => boolean }) => usePins(known),
      { initialProps: { known: (): boolean => false } },
    )
    expect(result.current.pins).toEqual([])
    act(() => result.current.toggle(tax))
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual([kiran, tax])
    rerender({ known: () => true })
    expect(result.current.pins).toEqual([kiran, tax])
  })

  test('ignores a stored value that is not a list of pins', () => {
    for (const bad of [
      'not json',
      '{"kind":"area"}',
      '[1,null,{"kind":"type","id":"x"},{"kind":"area"}]',
    ]) {
      localStorage.setItem(KEY, bad)
      expect(renderHook(() => usePins()).result.current.pins).toEqual([])
    }
    localStorage.setItem(KEY, JSON.stringify([tax, tax, { kind: 'type', id: 'x' }]))
    expect(renderHook(() => usePins()).result.current.pins).toEqual([tax])
  })

  test('with storage off the pins last for the session', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('off', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    const { result } = renderHook(() => usePins())
    expect(result.current.pins).toEqual([])
    act(() => result.current.toggle(tax))
    expect(result.current.pins).toEqual([tax])
    act(() => result.current.toggle(kiran))
    expect(result.current.pins).toEqual([tax, kiran])
  })

  test('with no localStorage at all it still works', () => {
    vi.stubGlobal('localStorage', undefined)
    const { result } = renderHook(() => usePins())
    act(() => result.current.toggle(tax))
    expect(result.current.pins).toEqual([tax])
    vi.unstubAllGlobals()
  })
})
