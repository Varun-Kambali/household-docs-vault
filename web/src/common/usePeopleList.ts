// The household's people in the order the API gives them, for a screen that needs the list itself
// (a row of names) and not only a name for an id. A refusal is kept, with a way to ask again.
// Several screens hold the list at once, so after a change to the household `refreshPeople` reads
// it one time and hands the same answer to all of them: names and colours follow everywhere.
import { useCallback, useEffect, useState } from 'react'

import { api, isAbort } from '../api/client.ts'
import { useReadAgainWhenBack } from '../app/reach.ts'
import type { PersonOut } from '../api/types.ts'

const lists = new Set<(people: PersonOut[] | null) => void>()

// When it cannot be read, every screen keeps the names it has and asks for itself, so each one
// shows the refusal its own way and reads again once the Mac is back.
export async function refreshPeople(): Promise<PersonOut[] | null> {
  const people = await api<PersonOut[]>('/v1/people').catch(() => null)
  for (const show of [...lists]) show(people)
  return people
}

export function usePeopleList(): {
  people: PersonOut[] | null
  error: string | null
  reload: () => void
} {
  const [people, setPeople] = useState<PersonOut[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  const reload = useCallback(() => {
    setError(null)
    setRound((n) => n + 1)
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    api<PersonOut[]>('/v1/people', { signal: controller.signal })
      .then((found) => setPeople(found))
      .catch((reason: unknown) => {
        if (!isAbort(reason)) setError((reason as Error).message)
      })
    return () => controller.abort()
    // `round` only asks for another read.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [round])
  useEffect(() => {
    function show(found: PersonOut[] | null): void {
      if (found === null) return reload()
      setPeople(found)
      setError(null)
    }
    lists.add(show)
    return () => {
      lists.delete(show)
    }
  }, [reload])
  useReadAgainWhenBack(error, reload)
  return { people, error, reload }
}
