// One visit: read, read again when the page is looked at again, and changed one request at a time.
// The server answers every change with the whole visit, which replaces the one on screen.
import { useCallback, useEffect, useRef, useState } from 'react'

import { api, ApiError, isAbort, SignInNeeded } from '../api/client.ts'
import type { VisitOut } from '../api/types.ts'
import { useReadAgainWhenBack } from '../app/reach.ts'
import { useWake } from '../common/useWake.ts'

const BEING_HEARD = new Set(['waiting', 'hearing', 'drafting'])
const LOOK_AGAIN_MS = 10_000

/** Reads a visit again when the person comes back to it, and by itself while it is being heard. */
export function useLookAgain(state: VisitOut['state'] | undefined, reload: () => void): void {
  useWake(reload)
  const beingHeard = state !== undefined && BEING_HEARD.has(state)
  useEffect(() => {
    if (!beingHeard) return
    const timer = setInterval(reload, LOOK_AGAIN_MS)
    return () => clearInterval(timer)
  }, [beingHeard, reload])
}

export type Change = {
  method: 'PUT' | 'POST'
  path: string // after /v1/visits/<id>
  body?: unknown
}

export function useVisit(id: string) {
  const base = `/v1/visits/${encodeURIComponent(id)}`
  const [visit, setVisit] = useState<VisitOut | null>(null)
  const [error, setError] = useState<{ words: string; gone: boolean } | null>(null)
  const [round, setRound] = useState(0)
  const [busy, setBusy] = useState<string[]>([])
  const [problems, setProblems] = useState<Record<string, string>>({})
  // Raised by every change that lands, so that a read sent before it cannot put the old one back.
  const changes = useRef(0)
  const queue = useRef<Promise<unknown>>(Promise.resolve())

  const reload = useCallback(() => setRound((n) => n + 1), [])
  useEffect(() => {
    const controller = new AbortController()
    const sent = changes.current
    api<VisitOut>(base, { signal: controller.signal })
      .then((found) => {
        if (sent !== changes.current) return
        setVisit(found)
        setError(null)
      })
      .catch((reason: unknown) => {
        if (isAbort(reason)) return
        const gone = reason instanceof ApiError && reason.status === 404
        if (gone) setVisit(null)
        setError({ words: (reason as Error).message, gone })
      })
    return () => controller.abort()
    // `round` only asks for another read.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [base, round])

  useLookAgain(visit?.state, reload)
  useReadAgainWhenBack(error?.words ?? null, reload)

  const readAgain = useCallback(async () => {
    try {
      const found = await api<VisitOut>(base)
      setVisit(found)
      setError(null)
    } catch (reason) {
      const gone = reason instanceof ApiError && reason.status === 404
      if (gone) setVisit(null)
      setError({ words: (reason as Error).message, gone })
    }
  }, [base])

  // `tag` says which part of the page is working, and where a refusal is shown. `onConflict` runs
  // when somebody else was faster, before the visit is read again.
  const send = useCallback(
    (tag: string, change: Change, onConflict?: () => void): Promise<VisitOut | null> => {
      setBusy((have) => [...have, tag])
      setProblems(({ [tag]: _old, ...rest }) => rest)
      const run = queue.current.then(async () => {
        try {
          const found = await api<VisitOut>(base + change.path, {
            method: change.method,
            ...(change.body !== undefined && { body: JSON.stringify(change.body) }),
          })
          changes.current += 1
          setVisit(found)
          return found
        } catch (reason) {
          setProblems((have) => ({ ...have, [tag]: (reason as Error).message }))
          if (reason instanceof ApiError && reason.status === 409) onConflict?.()
          // Refused, or no reply at all: the visit as the Mac has it now, before the page says
          // that anything was not saved.
          if (!(reason instanceof SignInNeeded)) await readAgain()
          return null
        } finally {
          setBusy((have) => {
            const at = have.indexOf(tag)
            return have.filter((_, i) => i !== at)
          })
        }
      })
      queue.current = run
      return run
    },
    [base, readAgain],
  )

  // What went wrong with it is over.
  const clearProblem = useCallback((tag: string) => {
    setProblems((have) => {
      const { [tag]: old, ...rest } = have
      return old === undefined ? have : rest
    })
  }, [])

  return {
    visit: visit?.id === id ? visit : null,
    error,
    reload,
    send,
    busy,
    problems,
    clearProblem,
  }
}
