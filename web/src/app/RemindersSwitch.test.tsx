import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { stubApi } from '../test/api.ts'
import { RemindersSwitch } from './RemindersSwitch.tsx'

const VAPID_KEY = 'B' + 'A'.repeat(86)

type SetupOpts = {
  installed?: boolean
  iosStandalone?: boolean
  supported?: boolean
  permission?: NotificationPermission
  requestResult?: NotificationPermission
  subscription?: {
    endpoint: string
    keys: { p256dh: string; auth: string }
    unsubscribe?: ReturnType<typeof vi.fn>
  } | null
  subscribeResult?: {
    endpoint: string
    keys: { p256dh: string; auth: string }
    unsubscribe?: ReturnType<typeof vi.fn>
  }
  subscribeError?: Error
}

function makeSub(data: {
  endpoint: string
  keys: { p256dh: string; auth: string }
  unsubscribe?: ReturnType<typeof vi.fn>
}) {
  return {
    endpoint: data.endpoint,
    unsubscribe: data.unsubscribe ?? vi.fn().mockResolvedValue(true),
    toJSON: () => ({ endpoint: data.endpoint, keys: data.keys }),
    getKey: () => null,
  }
}

function setupEnv(opts: SetupOpts = {}) {
  const {
    installed = true,
    iosStandalone = false,
    supported = true,
    permission = 'default',
    requestResult = 'granted',
    subscription = null,
    subscribeResult = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/tok',
      keys: { p256dh: 'B' + 'B'.repeat(86), auth: 'A'.repeat(22) },
    },
    subscribeError,
  } = opts

  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query === '(display-mode: standalone)' ? installed : false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  )

  const navProto = Object.getPrototypeOf(navigator) as object
  const originalStandalone = Object.getOwnPropertyDescriptor(navigator, 'standalone')
  const originalSw = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker')

  Object.defineProperty(navigator, 'standalone', {
    configurable: true,
    value: iosStandalone,
  })

  const getSubscription = vi.fn().mockResolvedValue(subscription ? makeSub(subscription) : null)
  const subscribe = subscribeError
    ? vi.fn().mockRejectedValue(subscribeError)
    : vi.fn().mockResolvedValue(makeSub(subscribeResult))

  if (supported) {
    vi.stubGlobal('PushManager', function PushManager() {})
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        ready: Promise.resolve({
          pushManager: { getSubscription, subscribe },
        }),
      },
    })
  } else {
    // Ensure PushManager is absent when testing unsupported browsers.
    vi.stubGlobal('PushManager', undefined)
    // Also remove from window so `'PushManager' in window` is false.
    delete (window as unknown as Record<string, unknown>).PushManager
  }

  let currentPermission: NotificationPermission = permission
  const requestPermission = vi.fn(async () => {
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
    void navProto
  }

  return { requestPermission, getSubscription, subscribe, cleanup }
}

let envCleanup: (() => void) | undefined

afterEach(() => {
  envCleanup?.()
  envCleanup = undefined
  vi.unstubAllGlobals()
})

describe('RemindersSwitch', () => {
  test('hidden when not installed or when push is not supported', () => {
    const env = setupEnv({ installed: false })
    envCleanup = env.cleanup
    const { container, unmount } = render(<RemindersSwitch />)
    expect(container).toBeEmptyDOMElement()
    expect(env.requestPermission).not.toHaveBeenCalled()
    unmount()
    env.cleanup()

    const unsupported = setupEnv({ installed: true, supported: false })
    envCleanup = unsupported.cleanup
    const res = render(<RemindersSwitch />)
    expect(res.container).toBeEmptyDOMElement()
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

    render(<RemindersSwitch />)
    const button = await screen.findByRole('button', { name: 'Turn on reminders' })
    expect(
      screen.getByText('One note a day when something is due soon. It never says what.'),
    ).toBeVisible()
    expect(env.requestPermission).not.toHaveBeenCalled()
    expect(calls).toEqual([])

    const user = userEvent.setup()
    await user.click(button)

    expect(env.requestPermission).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('Reminders are on for this phone.')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Turn off' })).toBeVisible()
    expect(env.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: expect.any(Uint8Array),
    })
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'GET /v1/push/key',
      'PUT /v1/push/subscription',
    ])
  })

  test('shows denied sentence when permission is blocked', async () => {
    const env = setupEnv({ permission: 'denied' })
    envCleanup = env.cleanup
    stubApi(() => undefined)

    render(<RemindersSwitch />)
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

    render(<RemindersSwitch />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Turn on reminders' }))
    expect(await screen.findByText('Could not turn on reminders. Try again.')).toBeVisible()
  })

  test('Turn off unsubscribes and deletes the subscription', async () => {
    const unsubscribe = vi.fn().mockResolvedValue(true)
    const env = setupEnv({
      iosStandalone: true,
      installed: false,
      permission: 'granted',
      subscription: {
        endpoint: 'https://web.push.apple.com/Q/abc',
        keys: { p256dh: 'B' + 'B'.repeat(86), auth: 'A'.repeat(22) },
        unsubscribe,
      },
    })
    envCleanup = env.cleanup
    const { calls } = stubApi((call) => {
      if (call.path === '/v1/push/subscription' && call.method === 'DELETE') {
        return { status: 204 }
      }
      return undefined
    })

    render(<RemindersSwitch />)
    expect(await screen.findByText('Reminders are on for this phone.')).toBeVisible()

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Turn off' }))

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Turn on reminders' })).toBeVisible(),
    )
    expect(unsubscribe).toHaveBeenCalledTimes(1)
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(['DELETE /v1/push/subscription'])
  })
})
