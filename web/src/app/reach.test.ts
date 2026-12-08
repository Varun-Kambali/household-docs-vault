import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { probeMac } from './reach.ts'

function online(value: boolean): void {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(value)
}
const answer = (status: number) =>
  vi.fn<() => Promise<Response>>(async () => new Response('', { status }))

beforeEach(() => online(true))
afterEach(() => vi.useRealTimers())

describe('probeMac', () => {
  test('a phone with no network is phone-offline, and nothing is asked', async () => {
    online(false)
    const fetchFn = answer(200)
    expect(await probeMac(fetchFn as unknown as typeof fetch)).toBe('phone-offline')
    expect(fetchFn).not.toHaveBeenCalled()
  })

  test('a healthy answer is ok, and it asks /healthz without the cache', async () => {
    const fetchFn = answer(200)
    expect(await probeMac(fetchFn as unknown as typeof fetch)).toBe('ok')
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/healthz')
    expect(init.cache).toBe('no-store')
  })

  test('the answer body is dropped, so the connection is released', async () => {
    const response = new Response('{}')
    const cancel = vi.spyOn(response.body!, 'cancel')
    await probeMac((async () => response) as unknown as typeof fetch)
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  test.each([502, 503, 504])('HTTP %i is app-stopped', async (status) => {
    expect(await probeMac(answer(status) as unknown as typeof fetch)).toBe('app-stopped')
  })

  test('a network error while online is mac-away', async () => {
    const fetchFn = vi.fn<() => Promise<Response>>(async () => {
      throw new TypeError('Failed to fetch')
    })
    expect(await probeMac(fetchFn as unknown as typeof fetch)).toBe('mac-away')
  })

  test('a 4 s timeout counts as mac-away', async () => {
    vi.useFakeTimers()
    const fetchFn = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('x', 'AbortError')))
        }),
    )
    const pending = probeMac(fetchFn as unknown as typeof fetch)
    await vi.advanceTimersByTimeAsync(3999)
    let settled = false
    void pending.then(() => (settled = true))
    await Promise.resolve()
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(2)
    expect(await pending).toBe('mac-away')
  })
})
