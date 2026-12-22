import { afterEach, describe, expect, test, vi } from 'vitest'

import { stubApi } from '../test/api.ts'
import {
  PUSH_CALL_TIMEOUT_MS,
  PUSH_SUBSCRIBE_TIMEOUT_MS,
  isInstalled,
  isInstalledAndSupported,
  isPushSupported,
  subscriptionBody,
  syncPush,
  withinTime,
} from './pushSync.ts'

const VAPID_KEY = 'B' + 'A'.repeat(86)
const OTHER_VAPID_KEY = 'B' + 'C'.repeat(86)

function keyBuffer(b64: string): ArrayBuffer {
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
  const raw = atob(padded.replace(/-/g, '+').replace(/_/g, '/'))
  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes.buffer
}

function makeSub(opts: {
  endpoint?: string
  keys?: { p256dh?: string; auth?: string } | null
  appKey?: string | null
  unsubscribe?: ReturnType<typeof vi.fn<() => Promise<boolean>>>
}) {
  const endpoint = opts.endpoint ?? 'https://web.push.apple.com/Q/abc'
  const appKey = opts.appKey === null ? null : keyBuffer(opts.appKey ?? VAPID_KEY)
  const unsubscribe = opts.unsubscribe ?? vi.fn<() => Promise<boolean>>().mockResolvedValue(true)
  return {
    endpoint,
    options: { applicationServerKey: appKey },
    unsubscribe,
    toJSON: () =>
      opts.keys === null
        ? { endpoint }
        : {
            endpoint,
            keys: opts.keys ?? { p256dh: 'B' + 'B'.repeat(86), auth: 'A'.repeat(22) },
          },
  }
}

function setupPushEnv(opts: {
  installed?: boolean
  iosStandalone?: boolean
  supported?: boolean
  serviceWorker?: boolean
  permission?: NotificationPermission
  subscription?: ReturnType<typeof makeSub> | null
  swReadyError?: Error
  swReadyHangs?: boolean
  getSubscriptionHangs?: boolean
}) {
  const {
    installed = true,
    iosStandalone = false,
    supported = true,
    serviceWorker = supported,
    permission = 'granted',
    subscription = null,
    swReadyError,
    swReadyHangs = false,
    getSubscriptionHangs = false,
  } = opts

  vi.stubGlobal(
    'matchMedia',
    vi.fn<(query: string) => { matches: boolean }>((query: string) => ({
      matches: query === '(display-mode: standalone)' ? installed : false,
    })),
  )

  const originalStandalone = Object.getOwnPropertyDescriptor(navigator, 'standalone')
  const originalSw = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker')

  Object.defineProperty(navigator, 'standalone', { configurable: true, value: iosStandalone })

  if (supported) {
    vi.stubGlobal('PushManager', function PushManager() {})
  } else {
    vi.stubGlobal('PushManager', undefined)
    delete (window as unknown as Record<string, unknown>).PushManager
  }

  if (serviceWorker) {
    const never = new Promise<never>(() => undefined)
    const ready = swReadyHangs
      ? never
      : swReadyError
        ? Promise.reject(swReadyError)
        : Promise.resolve({
            pushManager: {
              getSubscription: getSubscriptionHangs
                ? vi.fn<() => Promise<ReturnType<typeof makeSub> | null>>(() => never)
                : vi
                    .fn<() => Promise<ReturnType<typeof makeSub> | null>>()
                    .mockResolvedValue(subscription),
            },
          })
    if (swReadyError) ready.catch(() => undefined)
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { ready } })
  } else if (Object.getOwnPropertyDescriptor(navigator, 'serviceWorker')) {
    delete (navigator as unknown as Record<string, unknown>).serviceWorker
  }

  const requestPermission = vi.fn<() => Promise<NotificationPermission>>()
  vi.stubGlobal('Notification', { permission, requestPermission })

  return {
    requestPermission,
    cleanup: () => {
      if (originalStandalone) Object.defineProperty(navigator, 'standalone', originalStandalone)
      else delete (navigator as unknown as Record<string, unknown>).standalone
      if (originalSw) Object.defineProperty(navigator, 'serviceWorker', originalSw)
      else if (Object.getOwnPropertyDescriptor(navigator, 'serviceWorker')) {
        delete (navigator as unknown as Record<string, unknown>).serviceWorker
      }
    },
  }
}

let envCleanup: (() => void) | undefined

afterEach(() => {
  envCleanup?.()
  envCleanup = undefined
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('pushSync', () => {
  test('exports a 60-second subscribe timeout and keeps 10 seconds for other calls', () => {
    expect(PUSH_CALL_TIMEOUT_MS).toBe(10_000)
    expect(PUSH_SUBSCRIBE_TIMEOUT_MS).toBe(60_000)
  })

  test('isInstalled, isPushSupported and isInstalledAndSupported check standalone mode, serviceWorker and PushManager', () => {
    const off = setupPushEnv({ installed: false })
    envCleanup = off.cleanup
    expect(isInstalled()).toBe(false)
    expect(isPushSupported()).toBe(true)
    expect(isInstalledAndSupported()).toBe(false)
    off.cleanup()

    const ios = setupPushEnv({ installed: false, iosStandalone: true })
    envCleanup = ios.cleanup
    expect(isInstalled()).toBe(true)
    expect(isPushSupported()).toBe(true)
    expect(isInstalledAndSupported()).toBe(true)
    ios.cleanup()

    const noPush = setupPushEnv({ installed: true, supported: false, serviceWorker: true })
    envCleanup = noPush.cleanup
    expect(isInstalled()).toBe(true)
    expect(isPushSupported()).toBe(false)
    expect(isInstalledAndSupported()).toBe(false)
    noPush.cleanup()

    const noSw = setupPushEnv({ installed: true, supported: true, serviceWorker: false })
    envCleanup = noSw.cleanup
    expect(isInstalled()).toBe(true)
    expect(isPushSupported()).toBe(false)
    expect(isInstalledAndSupported()).toBe(false)
  })

  test('returns denied immediately when permission is denied', async () => {
    const env = setupPushEnv({ permission: 'denied' })
    envCleanup = env.cleanup
    expect(await syncPush()).toBe('denied')
    expect(env.requestPermission).not.toHaveBeenCalled()
  })

  test('returns off when no subscription exists or permission is default', async () => {
    const env = setupPushEnv({ permission: 'granted', subscription: null })
    envCleanup = env.cleanup
    expect(await syncPush()).toBe('off')
    env.cleanup()

    const def = setupPushEnv({ permission: 'default', subscription: makeSub({}) })
    envCleanup = def.cleanup
    expect(await syncPush()).toBe('off')
    expect(def.requestPermission).not.toHaveBeenCalled()
  })

  test('returns on when GET /v1/push/key fails', async () => {
    const sub = makeSub({})
    const env = setupPushEnv({ permission: 'granted', subscription: sub })
    envCleanup = env.cleanup
    stubApi(() => ({ status: 503, body: { detail: 'Mac away' } }))

    expect(await syncPush()).toBe('on')
    expect(sub.unsubscribe).not.toHaveBeenCalled()
  })

  test('re-PUTs subscription and returns on when server key matches (including PUT failure)', async () => {
    const sub = makeSub({ appKey: VAPID_KEY })
    const env = setupPushEnv({ permission: 'granted', subscription: sub })
    envCleanup = env.cleanup
    const { calls } = stubApi((call) => {
      if (call.path === '/v1/push/key') return { body: { key: VAPID_KEY } }
      if (call.path === '/v1/push/subscription' && call.method === 'PUT') return { status: 204 }
      return undefined
    })

    expect(await syncPush()).toBe('on')
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'GET /v1/push/key',
      'PUT /v1/push/subscription',
    ])

    for (const status of [502, 503, 504]) {
      stubApi((call) => {
        if (call.path === '/v1/push/key') return { body: { key: VAPID_KEY } }
        if (call.path === '/v1/push/subscription' && call.method === 'PUT') {
          return { status, body: { detail: 'Mac away' } }
        }
        return undefined
      })
      expect(await syncPush()).toBe('on')
      expect(sub.unsubscribe).not.toHaveBeenCalled()
    }
  })

  test('returns on when PUT cannot reach the Mac (status 0)', async () => {
    const sub = makeSub({ appKey: VAPID_KEY })
    const env = setupPushEnv({ permission: 'granted', subscription: sub })
    envCleanup = env.cleanup
    const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
      (input, init) => {
        const url = new URL(String(input), 'http://localhost')
        if (url.pathname === '/v1/push/key') {
          return Promise.resolve(
            new Response(JSON.stringify({ key: VAPID_KEY }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          )
        }
        if (url.pathname === '/v1/push/subscription' && init?.method === 'PUT') {
          return Promise.reject(new TypeError('Failed to fetch'))
        }
        return Promise.resolve(new Response(null, { status: 404 }))
      },
    )
    vi.stubGlobal('fetch', fetchMock)

    expect(await syncPush()).toBe('on')
    expect(sub.unsubscribe).not.toHaveBeenCalled()
  })

  test('returns off and keeps subscription when PUT requires sign-in', async () => {
    const sub = makeSub({ appKey: VAPID_KEY })
    const env = setupPushEnv({ permission: 'granted', subscription: sub })
    envCleanup = env.cleanup
    stubApi((call) => {
      if (call.path === '/v1/push/key') return { body: { key: VAPID_KEY } }
      if (call.path === '/v1/push/subscription' && call.method === 'PUT') {
        return { status: 401, body: { detail: 'Sign in to use Arca.' } }
      }
      return undefined
    })

    expect(await syncPush()).toBe('off')
    expect(sub.unsubscribe).not.toHaveBeenCalled()
  })

  test('returns off but keeps the subscription when the Mac fails for a moment, so the next open tries again', async () => {
    for (const status of [429, 500]) {
      const sub = makeSub({ appKey: VAPID_KEY })
      const env = setupPushEnv({ permission: 'granted', subscription: sub })
      envCleanup = env.cleanup
      stubApi((call) => {
        if (call.path === '/v1/push/key') return { body: { key: VAPID_KEY } }
        if (call.path === '/v1/push/subscription' && call.method === 'PUT') {
          return { status, body: { detail: 'Not now.' } }
        }
        return undefined
      })

      expect(await syncPush()).toBe('off')
      expect(sub.unsubscribe).not.toHaveBeenCalled()
      env.cleanup()
    }
  })

  test('unsubscribes and returns off when the Mac refuses the subscription', async () => {
    for (const status of [400, 401, 403, 404, 409, 422]) {
      const unsub = vi.fn<() => Promise<boolean>>().mockResolvedValue(true)
      const sub = makeSub({ appKey: VAPID_KEY, unsubscribe: unsub })
      const env = setupPushEnv({ permission: 'granted', subscription: sub })
      envCleanup = env.cleanup
      stubApi((call) => {
        if (call.path === '/v1/push/key') return { body: { key: VAPID_KEY } }
        if (call.path === '/v1/push/subscription' && call.method === 'PUT') {
          return { status, body: { detail: 'Refused.' } }
        }
        return undefined
      })

      expect(await syncPush()).toBe('off')
      expect(unsub).toHaveBeenCalledTimes(1)
      env.cleanup()
    }
  })

  test('ignores unsubscribe errors and timeout when PUT is refused', async () => {
    const failingUnsub = vi.fn<() => Promise<boolean>>().mockRejectedValue(new Error('nope'))
    const env1 = setupPushEnv({
      permission: 'granted',
      subscription: makeSub({ appKey: VAPID_KEY, unsubscribe: failingUnsub }),
    })
    envCleanup = env1.cleanup
    stubApi((call) => {
      if (call.path === '/v1/push/key') return { body: { key: VAPID_KEY } }
      if (call.path === '/v1/push/subscription' && call.method === 'PUT') {
        return { status: 422, body: { detail: 'Refused.' } }
      }
      return undefined
    })
    expect(await syncPush()).toBe('off')
    expect(failingUnsub).toHaveBeenCalledTimes(1)
    env1.cleanup()

    vi.useFakeTimers()
    const hangingUnsub = vi.fn<() => Promise<boolean>>(() => new Promise<never>(() => undefined))
    const env2 = setupPushEnv({
      permission: 'granted',
      subscription: makeSub({ appKey: VAPID_KEY, unsubscribe: hangingUnsub }),
    })
    envCleanup = env2.cleanup

    const result = syncPush()
    await vi.advanceTimersByTimeAsync(PUSH_CALL_TIMEOUT_MS)
    expect(await result).toBe('off')
    expect(hangingUnsub).toHaveBeenCalledTimes(1)
  })

  test('unsubscribes and returns off when server key differs or local key is missing', async () => {
    const subDiff = makeSub({ appKey: OTHER_VAPID_KEY })
    const env1 = setupPushEnv({ permission: 'granted', subscription: subDiff })
    envCleanup = env1.cleanup
    stubApi(() => ({ body: { key: VAPID_KEY } }))

    expect(await syncPush()).toBe('off')
    expect(subDiff.unsubscribe).toHaveBeenCalledTimes(1)
    env1.cleanup()

    const subNull = makeSub({ appKey: null })
    const env2 = setupPushEnv({ permission: 'granted', subscription: subNull })
    envCleanup = env2.cleanup
    expect(await syncPush()).toBe('off')
    expect(subNull.unsubscribe).toHaveBeenCalledTimes(1)
  })

  test('returns off when serviceWorker.ready rejects or toJSON lacks endpoint/keys', async () => {
    const env1 = setupPushEnv({ permission: 'granted', swReadyError: new Error('no sw') })
    envCleanup = env1.cleanup
    expect(await syncPush()).toBe('off')
    env1.cleanup()

    const subBad = makeSub({ keys: null })
    const env2 = setupPushEnv({ permission: 'granted', subscription: subBad })
    envCleanup = env2.cleanup
    stubApi(() => ({ body: { key: VAPID_KEY } }))
    expect(await syncPush()).toBe('off')
    expect(() => subscriptionBody(subBad as unknown as PushSubscription)).toThrow(
      'Push subscription is missing endpoint or keys.',
    )
  })

  // The iOS Simulator's push service never answers getSubscription or subscribe (checked
  // 2026-12-19 on iOS 27.3); a phone that cannot reach Apple's push service could do the same.
  test('returns off when getSubscription never answers', async () => {
    vi.useFakeTimers()
    const env = setupPushEnv({ permission: 'granted', getSubscriptionHangs: true })
    envCleanup = env.cleanup
    stubApi(() => undefined)

    const result = syncPush()
    await vi.advanceTimersByTimeAsync(PUSH_CALL_TIMEOUT_MS)
    expect(await result).toBe('off')
  })

  test('returns off when the service worker never becomes ready', async () => {
    vi.useFakeTimers()
    const env = setupPushEnv({ permission: 'granted', swReadyHangs: true })
    envCleanup = env.cleanup

    const result = syncPush()
    await vi.advanceTimersByTimeAsync(PUSH_CALL_TIMEOUT_MS)
    expect(await result).toBe('off')
  })
})

describe('withinTime', () => {
  test('passes a value or an error through and stops its timer', async () => {
    vi.useFakeTimers()
    await expect(withinTime(Promise.resolve(7))).resolves.toBe(7)
    await expect(withinTime(Promise.reject(new Error('no')))).rejects.toThrow('no')
    expect(vi.getTimerCount()).toBe(0)
  })

  test('rejects when the call does not answer in time', async () => {
    vi.useFakeTimers()
    let error: unknown
    withinTime(new Promise<number>(() => undefined), 50).catch((e: unknown) => {
      error = e
    })
    await vi.advanceTimersByTimeAsync(49)
    expect(error).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(error).toEqual(new Error('The push call did not answer in time.'))
  })
})
