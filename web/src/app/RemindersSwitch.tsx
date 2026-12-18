// Opt-in switch for daily Web Push reminders on an installed phone (Task 80).
// Rendered only when installed (standalone) and PushManager + serviceWorker are available.
import { useEffect, useState } from 'react'

import { api } from '../api/client.ts'

type Phase = 'loading' | 'off' | 'on' | 'denied' | 'failed'

function isInstalledAndSupported(): boolean {
  if (typeof window === 'undefined') return false
  const standalone =
    (window.matchMedia?.('(display-mode: standalone)')?.matches ?? false) ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  return standalone && 'serviceWorker' in navigator && 'PushManager' in window
}

function urlBase64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded = value + '='.repeat((4 - (value.length % 4)) % 4)
  const raw = atob(padded.replace(/-/g, '+').replace(/_/g, '/'))
  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

function bytesToUrlBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function subscriptionBody(sub: PushSubscription): {
  endpoint: string
  keys: { p256dh: string; auth: string }
} {
  const json = sub.toJSON()
  const p256dhBuf = json.keys?.p256dh ? null : sub.getKey('p256dh')
  const authBuf = json.keys?.auth ? null : sub.getKey('auth')
  const p256dh = json.keys?.p256dh ?? (p256dhBuf ? bytesToUrlBase64(p256dhBuf) : '')
  const auth = json.keys?.auth ?? (authBuf ? bytesToUrlBase64(authBuf) : '')
  return { endpoint: json.endpoint ?? sub.endpoint, keys: { p256dh, auth } }
}

function initialPhase(): Phase {
  if (!isInstalledAndSupported()) return 'off'
  if (typeof Notification !== 'undefined' && Notification.permission === 'denied') return 'denied'
  return 'loading'
}

export function RemindersSwitch() {
  const supported = isInstalledAndSupported()
  const [phase, setPhase] = useState<Phase>(initialPhase)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!supported) return
    if (typeof Notification !== 'undefined' && Notification.permission === 'denied') return
    let cancelled = false
    async function sync(): Promise<void> {
      try {
        const reg = await navigator.serviceWorker.ready
        const sub = await reg.pushManager.getSubscription()
        if (cancelled) return
        const latest = typeof Notification !== 'undefined' ? Notification.permission : 'default'
        if (latest === 'denied') {
          setPhase('denied')
          return
        }
        if (sub === null || latest !== 'granted') {
          setPhase('off')
          return
        }
        let serverKey: string
        try {
          const res = await api<{ key: string }>('/v1/push/key')
          serverKey = res.key
        } catch {
          if (!cancelled) setPhase('on')
          return
        }
        if (cancelled) return
        const localKey = sub.options?.applicationServerKey
        if (
          localKey instanceof ArrayBuffer &&
          bytesEqual(urlBase64ToBytes(serverKey), new Uint8Array(localKey))
        ) {
          try {
            await api<void>('/v1/push/subscription', {
              method: 'PUT',
              body: JSON.stringify(subscriptionBody(sub)),
            })
          } catch {
            // Ignore PUT errors on load: the Mac may be away.
          }
          if (!cancelled) setPhase('on')
        } else {
          await sub.unsubscribe().catch(() => undefined)
          if (!cancelled) setPhase('off')
        }
      } catch {
        if (!cancelled) setPhase('off')
      }
    }
    void sync()
    return () => {
      cancelled = true
    }
  }, [supported])

  if (!supported || phase === 'loading') return null

  async function turnOn(): Promise<void> {
    if (busy || typeof Notification === 'undefined') return
    setBusy(true)
    let created: PushSubscription | null = null
    try {
      const permission = await Notification.requestPermission()
      if (permission === 'denied') {
        setPhase('denied')
        return
      }
      if (permission !== 'granted') {
        setPhase('off')
        return
      }
      const { key } = await api<{ key: string }>('/v1/push/key')
      const reg = await navigator.serviceWorker.ready
      const existing = await reg.pushManager.getSubscription()
      if (existing !== null) await existing.unsubscribe()
      created = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToBytes(key),
      })
      await api<void>('/v1/push/subscription', {
        method: 'PUT',
        body: JSON.stringify(subscriptionBody(created)),
      })
      setPhase('on')
    } catch {
      if (created !== null) await created.unsubscribe().catch(() => undefined)
      setPhase('failed')
    } finally {
      setBusy(false)
    }
  }

  async function turnOff(): Promise<void> {
    if (busy) return
    setBusy(true)
    try {
      const reg = await navigator.serviceWorker.ready
      const sub = await reg.pushManager.getSubscription()
      if (sub !== null) await sub.unsubscribe()
      await api<void>('/v1/push/subscription', { method: 'DELETE' })
      setPhase('off')
    } catch {
      setPhase('failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="reminders-switch">
      {phase === 'on' && (
        <>
          <p className="reminders-switch-note">Reminders are on for this phone.</p>
          <button
            type="button"
            className="link-button"
            disabled={busy}
            onClick={() => void turnOff()}
          >
            Turn off
          </button>
        </>
      )}
      {phase === 'denied' && (
        <p className="reminders-switch-note">
          Reminders are blocked for Arca in this phone's settings.
        </p>
      )}
      {(phase === 'off' || phase === 'failed') && (
        <>
          <button type="button" className="b s" disabled={busy} onClick={() => void turnOn()}>
            Turn on reminders
          </button>
          {phase === 'off' ? (
            <p className="reminders-switch-note">
              One note a day when something is due soon. It never says what.
            </p>
          ) : (
            <p className="region-error reminders-switch-error" role="alert">
              Could not turn on reminders. Try again.
            </p>
          )}
        </>
      )}
    </div>
  )
}
