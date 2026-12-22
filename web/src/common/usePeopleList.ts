// The household's people in the order the API gives them, for a screen that needs the list itself
// (a row of names) and not only a name for an id. A refusal is kept, with a way to ask again.
import { useCallback, useEffect, useState } from 'react'

import { api, isAbort } from '../api/client.ts'
import { useReadAgainWhenBack } from '../app/reach.ts'
import type { PersonOut } from '../api/types.ts'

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
  useReadAgainWhenBack(error, reload)
  return { people, error, reload }
}
