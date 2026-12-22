import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { stubApi } from '../test/api.ts'
import { PUSH_CALL_TIMEOUT_MS, PUSH_SUBSCRIBE_TIMEOUT_MS } from './pushSync.ts'
import { RemindersSwitch } from './RemindersSwitch.tsx'

// The e2e suite's phone name: anything but a loopback name is a phone (macHost.ts).
const PHONE = 'phone.localhost'
const VAPID_KEY = 'B' + 'A'.repeat(86)
const OTHER_VAPID_KEY = 'B' + 'C'.repeat(86)

function keyBuffer(b64: string): ArrayBuffer {
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
  const raw = atob(padded.replace(/-/g, '+').replace(/_/g, '/'))
  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes.buffer
}

type MockSubInput = {
  endpoint: string
  keys: { p256dh: string; auth: string } | null
  applicationServerKey?: string | null
  unsubscribe?: ReturnType<typeof vi.fn<() => Promise<boolean>>>
}

type MockPushSub = {
  endpoint: string
  options: { applicationServerKey: ArrayBuffer | null }
  unsubscribe: ReturnType<typeof vi.fn<() => Promise<boolean>>>
  toJSON: () => { endpoint?: string; keys?: { p256dh?: string; auth?: string } }
}

type SetupOpts = {
  installed?: boolean
  iosStandalone?: boolean
  supported?: boolean
  serviceWorker?: boolean
  permission?: NotificationPermission
  requestResult?: NotificationPermission
  subscription?: MockSubInput | null
  subscribeResult?: MockSubInput
  subscribeError?: Error
  subscribeFn?: (options: PushSubscriptionOptionsInit) => Promise<MockPushSub>
  swReadyError?: Error
  getSubscriptionHangs?: boolean
  subscribeHangs?: boolean
}

function makeSub(data: MockSubInput): MockPushSub {
  const appKey =
    data.applicationServerKey === null ? null : keyBuffer(data.applicationServerKey ?? VAPID_KEY)
  return {
    endpoint: data.endpoint,
    options: { applicationServerKey: appKey },
    unsubscribe: data.unsubscribe ?? vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
    toJSON: () =>
      data.keys === null
        ? { endpoint: data.endpoint }
        : { endpoint: data.endpoint, keys: data.keys },
  }
}

function setupEnv(opts: SetupOpts = {}) {
  const {
    installed = true,
    iosStandalone = false,
    supported = true,
    serviceWorker = supported,
    permission = 'default',
    requestResult = 'granted',
    subscription = null,
    subscribeResult = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/tok',
      keys: { p256dh: 'B' + 'B'.repeat(86), auth: 'A'.repeat(22) },
    },
    subscribeError,
    subscribeFn,
    swReadyError,
    getSubscriptionHangs = false,
    subscribeHangs = false,
  } = opts
  const never = new Promise<never>(() => undefined)

  vi.stubGlobal(
    'matchMedia',
    vi.fn<
      (query: string) => {
        matches: boolean
        media: string
        addEventListener: ReturnType<typeof vi.fn<() => void>>
        removeEventListener: ReturnType<typeof vi.fn<() => void>>
      }
    >((query: string) => ({
      matches: query === '(display-mode: standalone)' ? installed : false,
      media: query,
      addEventListener: vi.fn<() => void>(),
      removeEventListener: vi.fn<() => void>(),
    })),
  )

  const originalStandalone = Object.getOwnPropertyDescriptor(navigator, 'standalone')
  const originalSw = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker')

  Object.defineProperty(navigator, 'standalone', {
    configurable: true,
    value: iosStandalone,
  })

  let currentSub: MockPushSub | null = subscription ? makeSub(subscription) : null
  const getSubscription = vi.fn<() => Promise<MockPushSub | null>>(() =>
    getSubscriptionHangs ? never : Promise.resolve(currentSub),
  )
  const subscribe = subscribeFn
    ? vi.fn<(options: PushSubscriptionOptionsInit) => Promise<MockPushSub>>(subscribeFn)
    : subscribeHangs
      ? vi.fn<(options: PushSubscriptionOptionsInit) => Promise<MockPushSub>>(() => never)
      : subscribeError
        ? vi
            .fn<(options: PushSubscriptionOptionsInit) => Promise<MockPushSub>>()
            .mockRejectedValue(subscribeError)
        : vi.fn<(options: PushSubscriptionOptionsInit) => Promise<MockPushSub>>(async () => {
            currentSub = makeSub(subscribeResult)
            return currentSub
          })

  if (supported) {
    vi.stubGlobal('PushManager', function PushManager() {})
  } else {
    vi.stubGlobal('PushManager', undefined)
    delete (window as unknown as Record<string, unknown>).PushManager
  }

  if (serviceWorker) {
    const ready = swReadyError
      ? Promise.reject(swReadyError)
      : Promise.resolve({
          pushManager: { getSubscription, subscribe },
        })
    if (swReadyError) ready.catch(() => undefined)
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready },
    })
  } else if (Object.getOwnPropertyDescriptor(navigator, 'serviceWorker')) {
    delete (navigator as unknown as Record<string, unknown>).serviceWorker
  }

  let currentPermission: NotificationPermission = permission
  const requestPermission = vi.fn<() => Promise<NotificationPermission>>(async () => {
    currentPermission = requestResult
    return requestResult
  })
  vi.stubGlobal('Notification', {
    get permission() {
      return currentPermission
    },
    requestPermission,
  })

  const cleanup = () => {
    if (originalStandalone) Object.defineProperty(navigator, 'standalone', originalStandalone)
    else delete (navigator as unknown as Record<string, unknown>).standalone
    if (originalSw) Object.defineProperty(navigator, 'serviceWorker', originalSw)
    else if (Object.getOwnPropertyDescriptor(navigator, 'serviceWorker')) {
      delete (navigator as unknown as Record<string, unknown>).serviceWorker
    }
  }

  return { requestPermission, getSubscription, subscribe, cleanup }
}

let envCleanup: (() => void) | undefined

afterEach(() => {
  envCleanup?.()
  envCleanup = undefined
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('RemindersSwitch', () => {
  function stubPlatform(values: {
    userAgentData?: { platform?: string }
    platform?: string
    userAgent?: string
    maxTouchPoints?: number
  }) {
    const saved = {
      userAgentData: Object.getOwnPropertyDescriptor(navigator, 'userAgentData'),
      platform: Object.getOwnPropertyDescriptor(navigator, 'platform'),
      userAgent: Object.getOwnPropertyDescriptor(navigator, 'userAgent'),
      maxTouchPoints: Object.getOwnPropertyDescriptor(navigator, 'maxTouchPoints'),
    }
    Object.defineProperty(navigator, 'userAgentData', {
      configurable: true,
      value: values.userAgentData,
    })
    Object.defineProperty(navigator, 'platform', {
      configurable: true,
      value: values.platform ?? '',
    })
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: values.userAgent ?? '',
    })
    Object.defineProperty(navigator, 'maxTouchPoints', {
      configurable: true,
      value: values.maxTouchPoints ?? 0,
    })
    return () => {
      for (const [key, desc] of Object.entries(saved)) {
        if (desc) Object.defineProperty(navigator, key, desc)
        else delete (navigator as unknown as Record<string, unknown>)[key]
      }
    }
  }

  test('hidden when not installed on another browser, shows unsupported note when installed without push', () => {
    const restorePlatform = stubPlatform({
      userAgentData: { platform: 'Windows' },
      platform: 'Win32',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
    })
    const env = setupEnv({ installed: false })
    envCleanup = () => {
      env.cleanup()
      restorePlatform()
    }
    const { container, unmount } = render(<RemindersSwitch host={PHONE} />)
    expect(container).toBeEmptyDOMElement()
    expect(env.requestPermission).not.toHaveBeenCalled()
    unmount()
    env.cleanup()

    const noPush = setupEnv({ installed: true, supported: false, serviceWorker: true })
    envCleanup = () => {
      noPush.cleanup()
      restorePlatform()
    }
    const res = render(<RemindersSwitch host={PHONE} />)
    const note = screen.getByText('This browser cannot receive reminders.')
    expect(note).toBeVisible()
    expect(note).toHaveClass('reminders-switch-note')
    expect(note.parentElement).toHaveClass('reminders-switch')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    res.unmount()
    noPush.cleanup()

    const noSw = setupEnv({ installed: true, supported: true, serviceWorker: false })
    envCleanup = () => {
      noSw.cleanup()
      restorePlatform()
    }
    render(<RemindersSwitch host={PHONE} />)
    expect(screen.getByText('This browser cannot receive reminders.')).toBeVisible()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  test('shows install guidance when not installed on Android, iPhone or iPad, and nothing on Mac or Mac host', () => {
    const androidText =
      'To get reminders on this phone, open Arca in Chrome, tap the menu, then Add to Home screen, then Install.'
    const iosText = 'To get reminders on this phone, tap Share in Safari, then Add to Home Screen.'

    const android = stubPlatform({
      userAgentData: { platform: 'Android' },
      platform: 'Linux armv8l',
      userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel 9)',
    })
    const envAndroid = setupEnv({ installed: false })
    envCleanup = () => {
      envAndroid.cleanup()
      android()
    }
    const r1 = render(<RemindersSwitch host={PHONE} />)
    const androidNote = screen.getByText(androidText)
    expect(androidNote).toBeVisible()
    expect(androidNote).toHaveClass('reminders-switch-note')
    expect(androidNote.parentElement).toHaveClass('reminders-switch')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(envAndroid.requestPermission).not.toHaveBeenCalled()
    r1.unmount()

    const rMacHost = render(<RemindersSwitch host="127.0.0.1" />)
    expect(rMacHost.container).toBeEmptyDOMElement()
    rMacHost.unmount()
    envAndroid.cleanup()
    android()

    const iphone = stubPlatform({
      platform: 'iPhone',
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
    })
    const envIphone = setupEnv({ installed: false })
    envCleanup = () => {
      envIphone.cleanup()
      iphone()
    }
    const r2 = render(<RemindersSwitch host={PHONE} />)
    const iosNote = screen.getByText(iosText)
    expect(iosNote).toBeVisible()
    expect(iosNote).toHaveClass('reminders-switch-note')
    expect(iosNote.parentElement).toHaveClass('reminders-switch')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    r2.unmount()
    envIphone.cleanup()
    iphone()

    const ipad = stubPlatform({
      platform: 'MacIntel',
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      maxTouchPoints: 5,
    })
    const envIpad = setupEnv({ installed: false })
    envCleanup = () => {
      envIpad.cleanup()
      ipad()
    }
    const r3 = render(<RemindersSwitch host={PHONE} />)
    expect(screen.getByText(iosText)).toBeVisible()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    r3.unmount()
    envIpad.cleanup()
    ipad()

    const mac = stubPlatform({
      platform: 'MacIntel',
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)',
      maxTouchPoints: 0,
    })
    const envMac = setupEnv({ installed: false })
    envCleanup = () => {
      envMac.cleanup()
      mac()
    }
    const r4 = render(<RemindersSwitch host={PHONE} />)
    expect(r4.container).toBeEmptyDOMElement()
  })

  test('hidden on the Mac, whose own address the server refuses', async () => {
    const env = setupEnv({ permission: 'default' })
    envCleanup = env.cleanup
    const { calls } = stubApi(() => undefined)
    for (const host of ['127.0.0.1', 'localhost']) {
      const { container, unmount } = render(<RemindersSwitch host={host} />)
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
      expect(container).toBeEmptyDOMElement()
      unmount()
    }
    expect(env.requestPermission).not.toHaveBeenCalled()
    expect(calls).toHaveLength(0)
    render(<RemindersSwitch host={PHONE} />)
    expect(await screen.findByRole('button', { name: 'Turn on reminders' })).toBeInTheDocument()
  })

  test('permission is asked only from the button click', async () => {
    const env = setupEnv({ permission: 'default', requestResult: 'granted' })
    envCleanup = env.cleanup
    const { calls } = stubApi((call) => {
      if (call.path === '/v1/push/key' && call.method === 'GET') {
        return { body: { key: VAPID_KEY } }
      }
      if (call.path === '/v1/push/subscription' && call.method === 'PUT') {
        return { status: 204 }
      }
      return undefined
    })

    render(<RemindersSwitch host={PHONE} />)
    const button = await screen.findByRole('button', { name: 'Turn on reminders' })
    expect(
      screen.getByText('One note a day when something is due soon. It never says what.'),
    ).toBeVisible()
    expect(env.requestPermission).not.toHaveBeenCalled()
    expect(calls).toEqual([])

    const user = userEvent.setup()
    await user.click(button)

    expect(env.requestPermission).toHaveBeenCalledTimes(1)
    const note = await screen.findByRole('status')
    expect(note).toHaveTextContent('Reminders are on for this phone.')
    const turnOffBtn = screen.getByRole('button', { name: 'Turn off' })
    expect(turnOffBtn).toBeVisible()
    expect(turnOffBtn).toHaveFocus()
    expect(env.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: expect.any(Uint8Array),
    })
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'GET /v1/push/key',
      'PUT /v1/push/subscription',
    ])

    await user.click(turnOffBtn)
    const turnOnBtn = await screen.findByRole('button', { name: 'Turn on reminders' })
    expect(turnOnBtn).toHaveFocus()
    expect(screen.getByRole('status')).toHaveTextContent(
      'One note a day when something is due soon. It never says what.',
    )
  })

  test('re-PUTs subscription on load when server key matches', async () => {
    const env = setupEnv({
      permission: 'granted',
      subscription: {
        endpoint: 'https://web.push.apple.com/Q/abc',
        keys: { p256dh: 'B' + 'B'.repeat(86), auth: 'A'.repeat(22) },
        applicationServerKey: VAPID_KEY,
      },
    })
    envCleanup = env.cleanup
    const { calls } = stubApi((call) => {
      if (call.path === '/v1/push/key' && call.method === 'GET') {
        return { body: { key: VAPID_KEY } }
      }
      if (call.path === '/v1/push/subscription' && call.method === 'PUT') {
        return { status: 204 }
      }
      return undefined
    })

    render(<RemindersSwitch host={PHONE} />)
    expect(await screen.findByText('Reminders are on for this phone.')).toBeVisible()
    expect(env.requestPermission).not.toHaveBeenCalled()
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'GET /v1/push/key',
      'PUT /v1/push/subscription',
    ])
  })

  test('unsubscribes and shows Turn on reminders when server key differs on load', async () => {
    const unsubscribe = vi.fn<() => Promise<boolean>>().mockResolvedValue(true)
    const env = setupEnv({
      permission: 'granted',
      subscription: {
        endpoint: 'https://web.push.apple.com/Q/abc',
        keys: { p256dh: 'B' + 'B'.repeat(86), auth: 'A'.repeat(22) },
        applicationServerKey: OTHER_VAPID_KEY,
        unsubscribe,
      },
    })
    envCleanup = env.cleanup
    const { calls } = stubApi((call) => {
      if (call.path === '/v1/push/key' && call.method === 'GET') {
        return { body: { key: VAPID_KEY } }
      }
      return undefined
    })

    render(<RemindersSwitch host={PHONE} />)
    expect(await screen.findByRole('button', { name: 'Turn on reminders' })).toBeVisible()
    expect(unsubscribe).toHaveBeenCalledTimes(1)
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(['GET /v1/push/key'])
  })

  test('shows Reminders are on when key fetch fails on load', async () => {
    const unsubscribe = vi.fn<() => Promise<boolean>>().mockResolvedValue(true)
    const env = setupEnv({
      permission: 'granted',
      subscription: {
        endpoint: 'https://web.push.apple.com/Q/abc',
        keys: { p256dh: 'B' + 'B'.repeat(86), auth: 'A'.repeat(22) },
        applicationServerKey: VAPID_KEY,
        unsubscribe,
      },
    })
    envCleanup = env.cleanup
    const { calls } = stubApi((call) => {
      if (call.path === '/v1/push/key' && call.method === 'GET') {
        return { status: 503, body: { detail: 'Mac away' } }
      }
      return undefined
    })

    render(<RemindersSwitch host={PHONE} />)
    expect(await screen.findByText('Reminders are on for this phone.')).toBeVisible()
    expect(unsubscribe).not.toHaveBeenCalled()
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(['GET /v1/push/key'])
  })

  test('Turn on unsubscribes stale subscription found at click time before subscribe', async () => {
    const staleUnsub = vi.fn<() => Promise<boolean>>().mockResolvedValue(true)
    const env = setupEnv({ permission: 'default', requestResult: 'granted' })
    envCleanup = env.cleanup
    // First call on load: null; second call inside turnOn: stale subscription exists.
    env.getSubscription.mockResolvedValueOnce(null).mockResolvedValueOnce(
      makeSub({
        endpoint: 'https://web.push.apple.com/Q/old',
        keys: { p256dh: 'B' + 'B'.repeat(86), auth: 'A'.repeat(22) },
        unsubscribe: staleUnsub,
      }),
    )
    stubApi((call) => {
      if (call.path === '/v1/push/key' && call.method === 'GET') {
        return { body: { key: VAPID_KEY } }
      }
      if (call.path === '/v1/push/subscription' && call.method === 'PUT') {
        return { status: 204 }
      }
      return undefined
    })

    render(<RemindersSwitch host={PHONE} />)
    const button = await screen.findByRole('button', { name: 'Turn on reminders' })
    const user = userEvent.setup()
    await user.click(button)

    expect(await screen.findByText('Reminders are on for this phone.')).toBeVisible()
    expect(staleUnsub).toHaveBeenCalledTimes(1)
    expect(staleUnsub.mock.invocationCallOrder[0]!).toBeLessThan(
      env.subscribe.mock.invocationCallOrder[0]!,
    )
  })

  test('shows denied sentence when permission is blocked', async () => {
    const env = setupEnv({ permission: 'denied' })
    envCleanup = env.cleanup
    stubApi(() => undefined)

    render(<RemindersSwitch host={PHONE} />)
    expect(
      await screen.findByText("Reminders are blocked for Arca in this phone's settings."),
    ).toBeVisible()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  test('shows failed sentence when enabling reminders fails', async () => {
    const env = setupEnv({
      permission: 'default',
      requestResult: 'granted',
      subscribeError: new Error('push failed'),
    })
    envCleanup = env.cleanup
    stubApi((call) => {
      if (call.path === '/v1/push/key' && call.method === 'GET') {
        return { body: { key: VAPID_KEY } }
      }
      return undefined
    })

    render(<RemindersSwitch host={PHONE} />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Turn on reminders' }))
    expect(await screen.findByText('Could not turn on reminders. Try again.')).toBeVisible()
  })

  test('Turn off unsubscribes and deletes the subscription', async () => {
    const unsubscribe = vi.fn<() => Promise<boolean>>().mockResolvedValue(true)
    const env = setupEnv({
      iosStandalone: true,
      installed: false,
      permission: 'granted',
      subscription: {
        endpoint: 'https://web.push.apple.com/Q/abc',
        keys: { p256dh: 'B' + 'B'.repeat(86), auth: 'A'.repeat(22) },
        applicationServerKey: VAPID_KEY,
        unsubscribe,
      },
    })
    envCleanup = env.cleanup
    const { calls } = stubApi((call) => {
      if (call.path === '/v1/push/key' && call.method === 'GET') {
        return { body: { key: VAPID_KEY } }
      }
      if (call.path === '/v1/push/subscription' && call.method === 'PUT') {
        return { status: 204 }
      }
      if (call.path === '/v1/push/subscription' && call.method === 'DELETE') {
        return { status: 204 }
      }
      return undefined
    })

    render(<RemindersSwitch host={PHONE} />)
    expect(await screen.findByText('Reminders are on for this phone.')).toBeVisible()

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Turn off' }))

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Turn on reminders' })).toBeVisible(),
    )
    expect(unsubscribe).toHaveBeenCalledTimes(1)
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'GET /v1/push/key',
      'PUT /v1/push/subscription',
      'DELETE /v1/push/subscription',
    ])
  })

  test('a blocked phone is told where to allow reminders, on Android and on an iPhone', () => {
    const cases = [
      {
        platform: {
          userAgentData: { platform: 'Android' },
          userAgent: 'Mozilla/5.0 (Linux; Android 16)',
        },
        text: 'To allow them, open Arca in Chrome, tap the menu, then Site controls, Permissions, Notifications.',
      },
      {
        platform: { platform: 'iPhone', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)' },
        text: 'To allow them, open Settings, then Notifications, then Arca.',
      },
    ]
    for (const { platform, text } of cases) {
      const restore = stubPlatform(platform)
      const env = setupEnv({ permission: 'denied' })
      envCleanup = () => {
        env.cleanup()
        restore()
      }
      const { unmount } = render(<RemindersSwitch host={PHONE} />)
      expect(screen.getByRole('status')).toHaveTextContent(
        `Reminders are blocked for Arca in this phone's settings. ${text}`,
      )
      unmount()
      env.cleanup()
      restore()
    }
  })

  test('in Brave on Android, a blocked or failed switch says to install from Chrome', async () => {
    const restore = stubPlatform({
      userAgentData: { platform: 'Android' },
      userAgent: 'Mozilla/5.0 (Linux; Android 16)',
    })
    Object.defineProperty(navigator, 'brave', { configurable: true, value: {} })
    const clean = (cleanup: () => void) => () => {
      cleanup()
      restore()
      delete (navigator as unknown as Record<string, unknown>).brave
    }
    const chrome =
      'Remove this icon, open Arca in Chrome, tap the menu, then Add to Home screen, then Install.'

    const blocked = setupEnv({ permission: 'denied' })
    envCleanup = clean(blocked.cleanup)
    const { unmount } = render(<RemindersSwitch host={PHONE} />)
    expect(screen.getByRole('status')).toHaveTextContent(
      `Reminders are blocked for Arca in Brave. ${chrome}`,
    )
    unmount()
    blocked.cleanup()

    const failed = setupEnv({ permission: 'default', subscribeError: new Error('push failed') })
    envCleanup = clean(failed.cleanup)
    stubApi((call) => (call.path === '/v1/push/key' ? { body: { key: VAPID_KEY } } : undefined))
    render(<RemindersSwitch host={PHONE} />)
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Turn on reminders' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      `Could not turn on reminders in Brave. ${chrome}`,
    )
  })

  test('Turn on when requestPermission answers denied shows blocked sentence without subscribing', async () => {
    const env = setupEnv({ permission: 'default', requestResult: 'denied' })
    envCleanup = env.cleanup
    stubApi(() => undefined)

    render(<RemindersSwitch host={PHONE} />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Turn on reminders' }))

    expect(
      await screen.findByText("Reminders are blocked for Arca in this phone's settings."),
    ).toBeVisible()
    expect(env.subscribe).not.toHaveBeenCalled()
  })

  test('Turn on when requestPermission answers default stays off without subscribing', async () => {
    const env = setupEnv({ permission: 'default', requestResult: 'default' })
    envCleanup = env.cleanup
    stubApi(() => undefined)

    render(<RemindersSwitch host={PHONE} />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Turn on reminders' }))

    expect(await screen.findByRole('button', { name: 'Turn on reminders' })).toBeVisible()
    expect(env.subscribe).not.toHaveBeenCalled()
  })

  test('Turn on unsubscribes new subscription and shows failed sentence when PUT fails', async () => {
    const createdUnsub = vi.fn<() => Promise<boolean>>().mockResolvedValue(true)
    const env = setupEnv({
      permission: 'default',
      requestResult: 'granted',
      subscribeResult: {
        endpoint: 'https://fcm.googleapis.com/fcm/send/tok',
        keys: { p256dh: 'B' + 'B'.repeat(86), auth: 'A'.repeat(22) },
        unsubscribe: createdUnsub,
      },
    })
    envCleanup = env.cleanup
    stubApi((call) => {
      if (call.path === '/v1/push/key' && call.method === 'GET') {
        return { body: { key: VAPID_KEY } }
      }
      if (call.path === '/v1/push/subscription' && call.method === 'PUT') {
        return { status: 500, body: { detail: 'Server error' } }
      }
      return undefined
    })

    render(<RemindersSwitch host={PHONE} />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Turn on reminders' }))

    expect(await screen.findByText('Could not turn on reminders. Try again.')).toBeVisible()
    expect(createdUnsub).toHaveBeenCalledTimes(1)
  })

  test('Turn off sets off without error when unsubscribe succeeds and DELETE fails', async () => {
    const unsubscribe = vi.fn<() => Promise<boolean>>().mockResolvedValue(true)
    const env = setupEnv({
      permission: 'granted',
      subscription: {
        endpoint: 'https://web.push.apple.com/Q/abc',
        keys: { p256dh: 'B' + 'B'.repeat(86), auth: 'A'.repeat(22) },
        applicationServerKey: VAPID_KEY,
        unsubscribe,
      },
    })
    envCleanup = env.cleanup
    stubApi((call) => {
      if (call.path === '/v1/push/key' && call.method === 'GET') {
        return { body: { key: VAPID_KEY } }
      }
      if (call.path === '/v1/push/subscription' && call.method === 'PUT') {
        return { status: 204 }
      }
      if (call.path === '/v1/push/subscription' && call.method === 'DELETE') {
        return { status: 500, body: { detail: 'Server error' } }
      }
      return undefined
    })

    render(<RemindersSwitch host={PHONE} />)
    expect(await screen.findByText('Reminders are on for this phone.')).toBeVisible()

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Turn off' }))
    const turnOn = await screen.findByRole('button', { name: 'Turn on reminders' })
    expect(turnOn).toBeVisible()
    expect(turnOn).toHaveFocus()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  test('Turn off stays on and shows off-failed error when unsubscribe fails', async () => {
    const unsubscribe = vi.fn<() => Promise<boolean>>().mockRejectedValue(new Error('unsub failed'))
    const env = setupEnv({
      permission: 'granted',
      subscription: {
        endpoint: 'https://web.push.apple.com/Q/abc',
        keys: { p256dh: 'B' + 'B'.repeat(86), auth: 'A'.repeat(22) },
        applicationServerKey: VAPID_KEY,
        unsubscribe,
      },
    })
    envCleanup = env.cleanup
    stubApi((call) => {
      if (call.path === '/v1/push/key' && call.method === 'GET') {
        return { body: { key: VAPID_KEY } }
      }
      if (call.path === '/v1/push/subscription' && call.method === 'PUT') {
        return { status: 204 }
      }
      return undefined
    })

    render(<RemindersSwitch host={PHONE} />)
    expect(await screen.findByText('Reminders are on for this phone.')).toBeVisible()

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Turn off' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not turn off reminders. Try again.',
    )
    expect(screen.getByRole('status')).toHaveTextContent('Reminders are on for this phone.')
    expect(screen.getByRole('button', { name: 'Turn off' })).toBeVisible()
  })

  test('on load, PUT failing while key matches still shows Reminders are on', async () => {
    const env = setupEnv({
      permission: 'granted',
      subscription: {
        endpoint: 'https://web.push.apple.com/Q/abc',
        keys: { p256dh: 'B' + 'B'.repeat(86), auth: 'A'.repeat(22) },
        applicationServerKey: VAPID_KEY,
      },
    })
    envCleanup = env.cleanup
    stubApi((call) => {
      if (call.path === '/v1/push/key' && call.method === 'GET') {
        return { body: { key: VAPID_KEY } }
      }
      if (call.path === '/v1/push/subscription' && call.method === 'PUT') {
        return { status: 503, body: { detail: 'Mac away' } }
      }
      return undefined
    })

    render(<RemindersSwitch host={PHONE} />)
    expect(await screen.findByText('Reminders are on for this phone.')).toBeVisible()
  })

  test('on load, serviceWorker.ready rejecting shows Turn on reminders', async () => {
    const env = setupEnv({
      permission: 'granted',
      swReadyError: new Error('worker failed'),
    })
    envCleanup = env.cleanup
    stubApi(() => undefined)

    render(<RemindersSwitch host={PHONE} />)
    expect(await screen.findByRole('button', { name: 'Turn on reminders' })).toBeVisible()
  })

  test('Turn on shows failed sentence when subscription toJSON has no keys', async () => {
    const createdUnsub = vi.fn<() => Promise<boolean>>().mockResolvedValue(true)
    const env = setupEnv({
      permission: 'default',
      requestResult: 'granted',
      subscribeResult: {
        endpoint: 'https://fcm.googleapis.com/fcm/send/tok',
        keys: null,
        unsubscribe: createdUnsub,
      },
    })
    envCleanup = env.cleanup
    stubApi((call) => {
      if (call.path === '/v1/push/key' && call.method === 'GET') {
        return { body: { key: VAPID_KEY } }
      }
      if (call.path === '/v1/push/subscription' && call.method === 'PUT') {
        return { status: 204 }
      }
      return undefined
    })

    render(<RemindersSwitch host={PHONE} />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Turn on reminders' }))

    expect(await screen.findByText('Could not turn on reminders. Try again.')).toBeVisible()
    expect(createdUnsub).toHaveBeenCalledTimes(1)
  })

  test('on load, subscription whose toJSON has no keys shows Turn on reminders', async () => {
    const env = setupEnv({
      permission: 'granted',
      subscription: {
        endpoint: 'https://web.push.apple.com/Q/abc',
        keys: null,
        applicationServerKey: VAPID_KEY,
      },
    })
    envCleanup = env.cleanup
    stubApi((call) => {
      if (call.path === '/v1/push/key' && call.method === 'GET') {
        return { body: { key: VAPID_KEY } }
      }
      return undefined
    })

    render(<RemindersSwitch host={PHONE} />)
    expect(await screen.findByRole('button', { name: 'Turn on reminders' })).toBeVisible()
  })

  // The iOS Simulator's push service never answers (checked 2026-12-19 on iOS 27.3).
  test('on load, a getSubscription that never answers shows Turn on reminders after the limit', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const env = setupEnv({ permission: 'default', getSubscriptionHangs: true })
    envCleanup = env.cleanup
    stubApi(() => undefined)

    render(<RemindersSwitch host={PHONE} />)
    expect(screen.queryByRole('button', { name: 'Turn on reminders' })).toBeNull()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PUSH_CALL_TIMEOUT_MS)
    })
    expect(await screen.findByRole('button', { name: 'Turn on reminders' })).toBeEnabled()
  })

  test('Turn on waits up to 60 seconds for subscribe, shows progress note, and frees the button on timeout', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const env = setupEnv({ permission: 'default', requestResult: 'granted', subscribeHangs: true })
    envCleanup = env.cleanup
    const { calls } = stubApi((call) => {
      if (call.path === '/v1/push/key' && call.method === 'GET') {
        return { body: { key: VAPID_KEY } }
      }
      return undefined
    })

    render(<RemindersSwitch host={PHONE} />)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.click(await screen.findByRole('button', { name: 'Turn on reminders' }))
    await waitFor(() => expect(env.subscribe).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('button', { name: 'Turn on reminders' })).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent(
      'If your phone asks, tap Allow. It may be waiting in the notification panel. The first time can take up to a minute.',
    )

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PUSH_CALL_TIMEOUT_MS)
    })
    expect(screen.getByRole('button', { name: 'Turn on reminders' })).toBeDisabled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PUSH_SUBSCRIBE_TIMEOUT_MS - PUSH_CALL_TIMEOUT_MS - 1_000)
    })
    expect(screen.getByRole('button', { name: 'Turn on reminders' })).toBeDisabled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not turn on reminders. Try again.',
    )
    expect(screen.getByRole('button', { name: 'Turn on reminders' })).toBeEnabled()
    expect(calls.some((c) => c.method === 'PUT')).toBe(false)
  })

  test('Turn on succeeds when subscribe takes 31 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let resolveSub!: (sub: MockPushSub) => void
    const env = setupEnv({
      permission: 'default',
      requestResult: 'granted',
      subscribeFn: () =>
        new Promise<MockPushSub>((resolve) => {
          resolveSub = resolve
        }),
    })
    envCleanup = env.cleanup
    stubApi((call) => {
      if (call.path === '/v1/push/key' && call.method === 'GET') {
        return { body: { key: VAPID_KEY } }
      }
      if (call.path === '/v1/push/subscription' && call.method === 'PUT') {
        return { status: 204 }
      }
      return undefined
    })

    render(<RemindersSwitch host={PHONE} />)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.click(await screen.findByRole('button', { name: 'Turn on reminders' }))
    await waitFor(() => expect(env.subscribe).toHaveBeenCalledTimes(1))

    await act(async () => {
      await vi.advanceTimersByTimeAsync(31_000)
    })
    expect(screen.getByRole('button', { name: 'Turn on reminders' })).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent(
      'If your phone asks, tap Allow. It may be waiting in the notification panel. The first time can take up to a minute.',
    )

    await act(async () => {
      resolveSub(
        makeSub({
          endpoint: 'https://fcm.googleapis.com/fcm/send/tok',
          keys: { p256dh: 'B' + 'B'.repeat(86), auth: 'A'.repeat(22) },
        }),
      )
    })
    expect(await screen.findByText('Reminders are on for this phone.')).toBeVisible()
  })

  test('retrying Turn on after failure replaces the error with the progress note while busy', async () => {
    let resolveSub!: (sub: MockPushSub) => void
    const env = setupEnv({
      permission: 'default',
      requestResult: 'granted',
      subscribeFn: () =>
        new Promise<MockPushSub>((resolve) => {
          resolveSub = resolve
        }),
    })
    envCleanup = env.cleanup
    env.subscribe.mockRejectedValueOnce(new Error('first failed'))
    stubApi((call) => {
      if (call.path === '/v1/push/key' && call.method === 'GET') {
        return { body: { key: VAPID_KEY } }
      }
      if (call.path === '/v1/push/subscription' && call.method === 'PUT') {
        return { status: 204 }
      }
      return undefined
    })

    render(<RemindersSwitch host={PHONE} />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Turn on reminders' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not turn on reminders. Try again.',
    )

    await user.click(screen.getByRole('button', { name: 'Turn on reminders' }))
    await waitFor(() => expect(env.subscribe).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(
      'If your phone asks, tap Allow. It may be waiting in the notification panel. The first time can take up to a minute.',
    )

    await act(async () => {
      resolveSub(
        makeSub({
          endpoint: 'https://fcm.googleapis.com/fcm/send/tok',
          keys: { p256dh: 'B' + 'B'.repeat(86), auth: 'A'.repeat(22) },
        }),
      )
    })
    expect(await screen.findByText('Reminders are on for this phone.')).toBeVisible()
  })
})
