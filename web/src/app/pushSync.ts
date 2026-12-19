// Push subscription helpers and on-load sync (Task 80).
import { api } from '../api/client.ts'

export function isInstalledAndSupported(): boolean {
  if (typeof window === 'undefined') return false
  const standalone =
    (window.matchMedia?.('(display-mode: standalone)')?.matches ?? false) ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  return standalone && 'serviceWorker' in navigator && 'PushManager' in window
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
    const reg = await navigator.serviceWorker.ready
    const sub = await reg.pushManager.getSubscription()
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
      } catch {
        // Ignore PUT errors on load: the Mac may be away.
      }
      return 'on'
    }
    await sub.unsubscribe().catch(() => undefined)
    return 'off'
  } catch {
    return 'off'
  }
}
