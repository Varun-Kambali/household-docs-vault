// Push subscription helpers and on-load sync (Task 80).
import { ApiError, SignInNeeded, api } from '../api/client.ts'
import { STOPPED_STATUSES } from '../swPolicy.ts'

export function isInstalled(): boolean {
  if (typeof window === 'undefined') return false
  return (
    (window.matchMedia?.('(display-mode: standalone)')?.matches ?? false) ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

export function isPushSupported(): boolean {
  if (typeof window === 'undefined') return false
  return 'serviceWorker' in navigator && 'PushManager' in window
}

export function isInstalledAndSupported(): boolean {
  return isInstalled() && isPushSupported()
}

// How long a call to the phone's push service may take. One that never answers (the iOS
// Simulator's push service never does; a phone cut off from Apple's or Google's push service
// might not either) must not leave the switch hidden or its button busy for ever.
export const PUSH_CALL_TIMEOUT_MS = 10_000

// On a fresh Chrome, the first pushManager.subscribe() took 6 to 31 seconds while the browser
// first registered with Google's push service.
export const PUSH_SUBSCRIBE_TIMEOUT_MS = 60_000

export function withinTime<T>(call: Promise<T>, ms: number = PUSH_CALL_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('The push call did not answer in time.'))
    }, ms)
    call.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error instanceof Error ? error : new Error(String(error)))
      },
    )
  })
}

export function urlBase64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded = value + '='.repeat((4 - (value.length % 4)) % 4)
  const raw = atob(padded.replace(/-/g, '+').replace(/_/g, '/'))
  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

export function subscriptionBody(sub: PushSubscription): {
  endpoint: string
  keys: { p256dh: string; auth: string }
} {
  const json = sub.toJSON()
  const endpoint = json.endpoint
  const p256dh = json.keys?.p256dh
  const auth = json.keys?.auth
  if (!endpoint || !p256dh || !auth) {
    throw new Error('Push subscription is missing endpoint or keys.')
  }
  return { endpoint, keys: { p256dh, auth } }
}

export async function syncPush(): Promise<'on' | 'off' | 'denied'> {
  const permission = typeof Notification !== 'undefined' ? Notification.permission : 'default'
  if (permission === 'denied') return 'denied'
  try {
    const reg = await withinTime(navigator.serviceWorker.ready)
    const sub = await withinTime(reg.pushManager.getSubscription())
    const latest = typeof Notification !== 'undefined' ? Notification.permission : 'default'
    if (latest === 'denied') return 'denied'
    if (sub === null || latest !== 'granted') return 'off'

    let serverKey: string
    try {
      const res = await api<{ key: string }>('/v1/push/key')
      serverKey = res.key
    } catch {
      return 'on'
    }

    const localKey = sub.options?.applicationServerKey
    if (
      localKey instanceof ArrayBuffer &&
      bytesEqual(urlBase64ToBytes(serverKey), new Uint8Array(localKey))
    ) {
      const body = subscriptionBody(sub)
      try {
        await api<void>('/v1/push/subscription', {
          method: 'PUT',
          body: JSON.stringify(body),
        })
      } catch (error) {
        if (error instanceof SignInNeeded) return 'off'
        // Ignore only an unreachable or stopped Mac on load.
        if (
          error instanceof ApiError &&
          (error.status === 0 || STOPPED_STATUSES.has(error.status))
        ) {
          return 'on'
        }
        // A refusal will not change, so start afresh. A failure of the moment (429, 500) keeps the
        // subscription, and the next open sends it again.
        const refused =
          error instanceof ApiError &&
          error.status >= 400 &&
          error.status < 500 &&
          error.status !== 429
        if (refused) await withinTime(sub.unsubscribe()).catch(() => undefined)
        return 'off'
      }
      return 'on'
    }
    await withinTime(sub.unsubscribe()).catch(() => undefined)
    return 'off'
  } catch {
    return 'off'
  }
}
