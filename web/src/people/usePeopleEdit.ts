// One change to the household, sent with the household password. The password is asked for with
// every change, because a new name moves every paper a person has. What was typed stays in the
// form after a refusal, which is kept here with the box it is about.
import { useCallback, useEffect, useId, useRef, useState } from 'react'

import { api, ApiError } from '../api/client.ts'
import type { PersonOut } from '../api/types.ts'
import { useSession } from '../app/useSession.ts'
import { refreshPeople } from '../common/usePeopleList.ts'

export type Problem = { words: string; field: 'name' | 'aliases' | 'password' | null }

export type PeopleEdit = {
  busy: boolean
  // "Too many tries": the button waits out the seconds the Mac asked for.
  waiting: boolean
  problem: Problem | null
  /** The id of the words of the problem, for the box they are about. */
  problemId: string
  /** The person as they are now, once a change was refused because another device made one. */
  now: PersonOut | null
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

// `onLate` hears a refusal that arrives after the form was closed, or for someone who is not in
// the household any more: their sheet goes with them.
export function usePeopleEdit(
  personId: string | null,
  onLate: (words: string) => void,
): PeopleEdit {
  const { kind, passwordSet } = useSession()
  const [busy, setBusy] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  // The password was set after this page was opened: the Mac asks for it from then on.
  const [asked, setAsked] = useState(false)
  const [now, setNow] = useState<PersonOut | null>(null)
  const problemId = useId()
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

  const send = useCallback<PeopleEdit['send']>(
    async (method, path, body) => {
      setBusy(true)
      setProblem(null)
      try {
        await api(path, { method, body: JSON.stringify(body) })
        await refreshPeople()
        return true
      } catch (reason) {
        const words = (reason as Error).message
        const status = reason instanceof ApiError ? reason.status : null
        // Another device may have made a change: every screen gets the list as it is now.
        const people = status === 404 || status === 409 ? await refreshPeople() : null
        const them = people?.find((p) => p.id === personId) ?? null
        const gone = personId !== null && people !== null && them === null
        if (closed.current || gone) {
          late.current(words)
          return false
        }
        if (reason instanceof ApiError && reason.body['changed'] === true) setNow(them)
        setProblem({ words, field: fieldOf(reason) })
        if (status === 403) setAsked(true)
        if (reason instanceof ApiError && status === 429) {
          setWaiting(true)
          wait.current = setTimeout(() => setWaiting(false), (reason.retryAfter ?? 1) * 1000)
        }
        return false
      } finally {
        if (!closed.current) setBusy(false)
      }
    },
    [personId],
  )

  const needsPassword = asked || !(kind === 'mac' && !passwordSet)
  return { busy, waiting, problem, problemId, now, needsPassword, send }
}
