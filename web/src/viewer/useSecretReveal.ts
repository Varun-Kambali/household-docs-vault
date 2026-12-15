// One-shot card secret reveal state: asks the API with the typed master password, hides the
// returned values after 30 seconds (clearing them from React state), and clears the clipboard
// 30 seconds after Copy while Arca stays open.
import { useCallback, useEffect, useRef, useState } from 'react'

import { ApiError, api, isAbort } from '../api/client.ts'
import type { SecretOut } from '../api/types.ts'

export const REVEAL_SECONDS = 30
const REVEAL_MS = REVEAL_SECONDS * 1000

export const REVEAL_TEXT = {
  trigger: 'Show card details',
  title: 'Card details',
  passwordLabel: 'Master password',
  showPassword: 'Show password',
  submit: 'Show',
  missingPassword: 'Type the master password.',
  genericError: 'Something went wrong.',
  numberLabel: 'Card number',
  expiryLabel: 'Expiry',
  cvvLabel: 'CVV',
  notStored: 'Not stored',
  copy: 'Copy',
  copiedNote: `Copied. The clipboard is cleared in ${REVEAL_SECONDS} seconds if Arca is still open.`,
  copyFailed: 'Could not copy. Select the value above instead.',
  hiddenIn: (seconds: number): string =>
    `Hidden again in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.`,
} as const

export function compactCardNumber(raw: string): string {
  return raw.replace(/[\s-]+/g, '')
}

export function groupCardNumber(raw: string): string {
  return compactCardNumber(raw).replace(/(.{4})(?=.)/g, '$1 ')
}

export function useSecretReveal(docId: string) {
  const [secret, setSecret] = useState<SecretOut | null>(null)
  const [secondsLeft, setSecondsLeft] = useState(0)
  const [busy, setBusy] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [copiedNote, setCopiedNote] = useState<string | null>(null)
  const [copyError, setCopyError] = useState(false)

  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const tickTimer = useRef<ReturnType<typeof setInterval> | undefined>(undefined)
  const waitTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const clipboardTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const abortRef = useRef<AbortController | undefined>(undefined)
  const gone = useRef(false)

  const stopRevealTimers = useCallback(() => {
    clearTimeout(hideTimer.current)
    hideTimer.current = undefined
    clearInterval(tickTimer.current)
    tickTimer.current = undefined
  }, [])

  const clearSecret = useCallback(() => {
    stopRevealTimers()
    setSecret(null)
    setSecondsLeft(0)
    setCopiedNote(null)
    setCopyError(false)
  }, [stopRevealTimers])

  const reset = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = undefined
    clearSecret()
    setBusy(false)
    setProblem(null)
  }, [clearSecret])

  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
      abortRef.current?.abort()
      stopRevealTimers()
      clearTimeout(waitTimer.current)
      clearTimeout(clipboardTimer.current)
    }
  }, [stopRevealTimers])

  const submit = useCallback(
    async (masterPassword: string): Promise<boolean> => {
      if (busy || waiting) return false
      if (masterPassword === '') {
        setProblem(REVEAL_TEXT.missingPassword)
        return false
      }
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller
      setBusy(true)
      setProblem(null)
      try {
        const got = await api<SecretOut>(`/v1/documents/${encodeURIComponent(docId)}/secret`, {
          method: 'POST',
          body: JSON.stringify({ master_password: masterPassword }),
          signal: controller.signal,
        })
        if (gone.current) return false
        stopRevealTimers()
        const expiresAt = Date.now() + REVEAL_MS
        setSecret(got)
        setSecondsLeft(REVEAL_SECONDS)
        setCopiedNote(null)
        setCopyError(false)
        tickTimer.current = setInterval(() => {
          const left = Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000))
          setSecondsLeft(left)
        }, 1000)
        hideTimer.current = setTimeout(() => {
          clearSecret()
        }, REVEAL_MS)
        return true
      } catch (error) {
        if (isAbort(error) || gone.current) return false
        setProblem((error as Error).message)
        if (error instanceof ApiError && error.status === 429) {
          setWaiting(true)
          clearTimeout(waitTimer.current)
          waitTimer.current = setTimeout(() => setWaiting(false), (error.retryAfter ?? 1) * 1000)
        }
        return false
      } finally {
        if (!gone.current) setBusy(false)
      }
    },
    [busy, waiting, docId, stopRevealTimers, clearSecret],
  )

  const copyValue = useCallback(async (value: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value)
      if (gone.current) return
      setCopiedNote(REVEAL_TEXT.copiedNote)
      setCopyError(false)
      clearTimeout(clipboardTimer.current)
      clipboardTimer.current = setTimeout(() => {
        clipboardTimer.current = undefined
        void navigator.clipboard.writeText('').catch(() => undefined)
      }, REVEAL_MS)
    } catch {
      if (gone.current) return
      setCopiedNote(REVEAL_TEXT.copyFailed)
      setCopyError(true)
    }
  }, [])

  return {
    secret,
    secondsLeft,
    busy,
    waiting,
    problem,
    copiedNote,
    copyError,
    submit,
    copyValue,
    reset,
  }
}
