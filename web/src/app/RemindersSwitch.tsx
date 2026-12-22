// Opt-in switch for daily Web Push reminders on an installed phone (Task 80).
// Hidden on the Mac's own address (the server refuses it with 409). On a phone browser that is not
// installed, or an installed browser without push support, it shows a short note with no button.
import { useEffect, useRef, useState } from 'react'

import { api } from '../api/client.ts'
import { isAndroid, isBraveOnAndroid, isIOS } from '../common/platform.ts'
import { isMacHost } from './macHost.ts'
import {
  PUSH_SUBSCRIBE_TIMEOUT_MS,
  isInstalled,
  isInstalledAndSupported,
  isPushSupported,
  subscriptionBody,
  syncPush,
  urlBase64ToBytes,
  withinTime,
} from './pushSync.ts'

const INSTALL_FROM_CHROME =
  'Remove this icon, open Arca in Chrome, tap the menu, then Add to Home screen, then Install.'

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

  if (isMacHost(host)) return null
  if (!isInstalled()) {
    const hint = isAndroid()
      ? 'To get reminders on this phone, open Arca in Chrome, tap the menu, then Add to Home screen, then Install.'
      : isIOS()
        ? 'To get reminders on this phone, tap Share in Safari, then Add to Home Screen.'
        : null
    if (hint === null) return null
    return (
      <div className="reminders-switch">
        <p className="reminders-switch-note">{hint}</p>
      </div>
    )
  }
  if (!isPushSupported()) {
    return (
      <div className="reminders-switch">
        <p className="reminders-switch-note">This browser cannot receive reminders.</p>
      </div>
    )
  }
  if (phase === 'loading') return null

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
        PUSH_SUBSCRIBE_TIMEOUT_MS,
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
          {isBraveOnAndroid() ? (
            `Reminders are blocked for Arca in Brave. ${INSTALL_FROM_CHROME}`
          ) : (
            <>
              Reminders are blocked for Arca in this phone's settings.
              {isAndroid() &&
                ' To allow them, open Arca in Chrome, tap the menu, then Site controls, Permissions, Notifications.'}
              {isIOS() && ' To allow them, open Settings, then Notifications, then Arca.'}
            </>
          )}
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
          {busy ? (
            <output className="reminders-switch-note">
              If your phone asks, tap Allow. It may be waiting in the notification panel. The first
              time can take up to a minute.
            </output>
          ) : phase === 'off' ? (
            <output className="reminders-switch-note">
              One note a day when something is due soon. It never says what.
            </output>
          ) : (
            <p className="region-error reminders-switch-error" role="alert">
              {isBraveOnAndroid()
                ? `Could not turn on reminders in Brave. ${INSTALL_FROM_CHROME}`
                : 'Could not turn on reminders. Try again.'}
            </p>
          )}
        </>
      )}
    </div>
  )
}
