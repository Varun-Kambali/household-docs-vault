// One-shot card secret reveal state: asks the API with the typed master password, hides the
// returned values after 30 seconds or when the page is hidden (clearing them from React state),
// and delegates clipboard clearing to the shared tab-level guard so Copy survives closing/leaving.
import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

import { ApiError, api, isAbort } from '../api/client.ts'
import type { SecretOut } from '../api/types.ts'
import { isAndroid } from '../common/platform.ts'
import { armClear } from './clipboardGuard.ts'

export const REVEAL_SECONDS = 30
const REVEAL_MS = REVEAL_SECONDS * 1000

export const REVEAL_TEXT = {
  trigger: 'Show card details',
  title: 'Card details',
  secretsUsername: 'Arca secrets file',
  passwordLabel: 'Master password',
  showPassword: 'Show password',
  submit: 'Show',
  genericError: 'Something went wrong.',
  numberLabel: 'Card number',
  expiryLabel: 'Expiry',
  cvvLabel: 'CVV',
  notStored: 'Not stored',
  copy: 'Copy',
  copiedNote: `Copied. Arca clears the clipboard after ${REVEAL_SECONDS} seconds, or at your first tap in Arca after that.`,
  // An Android keyboard may keep its own history of what was copied (the Samsung one does). A page
  // can neither clear that nor mark a copy as sensitive, so the line does not promise it.
  copiedNoteAndroid:
    'Copied. Your keyboard may keep this in its clipboard history. Delete it there after you paste it.',
  copyFailed: 'Could not copy. Select the value above instead.',
  hiddenStatus: 'Card details hidden.',
  hiddenIn: (seconds: number): string =>
    `Hidden again in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.`,
} as const

export function compactCardNumber(raw: string): string {
  return raw.replace(/[\s-]+/g, '')
}

export function groupCardNumber(raw: string): string {
  return compactCardNumber(raw).replace(/(.{4})(?=.)/g, '$1 ')
}

export function useSecretReveal(docId: string, onPageHide?: () => void) {
  const [secret, setSecret] = useState<SecretOut | null>(null)
  const [secondsLeft, setSecondsLeft] = useState(0)
  const [busy, setBusy] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [statusNote, setStatusNote] = useState('')
  const [copyError, setCopyError] = useState<string | null>(null)

  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const tickTimer = useRef<ReturnType<typeof setInterval> | undefined>(undefined)
  const waitTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const abortRef = useRef<AbortController | undefined>(undefined)
  const gone = useRef(false)
  const waitingRef = useRef(false)
  const hasSecretRef = useRef(false)
  const onPageHideRef = useRef(onPageHide)

  useEffect(() => {
    waitingRef.current = waiting
  }, [waiting])

  useEffect(() => {
    hasSecretRef.current = secret !== null
  }, [secret])

  useEffect(() => {
    onPageHideRef.current = onPageHide
  }, [onPageHide])

  const stopRevealTimers = useCallback(() => {
    clearTimeout(hideTimer.current)
    hideTimer.current = undefined
    clearInterval(tickTimer.current)
    tickTimer.current = undefined
  }, [])

  const clearSecret = useCallback(() => {
    stopRevealTimers()
    hasSecretRef.current = false
    setSecret(null)
    setSecondsLeft(0)
    setCopyError(null)
  }, [stopRevealTimers])

  const reset = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = undefined
    clearSecret()
    setStatusNote('')
    setBusy(false)
    if (!waitingRef.current) setProblem(null)
  }, [clearSecret])

  useEffect(() => {
    gone.current = false
    const onHidden = () => {
      const hadInFlight = abortRef.current !== undefined
      abortRef.current?.abort()
      abortRef.current = undefined
      flushSync(() => {
        onPageHideRef.current?.()
        const hadSecret = hasSecretRef.current
        clearSecret()
        setBusy(false)
        if (hadSecret || hadInFlight) setStatusNote(REVEAL_TEXT.hiddenStatus)
      })
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') onHidden()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onHidden)
    return () => {
      gone.current = true
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', onHidden)
      abortRef.current?.abort()
      stopRevealTimers()
      clearTimeout(waitTimer.current)
    }
  }, [stopRevealTimers, clearSecret])

  const submit = useCallback(
    async (masterPassword: string): Promise<boolean> => {
      if (busy || waiting) return false
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller
      setBusy(true)
      setProblem(null)
      setStatusNote('')
      setCopyError(null)
      try {
        const got = await api<SecretOut>(`/v1/documents/${encodeURIComponent(docId)}/secret`, {
          method: 'POST',
          body: JSON.stringify({ master_password: masterPassword }),
          signal: controller.signal,
        })
        if (gone.current || abortRef.current !== controller) return false
        if (document.visibilityState === 'hidden') {
          // The answer came back while the page was put away: never show it behind the app
          // switcher. The person asks again when they come back.
          setStatusNote(REVEAL_TEXT.hiddenStatus)
          return false
        }
        stopRevealTimers()
        const expiresAt = Date.now() + REVEAL_MS
        hasSecretRef.current = true
        setSecret(got)
        setSecondsLeft(REVEAL_SECONDS)
        setStatusNote('')
        setCopyError(null)
        tickTimer.current = setInterval(() => {
          const left = Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000))
          setSecondsLeft(left)
        }, 1000)
        hideTimer.current = setTimeout(() => {
          clearSecret()
          setStatusNote(REVEAL_TEXT.hiddenStatus)
        }, REVEAL_MS)
        return true
      } catch (error) {
        if (isAbort(error) || gone.current) return false
        setProblem((error as Error).message)
        if (error instanceof ApiError && error.status === 429) {
          waitingRef.current = true
          setWaiting(true)
          clearTimeout(waitTimer.current)
          waitTimer.current = setTimeout(
            () => {
              waitingRef.current = false
              setWaiting(false)
              setProblem(null)
            },
            (error.retryAfter ?? 1) * 1000,
          )
        }
        return false
      } finally {
        if (!gone.current && abortRef.current === controller) {
          abortRef.current = undefined
          setBusy(false)
        }
      }
    },
    [busy, waiting, docId, stopRevealTimers, clearSecret],
  )

  const copyValue = useCallback(async (value: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value)
      armClear(REVEAL_MS)
      if (gone.current) return
      setStatusNote(isAndroid() ? REVEAL_TEXT.copiedNoteAndroid : REVEAL_TEXT.copiedNote)
      setCopyError(null)
    } catch {
      if (gone.current) return
      setStatusNote('')
      setCopyError(REVEAL_TEXT.copyFailed)
    }
  }, [])

  return {
    secret,
    secondsLeft,
    busy,
    waiting,
    problem,
    statusNote,
    copyError,
    submit,
    copyValue,
    reset,
  }
}
