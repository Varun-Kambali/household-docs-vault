import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { api } from '../api/client.ts'
import { ReachContext, onMacBack, useReach, useReachState } from './reach.ts'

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

  test('re-probes every 10 s while away and visible, stops when ok, does not probe while hidden, clears on unmount', async () => {
    vi.useFakeTimers()
    try {
      let visibility: DocumentVisibilityState = 'visible'
      vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
      health = async () => {
        throw new TypeError('x')
      }

      const { result, unmount } = renderHook(() => useReach())
      await act(async () => {
        await Promise.resolve()
      })
      expect(result.current.reach).toBe('mac-away')
      expect(fetch).toHaveBeenCalledTimes(1)

      const good = vi.fn<() => void>()
      result.current.onGood(good)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(9_999)
      })
      expect(fetch).toHaveBeenCalledTimes(1)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1)
      })
      expect(fetch).toHaveBeenCalledTimes(2)

      // Hidden tab stops probing.
      visibility = 'hidden'
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'))
        await vi.advanceTimersByTimeAsync(90_000)
      })
      expect(fetch).toHaveBeenCalledTimes(2)

      // Returning visible resumes probing immediately + on a 10 s interval.
      visibility = 'visible'
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'))
      })
      expect(fetch).toHaveBeenCalledTimes(3)

      // Mac comes back on the next 10 s tick -> fires onGood and stops the interval.
      health = async () => new Response('{}')
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000)
      })
      expect(fetch).toHaveBeenCalledTimes(4)
      expect(result.current.reach).toBe('ok')
      expect(good).toHaveBeenCalledTimes(1)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(90_000)
      })
      expect(fetch).toHaveBeenCalledTimes(4)

      // Leaving mounted while away then unmounting clears the interval.
      health = async () => {
        throw new TypeError('x')
      }
      await act(async () => result.current.retry())
      expect(result.current.reach).toBe('mac-away')
      expect(fetch).toHaveBeenCalledTimes(5)
      unmount()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000)
      })
      expect(fetch).toHaveBeenCalledTimes(5)
    } finally {
      vi.useRealTimers()
    }
  })

  test('useReachState reads ReachContext and refuses to run outside a provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(() => renderHook(() => useReachState())).toThrow(
      'useReachState needs ReachContext from App',
    )
    vi.mocked(console.error).mockRestore()

    const value = {
      reach: 'mac-away' as const,
      retry: vi.fn<() => void>(),
      onGood: () => () => undefined,
    }
    const { result: provided } = renderHook(() => useReachState(), {
      wrapper: ({ children }) => (
        <ReachContext.Provider value={value}>{children}</ReachContext.Provider>
      ),
    })
    expect(provided.current).toBe(value)
  })
})

describe('a request that gets no answer (tester findings ctx-2, ctx-3, ctx-9)', () => {
  const probes = () =>
    (fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.filter(
      ([url]) => url === '/healthz',
    ).length

  test('asks the reach check at once, so the Mac-away line shows without waiting', async () => {
    const { result } = renderHook(() => useReach())
    await settle()
    expect(result.current.reach).toBe('ok')
    health = async () => {
      throw new TypeError('Failed to fetch')
    }
    await act(async () => {
      await api('/v1/board').catch(() => undefined)
    })
    await settle()
    expect(result.current.reach).toBe('mac-away')
  })

  test("a stopped app's 502 on a request shows the stopped line, not the asleep one", async () => {
    const { result } = renderHook(() => useReach())
    await settle()
    health = async () => new Response('Bad Gateway', { status: 502 })
    await act(async () => {
      await api('/v1/board').catch(() => undefined)
    })
    await settle()
    expect(result.current.reach).toBe('app-stopped')
  })

  test('a burst of failed requests asks once while a check is out', async () => {
    const { result } = renderHook(() => useReach())
    await settle()
    let answer: (r: Response) => void = () => undefined
    const calls = vi.fn<(url: string) => Promise<Response>>((url: string) =>
      url === '/healthz'
        ? new Promise<Response>((resolve) => {
            answer = resolve
          })
        : Promise.reject(new TypeError('Failed to fetch')),
    )
    vi.stubGlobal('fetch', calls)
    await act(async () => {
      await Promise.all(
        ['/v1/board', '/v1/recent', '/v1/coming-up'].map((path) =>
          api(path).catch(() => undefined),
        ),
      )
    })
    // Three requests failed; the first started one check, and the others found it out.
    expect(calls.mock.calls.filter(([url]) => url === '/healthz')).toHaveLength(1)
    await act(async () => answer(new Response('Bad Gateway', { status: 502 })))
    expect(result.current.reach).toBe('app-stopped')
  })

  test('while away, it looks again every 10 s, and tells the screens when the Mac is back', async () => {
    vi.useFakeTimers()
    try {
      const back = vi.fn<() => void>()
      const stop = onMacBack(back)
      health = async () => {
        throw new TypeError('x')
      }
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
      const { result } = renderHook(() => useReach())
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1)
      })
      expect(result.current.reach).toBe('mac-away')
      const before = probes()
      health = async () => new Response('{}')
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000)
      })
      expect(probes() - before).toBe(1)
      expect(result.current.reach).toBe('ok')
      expect(back).toHaveBeenCalledTimes(1)
      stop()
    } finally {
      vi.useRealTimers()
    }
  })
})
