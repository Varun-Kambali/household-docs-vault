// One change to the household, sent with the household password. The password is asked for with
// every change, because a new name moves every paper a person has. What was typed stays in the
// form after a refusal, which is kept here with the box it is about.
import { useCallback, useEffect, useRef, useState } from 'react'

import { api, ApiError } from '../api/client.ts'
import { useSession } from '../app/useSession.ts'
import { refreshPeople } from '../common/usePeopleList.ts'

export type Problem = { words: string; field: 'name' | 'aliases' | 'password' | null }

export type PeopleEdit = {
  busy: boolean
  // "Too many tries": the button waits out the seconds the Mac asked for.
  waiting: boolean
  problem: Problem | null
  needsPassword: boolean
  /** Sends one change. True once the Mac has made it and every screen has the new list. */
  send: (method: 'POST' | 'PATCH' | 'DELETE', path: string, body: object) => Promise<boolean>
}

function fieldOf(reason: unknown): Problem['field'] {
  if (!(reason instanceof ApiError)) return null
  if (reason.status === 403 || reason.status === 429) return 'password'
  const field = reason.body['field']
  return field === 'name' || field === 'aliases' ? field : null
}

// `onLate` hears a refusal that arrives after the form was closed.
export function usePeopleEdit(onLate: (words: string) => void): PeopleEdit {
  const { kind, passwordSet } = useSession()
  const [busy, setBusy] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  // The password was set after this page was opened: the Mac asks for it from then on.
  const [asked, setAsked] = useState(false)
  const wait = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const closed = useRef(false)
  const late = useRef(onLate)
  useEffect(() => {
    late.current = onLate
  })
  useEffect(() => {
    closed.current = false
    return () => {
      closed.current = true
      clearTimeout(wait.current)
    }
  }, [])

  const send = useCallback<PeopleEdit['send']>(async (method, path, body) => {
    setBusy(true)
    setProblem(null)
    try {
      await api(path, { method, body: JSON.stringify(body) })
      await refreshPeople()
      return true
    } catch (reason) {
      const words = (reason as Error).message
      if (closed.current) {
        late.current(words)
        return false
      }
      setProblem({ words, field: fieldOf(reason) })
      if (reason instanceof ApiError && reason.status === 403) setAsked(true)
      if (reason instanceof ApiError && reason.status === 429) {
        setWaiting(true)
        wait.current = setTimeout(() => setWaiting(false), (reason.retryAfter ?? 1) * 1000)
      }
      return false
    } finally {
      if (!closed.current) setBusy(false)
    }
  }, [])

  const needsPassword = asked || !(kind === 'mac' && !passwordSet)
  return { busy, waiting, problem, needsPassword, send }
}
