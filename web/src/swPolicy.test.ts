import { afterEach, describe, expect, test, vi } from 'vitest'

import {
  OPEN_COMING_UP,
  STOPPED_STATUSES,
  isApiPath,
  openComingUp,
  pageAnswer,
  planFor,
  type PushClients,
} from './swPolicy.ts'

const ORIGIN = 'https://mac.example.ts.net'
const req = (path: string, extra: Partial<Parameters<typeof planFor>[0]> = {}) =>
  planFor({ url: ORIGIN + path, method: 'GET', mode: 'cors', origin: ORIGIN, ...extra })

describe('the service worker plan', () => {
  test('the API, calendar feeds and the health check are never touched', () => {
    for (const path of [
      '/v1/activity',
      '/v1/session',
      '/v1/items/3/pages/0.png',
      '/cal/token.ics',
      '/cal',
      '/healthz',
    ])
      expect(req(path)).toBe('network')
    expect(isApiPath('/v1')).toBe(true)
    expect(isApiPath('/v1x')).toBe(false)
    expect(isApiPath('/cal/token.ics')).toBe(true)
    expect(isApiPath('/cal')).toBe(true)
    expect(isApiPath('/calendar')).toBe(false)
  })

  test('a page navigation gets the shell, from the network first', () => {
    expect(req('/doc/12', { mode: 'navigate' })).toBe('shell')
    expect(req('/', { mode: 'navigate' })).toBe('shell')
  })

  test('a navigation to an API or calendar path is still the network', () => {
    expect(req('/v1/anything', { mode: 'navigate' })).toBe('network')
    expect(req('/cal/token.ics', { mode: 'navigate' })).toBe('network')
  })

  test('files of the build are served from the cache first', () => {
    expect(req('/assets/app-abc.js')).toBe('asset')
    expect(req('/icons/icon-192.png')).toBe('asset')
    expect(req('/favicon.svg')).toBe('asset')
  })

  test('a paper shared from another app is taken by the worker, and no other post is', () => {
    expect(req('/share', { method: 'POST', mode: 'navigate' })).toBe('share')
    expect(req('/share', { method: 'POST' })).toBe('network')
    expect(req('/share/more', { method: 'POST', mode: 'navigate' })).toBe('network')
    expect(req('/share', { mode: 'navigate' })).toBe('shell')
    expect(
      planFor({
        url: 'https://other.example/share',
        method: 'POST',
        mode: 'navigate',
        origin: ORIGIN,
      }),
    ).toBe('network')
  })

  test('writes and other origins are not ours', () => {
    expect(req('/assets/app-abc.js', { method: 'POST' })).toBe('network')
    expect(
      planFor({ url: 'https://other.example/x.js', method: 'GET', mode: 'cors', origin: ORIGIN }),
    ).toBe('network')
  })

  test('the service worker file and the manifest are always fetched fresh', () => {
    expect(req('/sw.js')).toBe('network')
    expect(req('/manifest.webmanifest')).toBe('network')
  })
})

describe('what a page load shows when the Mac answers', () => {
  test('serve answering 502, 503 or 504 means Arca is stopped: the kept page wins when there is one', () => {
    for (const status of [502, 503, 504]) {
      expect(STOPPED_STATUSES.has(status)).toBe(true)
      expect(pageAnswer(status, true)).toBe('kept')
      // No kept copy yet (a first visit): the answer itself is all there is.
      expect(pageAnswer(status, false)).toBe('network')
    }
  })

  test('every other answer is the page from the Mac, kept copy or not', () => {
    for (const status of [200, 304, 401, 404, 500])
      for (const has of [true, false]) expect(pageAnswer(status, has)).toBe('network')
  })
})

describe('openComingUp', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const isApp = async (id: string): Promise<boolean> => id === 'app'
  const windowNamed = (id: string) => ({
    id,
    url: `${ORIGIN}/`,
    focus: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    navigate: vi.fn<(url: string) => Promise<void>>().mockResolvedValue(undefined),
  })

  test('leaves a browser tab alone and opens the installed app instead', async () => {
    const tab = windowNamed('tab')
    const openWindow = vi.fn<(url: string) => Promise<void>>().mockResolvedValue(undefined)

    await openComingUp({ matchAll: async () => [tab], openWindow }, ORIGIN, isApp)
    expect(tab.focus).not.toHaveBeenCalled()
    expect(tab.navigate).not.toHaveBeenCalled()
    expect(openWindow).toHaveBeenCalledWith('/coming-up')
  })

  test('picks the installed app when a browser tab was used more recently', async () => {
    const tab = windowNamed('tab')
    const app = windowNamed('app')
    const openWindow = vi.fn<(url: string) => Promise<void>>().mockResolvedValue(undefined)

    await openComingUp({ matchAll: async () => [tab, app], openWindow }, ORIGIN, isApp)
    expect(app.focus).toHaveBeenCalledTimes(1)
    expect(app.navigate).toHaveBeenCalledWith(`${ORIGIN}/coming-up`)
    expect(tab.focus).not.toHaveBeenCalled()
    expect(openWindow).not.toHaveBeenCalled()
  })

  test('focuses an open window and posts open-coming-up without navigating when it replies', async () => {
    const focus = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
    const navigate = vi.fn<(url: string) => Promise<void>>().mockResolvedValue(undefined)
    const openWindow = vi.fn<(url: string) => Promise<void>>().mockResolvedValue(undefined)
    const postMessage = vi.fn<(message: unknown, transfer?: Transferable[]) => void>(
      (message: unknown, transfer?: Transferable[]) => {
        expect(message).toEqual({ type: OPEN_COMING_UP })
        const port = transfer?.[0] as MessagePort | undefined
        port?.postMessage({ ok: true })
      },
    )
    const clients: PushClients = {
      matchAll: async () => [{ id: 'app', url: `${ORIGIN}/add`, focus, navigate, postMessage }],
      openWindow,
    }

    await openComingUp(clients, ORIGIN, isApp)
    expect(focus).toHaveBeenCalledTimes(1)
    expect(postMessage).toHaveBeenCalledTimes(1)
    expect(navigate).not.toHaveBeenCalled()
    expect(openWindow).not.toHaveBeenCalled()
  })

  test('falls back to navigate when the window does not answer within 1000 ms', async () => {
    vi.useFakeTimers()
    const focus = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
    const navigate = vi.fn<(url: string) => Promise<void>>().mockResolvedValue(undefined)
    const openWindow = vi.fn<(url: string) => Promise<void>>().mockResolvedValue(undefined)
    const postMessage = vi.fn<(message: unknown, transfer?: Transferable[]) => void>()
    const clients: PushClients = {
      matchAll: async () => [{ id: 'app', url: `${ORIGIN}/add`, focus, navigate, postMessage }],
      openWindow,
    }

    const run = openComingUp(clients, ORIGIN, isApp)
    await vi.advanceTimersByTimeAsync(999)
    expect(navigate).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await run
    expect(navigate).toHaveBeenCalledWith(`${ORIGIN}/coming-up`)
    expect(openWindow).not.toHaveBeenCalled()
  })

  test('falls back to openWindow when navigate fails', async () => {
    const focus = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
    const navigate = vi.fn<(url: string) => Promise<void>>().mockRejectedValue(new Error('gone'))
    const openWindow = vi.fn<(url: string) => Promise<void>>().mockResolvedValue(undefined)
    const clients: PushClients = {
      matchAll: async () => [{ id: 'app', url: `${ORIGIN}/add`, focus, navigate }],
      openWindow,
    }

    await openComingUp(clients, ORIGIN, isApp)
    expect(navigate).toHaveBeenCalledWith(`${ORIGIN}/coming-up`)
    expect(openWindow).toHaveBeenCalledWith('/coming-up')
  })
})
