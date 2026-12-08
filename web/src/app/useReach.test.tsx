import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { useReach } from './reach.ts'

let health: () => Promise<Response>
let onLine = true

beforeEach(() => {
  onLine = true
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => onLine)
  health = async () => new Response('{}', { status: 200 })
  vi.stubGlobal(
    'fetch',
    vi.fn(() => health()),
  )
})
afterEach(() => vi.unstubAllGlobals())

async function settle(): Promise<void> {
  await act(async () => undefined)
}

describe('useReach', () => {
  test('probes at start', async () => {
    const { result } = renderHook(() => useReach())
    await settle()
    expect(result.current.reach).toBe('ok')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  test('probes again on online, on the page coming back, and on retry', async () => {
    health = async () => {
      throw new TypeError('x')
    }
    const { result } = renderHook(() => useReach())
    await settle()
    expect(result.current.reach).toBe('mac-away')
    health = async () => new Response('{}')
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })
    expect(result.current.reach).toBe('ok')
    health = async () => new Response('', { status: 503 })
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(result.current.reach).toBe('app-stopped')
    health = async () => new Response('{}')
    await act(async () => result.current.retry())
    expect(result.current.reach).toBe('ok')
  })

  test('a page that goes to the background is not probed', async () => {
    const { result } = renderHook(() => useReach())
    await settle()
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(result.current.reach).toBe('ok')
  })

  test('the phone going offline is seen at once', async () => {
    const { result } = renderHook(() => useReach())
    await settle()
    onLine = false
    await act(async () => {
      window.dispatchEvent(new Event('offline'))
    })
    expect(result.current.reach).toBe('phone-offline')
  })

  test('onGood runs when the Mac comes back, not while it stays reachable, and can be removed', async () => {
    health = async () => {
      throw new TypeError('x')
    }
    const { result } = renderHook(() => useReach())
    await settle()
    const good = vi.fn<() => void>()
    const off = result.current.onGood(good)
    health = async () => new Response('{}')
    await act(async () => result.current.retry())
    expect(good).toHaveBeenCalledTimes(1)
    await act(async () => result.current.retry())
    expect(good).toHaveBeenCalledTimes(1)
    off()
    health = async () => {
      throw new TypeError('x')
    }
    await act(async () => result.current.retry())
    health = async () => new Response('{}')
    await act(async () => result.current.retry())
    expect(good).toHaveBeenCalledTimes(1)
  })

  test('an answer that arrives after the hook is gone changes nothing', async () => {
    let release: (r: Response) => void = () => undefined
    health = () => new Promise<Response>((resolve) => (release = resolve))
    const { unmount } = renderHook(() => useReach())
    unmount()
    await act(async () => release(new Response('{}')))
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
