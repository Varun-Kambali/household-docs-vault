// One read the Home screen depends on: the data when it arrives, the sentence the API gave when it
// cannot be read, and a way to ask again. A re-read keeps what is on screen (the data, and an
// error until the new answer replaces it), so a column does not blink empty and a Try again button
// stays where it is while it works. `settled` turns true once, with the first answer or refusal.
import { useCallback, useEffect, useRef, useState } from 'react'

import { isAbort } from '../api/client.ts'
import { useReadAgainWhenBack } from '../app/reach.ts'

export type Read<T> = {
  data: T | null
  error: string | null
  settled: boolean
  loading: boolean // a re-read is on its way
  reload: () => void
}

// `key` changes when the read asks for something else; `enabled` false waits.
export function useRead<T>(
  load: (signal: AbortSignal) => Promise<T>,
  key: string,
  enabled = true,
): Read<T> {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [settled, setSettled] = useState(false)
  const [round, setRound] = useState(0)
  const [answered, setAnswered] = useState(0) // the round whose answer last arrived
  const loader = useRef(load)
  useEffect(() => {
    loader.current = load
  })
  const reload = useCallback(() => setRound((n) => n + 1), [])
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    loader
      .current(controller.signal)
      .then((found) => {
        setData(found)
        setError(null)
        setSettled(true)
        setAnswered(round)
      })
      .catch((reason: unknown) => {
        if (isAbort(reason)) return
        setError((reason as Error).message)
        setSettled(true)
        setAnswered(round)
      })
    return () => controller.abort()
    // `round` and `key` only ask for another read.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [key, round, enabled])
  useReadAgainWhenBack(error, reload)
  return { data, error, settled, loading: settled && answered !== round, reload }
}
