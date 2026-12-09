// Reads the device's recent papers from /v1/papers/recent with honest loading/error/ready
// states, keeps the last list shown on error, and polls every 3 s while any paper is reading.
import { useCallback, useEffect, useRef, useState } from 'react'

import { api, isAbort } from '../api/client.ts'
import type { PaperOut } from '../api/types.ts'
import { onPapersSent } from './sender.ts'

export const POLL_MS = 3000

export type PapersState = 'loading' | 'error' | 'ready'

export function usePapers(): {
  recent: PaperOut[]
  state: PapersState
  error: string | null
  refresh(): void
} {
  const [recent, setRecent] = useState<PaperOut[]>([])
  const [state, setState] = useState<PapersState>('loading')
  const [error, setError] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  const lastList = useRef<PaperOut[]>([])
  const refresh = useCallback(() => setRound((n) => n + 1), [])

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined

    function read(): void {
      clearTimeout(timer)
      api<PaperOut[]>('/v1/papers/recent', { signal: controller.signal })
        .then((list) => {
          lastList.current = list
          setRecent(list)
          setState('ready')
          setError(null)
          if (list.some((paper) => paper.state === 'reading') && !document.hidden) {
            timer = setTimeout(read, POLL_MS)
          }
        })
        .catch((reason: unknown) => {
          if (isAbort(reason)) return
          setError((reason as Error).message)
          setState('error')
          if (lastList.current.some((paper) => paper.state === 'reading') && !document.hidden) {
            timer = setTimeout(read, POLL_MS)
          }
        })
    }

    function onVisibility(): void {
      if (document.hidden) clearTimeout(timer)
      else refresh()
    }

    read()
    document.addEventListener('visibilitychange', onVisibility)
    const unsubSent = onPapersSent(refresh)
    return () => {
      controller.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      unsubSent()
    }
    // `round` only asks for another read.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [round, refresh])

  return { recent, state, error, refresh }
}
