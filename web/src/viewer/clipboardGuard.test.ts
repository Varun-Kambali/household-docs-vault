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

  test('keeps gesture listeners when a gesture write rejects, then clears and removes all on resolve', async () => {
    vi.useFakeTimers()
    const writeText = vi
      .fn<(text: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error('NotAllowedError'))
      .mockRejectedValueOnce(new Error('StillBlocked'))
      .mockResolvedValueOnce()
    vi.stubGlobal('navigator', { clipboard: { writeText } })

    armClear(30_000)
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(writeText).toHaveBeenCalledTimes(1)

    // pointerdown does not give user activation on touch; listeners must ignore it.
    fireEvent.pointerDown(document.body)
    await act(() => Promise.resolve())
    expect(writeText).toHaveBeenCalledTimes(1)

    // First gesture rejects: listeners stay armed for the next gesture.
    fireEvent.pointerUp(document.body)
    await act(() => Promise.resolve())
    expect(writeText).toHaveBeenCalledTimes(2)

    // Second gesture resolves: writes '' and detaches all capture listeners.
    fireEvent.click(document.body)
    await act(() => Promise.resolve())
    expect(writeText).toHaveBeenCalledTimes(3)
    expect(writeText).toHaveBeenLastCalledWith('')

    fireEvent.touchEnd(document.body)
    fireEvent.keyDown(document.body, { key: 'Enter' })
    fireEvent.pointerUp(document.body)
    fireEvent.click(document.body)
    await act(() => Promise.resolve())
    expect(writeText).toHaveBeenCalledTimes(3)
  })

  test.each([
    ['pointerup', () => fireEvent.pointerUp(document.body)],
    ['touchend', () => fireEvent.touchEnd(document.body)],
    ['click', () => fireEvent.click(document.body)],
    ['keydown', () => fireEvent.keyDown(document.body, { key: 'Enter' })],
  ])('%s triggers the fallback clear after a refused timed write', async (_name, fire) => {
    vi.useFakeTimers()
    const writeText = vi
      .fn<(text: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error('NotAllowedError'))
      .mockResolvedValueOnce()
    vi.stubGlobal('navigator', { clipboard: { writeText } })

    armClear(1_000)
    await act(() => vi.advanceTimersByTimeAsync(1_000))
    expect(writeText).toHaveBeenCalledTimes(1)

    fire()
    await act(() => Promise.resolve())
    expect(writeText).toHaveBeenCalledTimes(2)
    expect(writeText).toHaveBeenLastCalledWith('')
  })

  test('handles synchronous throws and resets a pending timer cleanly when clipboard is absent', async () => {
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
    await act(() => Promise.resolve())
    expect(writeText).toHaveBeenCalledTimes(2)

    resetClipboardGuardForTest()
    vi.stubGlobal('navigator', {})
    armClear(1_000)
    resetClipboardGuardForTest()
    armClear(1_000)
    await act(() => vi.advanceTimersByTimeAsync(1_000))
    resetClipboardGuardForTest()
    expect(navigator.clipboard).toBeUndefined()
  })
})
