// Whether the Mac can be reached, told from the phone's side. The page itself comes from the
// service worker's kept copy when the Mac is away, so the app opens either way; this finds out why
// nothing loads and says so. It asks `/healthz`, which the worker never keeps and which needs no
// session, so the answer is the real network's.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

import { STOPPED_STATUSES } from '../swPolicy.ts'

export type Reach = 'ok' | 'phone-offline' | 'mac-away' | 'app-stopped'

// A Mac asleep does not refuse the connection; it just does not answer. Four seconds is long
// enough for a slow phone connection and short enough that the line shows while the person looks.
const TIMEOUT_MS = 4000
// Re-probe the Mac while it appears unreachable and the app stays open in the foreground.
const RETRY_EVERY_MS = 30_000

export async function probeMac(fetchFn: typeof fetch, timeoutMs = TIMEOUT_MS): Promise<Reach> {
  if (navigator.onLine === false) return 'phone-offline'
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const answer = await fetchFn('/healthz', { cache: 'no-store', signal: controller.signal })
    // Only the status matters: drop the body so the connection is released at once.
    void answer.body?.cancel().catch(() => undefined)
    return STOPPED_STATUSES.has(answer.status) ? 'app-stopped' : 'ok'
  } catch {
    // A refused connection, no route to the Mac, or the timeout above: while the phone is online,
    // all three mean the Mac is not there to answer.
    return 'mac-away'
  } finally {
    clearTimeout(timer)
  }
}

export type ReachState = {
  reach: Reach
  retry(): void
  onGood(fn: () => void): () => void
}

// App provides the single reach probe; screens below it read this context instead of starting a second one.
// No default: a screen outside App would otherwise read "ok" forever and send while the Mac is away.
export const ReachContext = createContext<ReachState | null>(null)

export function useReachState(): ReachState {
  const state = useContext(ReachContext)
  if (state === null) throw new Error('useReachState needs ReachContext from App')
  return state
}

export function useReach(): ReachState {
  const [reach, setReach] = useState<Reach>('ok')
  const was = useRef<Reach>('ok')
  const round = useRef(0)
  const alive = useRef(true)
  const listeners = useRef(new Set<() => void>())

  const retry = useCallback(() => {
    const mine = ++round.current
    void probeMac((...args) => fetch(...args)).then((now) => {
      // An older answer that arrives after a newer one is dropped.
      if (!alive.current || mine !== round.current) return
      const before = was.current
      was.current = now
      setReach(now)
      if (now === 'ok' && before !== 'ok') for (const fn of [...listeners.current]) fn()
    })
  }, [])

  useEffect(() => {
    alive.current = true
    retry()
    function back(): void {
      if (document.visibilityState === 'visible') retry()
    }
    window.addEventListener('online', retry)
    window.addEventListener('offline', retry)
    document.addEventListener('visibilitychange', back)
    return () => {
      alive.current = false
      window.removeEventListener('online', retry)
      window.removeEventListener('offline', retry)
      document.removeEventListener('visibilitychange', back)
    }
  }, [retry])

  useEffect(() => {
    if (reach === 'ok') return
    let timer: ReturnType<typeof setInterval> | undefined
    const sync = (): void => {
      const visible = document.visibilityState === 'visible'
      if (visible && timer === undefined) {
        timer = setInterval(retry, RETRY_EVERY_MS)
      } else if (!visible && timer !== undefined) {
        clearInterval(timer)
        timer = undefined
      }
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => {
      document.removeEventListener('visibilitychange', sync)
      if (timer !== undefined) clearInterval(timer)
    }
  }, [reach, retry])

  const onGood = useCallback((fn: () => void) => {
    listeners.current.add(fn)
    return () => {
      listeners.current.delete(fn)
    }
  }, [])

  return useMemo(() => ({ reach, retry, onGood }), [reach, retry, onGood])
}
