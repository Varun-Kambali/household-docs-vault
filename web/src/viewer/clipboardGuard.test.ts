import { act, fireEvent } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { armClear, resetClipboardGuardForTest } from './clipboardGuard.ts'

afterEach(() => {
  resetClipboardGuardForTest()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('clipboardGuard', () => {
  test('arms a 30 s clear and re-arms on a newer copy without reading the clipboard', async () => {
    vi.useFakeTimers()
    const writes: string[] = []
    const readText = vi.fn<() => Promise<string>>()
    vi.stubGlobal('navigator', {
      clipboard: {
        writeText: vi.fn<(text: string) => Promise<void>>((text: string) => {
          writes.push(text)
          return Promise.resolve()
        }),
        readText,
      },
    })

    armClear(30_000)
    await act(() => vi.advanceTimersByTimeAsync(20_000))
    expect(writes).toEqual([])

    // Newer copy re-arms for a fresh 30 s from the second copy.
    armClear(30_000)
    await act(() => vi.advanceTimersByTimeAsync(29_000))
    expect(writes).toEqual([])

    await act(() => vi.advanceTimersByTimeAsync(1_000))
    expect(writes).toEqual([''])
    expect(readText).not.toHaveBeenCalled()
  })

  test('falls back to a one-shot pointerdown or keydown gesture when timed writeText rejects', async () => {
    vi.useFakeTimers()
    const writeText = vi
      .fn<(text: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error('NotAllowedError'))
      .mockResolvedValueOnce()
    vi.stubGlobal('navigator', { clipboard: { writeText } })

    armClear(30_000)
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(writeText).toHaveBeenCalledTimes(1)

    fireEvent.pointerDown(document.body)
    await act(() => Promise.resolve())
    expect(writeText).toHaveBeenCalledTimes(2)
    expect(writeText).toHaveBeenLastCalledWith('')

    // Listener detached itself after running once.
    fireEvent.keyDown(document.body, { key: 'Enter' })
    await act(() => Promise.resolve())
    expect(writeText).toHaveBeenCalledTimes(2)
  })

  test('also triggers the fallback on keydown and handles synchronous throws', async () => {
    vi.useFakeTimers()
    const writeText = vi
      .fn<(text: string) => Promise<void>>()
      .mockImplementationOnce(() => {
        throw new Error('sync refusal')
      })
      .mockImplementationOnce(() => {
        throw new Error('still refused')
      })
    vi.stubGlobal('navigator', { clipboard: { writeText } })

    armClear(1_000)
    await act(() => vi.advanceTimersByTimeAsync(1_000))
    expect(writeText).toHaveBeenCalledTimes(1)

    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(writeText).toHaveBeenCalledTimes(2)
  })

  test('is a no-op when navigator.clipboard is absent and resets a pending timer cleanly', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('navigator', {})
    armClear(1_000)
    resetClipboardGuardForTest()
    armClear(1_000)
    await act(() => vi.advanceTimersByTimeAsync(1_000))
    resetClipboardGuardForTest()
    expect(navigator.clipboard).toBeUndefined()
  })
})
