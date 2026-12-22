// One person's What we have page as the API works it out, with the sentence the API gave when it
// cannot be read. A new person shows loading until their page arrives; a re-read of the same
// person keeps what is on screen until the new one comes.
import { useCallback, useEffect, useState } from 'react'

import { api, isAbort } from '../api/client.ts'
import { useReadAgainWhenBack } from '../app/reach.ts'
import type { SummaryOut } from '../api/types.ts'

export function useSummary(person: string | null): {
  summary: SummaryOut | null
  error: string | null
  reload: () => void
} {
  const [read, setRead] = useState<{ person: string; summary: SummaryOut } | null>(null)
  const [failure, setFailure] = useState<{ person: string; message: string } | null>(null)
  const [round, setRound] = useState(0)
  const reload = useCallback(() => {
    setFailure(null)
    setRound((n) => n + 1)
  }, [])
  useEffect(() => {
    if (person === null) return
    const controller = new AbortController()
    api<SummaryOut>(`/v1/people/${encodeURIComponent(person)}/what-we-have`, {
      signal: controller.signal,
    })
      .then((summary) => {
        setRead({ person, summary })
        setFailure(null)
      })
      .catch((reason: unknown) => {
        if (!isAbort(reason)) setFailure({ person, message: (reason as Error).message })
      })
    return () => controller.abort()
    // `round` only asks for another read.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [person, round])
  useReadAgainWhenBack(
    failure !== null && failure.person === person ? failure.message : null,
    reload,
  )
  return {
    summary: read !== null && read.person === person ? read.summary : null,
    error: failure !== null && failure.person === person ? failure.message : null,
    reload,
  }
}
