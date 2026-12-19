// Opt-in switch for daily Web Push reminders on an installed phone (Task 80).
// Rendered only on a phone (the Mac's own address is refused by the server with 409), when the app
// runs installed and PushManager and a service worker are available.
import { useEffect, useRef, useState } from 'react'

import { api } from '../api/client.ts'
import { isMacHost } from './macHost.ts'
import {
  isInstalledAndSupported,
  subscriptionBody,
  syncPush,
  urlBase64ToBytes,
  withinTime,
} from './pushSync.ts'

type Phase = 'loading' | 'off' | 'on' | 'denied' | 'failed' | 'off-failed'

function initialPhase(): Phase {
  if (!isInstalledAndSupported()) return 'off'
  if (typeof Notification !== 'undefined' && Notification.permission === 'denied') return 'denied'
  return 'loading'
}

export function RemindersSwitch({ host = window.location.hostname }: { host?: string } = {}) {
  const supported = !isMacHost(host) && isInstalledAndSupported()
  const [phase, setPhase] = useState<Phase>(initialPhase)
  const [busy, setBusy] = useState(false)
  const turnOnRef = useRef<HTMLButtonElement>(null)
  const turnOffRef = useRef<HTMLButtonElement>(null)
  const deniedNoteRef = useRef<HTMLOutputElement>(null)
  const focusAfterAction = useRef(false)

  useEffect(() => {
    if (!supported) return
    if (typeof Notification !== 'undefined' && Notification.permission === 'denied') return
    let cancelled = false
    void syncPush().then((result) => {
      if (!cancelled) setPhase(result)
    })
    return () => {
      cancelled = true
    }
  }, [supported])

  useEffect(() => {
    if (!focusAfterAction.current) return
    focusAfterAction.current = false
    if (phase === 'on' || phase === 'off-failed') turnOffRef.current?.focus()
    else if (phase === 'off' || phase === 'failed') turnOnRef.current?.focus()
    else if (phase === 'denied') deniedNoteRef.current?.focus()
  }, [phase])

  if (!supported || phase === 'loading') return null

  async function turnOn(): Promise<void> {
    if (busy || typeof Notification === 'undefined') return
    setBusy(true)
    let created: PushSubscription | null = null
    try {
      const permission = await Notification.requestPermission()
      if (permission === 'denied') {
        focusAfterAction.current = true
        setPhase('denied')
        return
      }
      if (permission !== 'granted') {
        focusAfterAction.current = true
        setPhase('off')
        return
      }
      const { key } = await api<{ key: string }>('/v1/push/key')
      const reg = await withinTime(navigator.serviceWorker.ready)
      const existing = await withinTime(reg.pushManager.getSubscription())
      if (existing !== null) await withinTime(existing.unsubscribe())
      created = await withinTime(
        reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToBytes(key),
        }),
      )
      await api<void>('/v1/push/subscription', {
        method: 'PUT',
        body: JSON.stringify(subscriptionBody(created)),
      })
      focusAfterAction.current = true
      setPhase('on')
    } catch {
      if (created !== null) await withinTime(created.unsubscribe()).catch(() => undefined)
      focusAfterAction.current = true
      setPhase('failed')
    } finally {
      setBusy(false)
    }
  }

  async function turnOff(): Promise<void> {
    if (busy) return
    setBusy(true)
    try {
      try {
        const reg = await withinTime(navigator.serviceWorker.ready)
        const sub = await withinTime(reg.pushManager.getSubscription())
        if (sub !== null) await withinTime(sub.unsubscribe())
      } catch {
        focusAfterAction.current = true
        setPhase('off-failed')
        return
      }
      try {
        await api<void>('/v1/push/subscription', { method: 'DELETE' })
      } catch {
        // Unsubscribe already succeeded; the server's next send gets 404/410 and cleans up.
      }
      focusAfterAction.current = true
      setPhase('off')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="reminders-switch">
      {(phase === 'on' || phase === 'off-failed') && (
        <>
          <output className="reminders-switch-note">Reminders are on for this phone.</output>
          <button
            ref={turnOffRef}
            type="button"
            className="link-button"
            disabled={busy}
            onClick={() => void turnOff()}
          >
            Turn off
          </button>
          {phase === 'off-failed' && (
            <p className="region-error reminders-switch-error" role="alert">
              Could not turn off reminders. Try again.
            </p>
          )}
        </>
      )}
      {phase === 'denied' && (
        <output ref={deniedNoteRef} tabIndex={-1} className="reminders-switch-note">
          Reminders are blocked for Arca in this phone's settings.
        </output>
      )}
      {(phase === 'off' || phase === 'failed') && (
        <>
          <button
            ref={turnOnRef}
            type="button"
            className="b s"
            disabled={busy}
            onClick={() => void turnOn()}
          >
            Turn on reminders
          </button>
          {phase === 'off' ? (
            <output className="reminders-switch-note">
              One note a day when something is due soon. It never says what.
            </output>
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
