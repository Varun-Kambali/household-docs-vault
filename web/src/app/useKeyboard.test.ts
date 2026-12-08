import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { useKeyboard } from './useKeyboard.ts'

// A visual viewport the test can resize, as the browser does when the on-screen keyboard rises.
class FakeViewport extends EventTarget {
  width = 393
  height = 800
  offsetTop = 0
  scale = 1
  resizeTo(height: number, offsetTop = 0): void {
    this.height = height
    this.offsetTop = offsetTop
    this.dispatchEvent(new Event('resize'))
  }
}

let viewport: FakeViewport

function field(): HTMLInputElement {
  const input = document.createElement('input')
  document.body.append(input)
  input.focus()
  return input
}

beforeEach(() => {
  viewport = new FakeViewport()
  vi.stubGlobal('visualViewport', viewport)
  vi.stubGlobal('innerHeight', 800)
  vi.stubGlobal('innerWidth', 393)
})

afterEach(() => {
  document.body.replaceChildren()
})

test('closed at rest, open when a field has the focus and the viewport has lost its lower part', () => {
  const { result } = renderHook(() => useKeyboard())
  expect(result.current).toEqual({ open: false, inset: 0 })
  const input = field()
  act(() => viewport.resizeTo(500))
  expect(result.current).toEqual({ open: true, inset: 300 })
  act(() => {
    input.blur()
  })
  expect(result.current.open).toBe(false)
})

test('a shorter viewport with no field focused (the browser bar sliding) is not a keyboard', () => {
  const { result } = renderHook(() => useKeyboard())
  act(() => viewport.resizeTo(700))
  expect(result.current.open).toBe(false)
})

test('where the layout viewport shrinks with the keyboard, the bar still hides and no inset is left', () => {
  const { result } = renderHook(() => useKeyboard())
  field()
  vi.stubGlobal('innerHeight', 500)
  act(() => viewport.resizeTo(500))
  expect(result.current).toEqual({ open: true, inset: 0 })
})

test('a pinch zoom is not a keyboard', () => {
  const { result } = renderHook(() => useKeyboard())
  field()
  viewport.scale = 2
  act(() => viewport.resizeTo(400))
  expect(result.current.open).toBe(false)
})

test('a turn of the phone starts the measure again', () => {
  const { result } = renderHook(() => useKeyboard())
  field()
  vi.stubGlobal('innerWidth', 852)
  viewport.width = 852
  vi.stubGlobal('innerHeight', 393)
  act(() => viewport.resizeTo(393))
  expect(result.current.open).toBe(false)
})

test('without a visual viewport it is closed', () => {
  vi.stubGlobal('visualViewport', null)
  const { result } = renderHook(() => useKeyboard())
  expect(result.current).toEqual({ open: false, inset: 0 })
})
