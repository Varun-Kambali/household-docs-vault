// A paper read again as another kind, as the server holds it. It waits there to be confirmed, so
// closing the sheet or the app loses nothing; while the Mac is still reading it, this looks again
// every two seconds. A change that is gone (finished or given up on another phone) tells the
// viewer to read the paper again, and so does a move that was refused.
import { useCallback, useEffect, useRef, useState } from 'react'

import { api, ApiError, isAbort } from '../api/client.ts'
import type { RetypeOut } from '../api/types.ts'

const LOOK_AGAIN_MS = 2000

export type Retype = {
  /** A change is waiting on the server, even while its details are still on their way. */
  waiting: boolean
  proposal: RetypeOut | null
  error: string | null
  ask: (docType: string, password?: string) => Promise<void>
  drop: () => Promise<void>
  move: (docType: string, owner: string, fields: Record<string, string>) => Promise<void>
}

export function useRetype(id: string, changing: boolean, onGone: () => void): Retype {
  const [waiting, setWaiting] = useState(changing)
  const [proposal, setProposal] = useState<RetypeOut | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  const gone = useRef(onGone)
  useEffect(() => {
    gone.current = onGone
  })
  const base = `/v1/documents/${encodeURIComponent(id)}`

  const finish = useCallback(() => {
    setWaiting(false)
    setProposal(null)
    setError(null)
  }, [])

  useEffect(() => {
    if (!waiting) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    async function look(): Promise<void> {
      try {
        const found = await api<RetypeOut>(`${base}/retype`, { signal: controller.signal })
        if (controller.signal.aborted) return
        setProposal(found)
        setError(null)
        if (found.state !== 'reading') return
      } catch (reason) {
        if (isAbort(reason) || controller.signal.aborted) return
        if (reason instanceof ApiError && reason.status === 404) {
          finish()
          gone.current()
          return
        }
        setError((reason as Error).message)
      }
      timer = setTimeout(() => void look(), LOOK_AGAIN_MS)
    }
    void look()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
    // `round` starts over after another kind was chosen.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [waiting, round, base, finish])

  const ask = useCallback(
    async (docType: string, password?: string) => {
      const started = await api<RetypeOut>(`${base}/retype`, {
        method: 'POST',
        body: JSON.stringify({ doc_type: docType, password }),
      })
      setProposal(started)
      setError(null)
      setWaiting(true)
      setRound((n) => n + 1)
    },
    [base],
  )

  const drop = useCallback(async () => {
    await api(`${base}/retype`, { method: 'DELETE' })
    finish()
  }, [base, finish])

  const move = useCallback(
    async (docType: string, owner: string, fields: Record<string, string>) => {
      try {
        await api(`${base}/move`, {
          method: 'POST',
          body: JSON.stringify({ doc_type: docType, owner, fields }),
        })
      } catch (reason) {
        // Refused: the change or the paper is not what this screen shows any more.
        if (reason instanceof ApiError && reason.status === 409) {
          if (waiting) setRound((n) => n + 1)
          else gone.current()
        }
        throw reason
      }
      finish()
    },
    [base, finish, waiting],
  )

  return { waiting, proposal, error, ask, drop, move }
}
