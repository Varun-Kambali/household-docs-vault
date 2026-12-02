// One read the Home screen depends on: the data when it arrives, the sentence the API gave when it
// cannot be read, and a way to ask again. A re-read keeps what is on screen until the new one
// lands, so a column does not blink empty while it reloads.
import { useCallback, useEffect, useRef, useState } from 'react'

import { isAbort } from '../api/client.ts'

export type Read<T> = {
  data: T | null
  error: string | null
  settled: boolean // read, or refused: either way it is no longer loading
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
  const [round, setRound] = useState(0)
  const loader = useRef(load)
  useEffect(() => {
    loader.current = load
  })
  const reload = useCallback(() => {
    setError(null)
    setRound((n) => n + 1)
  }, [])
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    loader
      .current(controller.signal)
      .then((found) => {
        setData(found)
        setError(null)
      })
      .catch((reason: unknown) => {
        if (!isAbort(reason)) setError((reason as Error).message)
      })
    return () => controller.abort()
    // `round` and `key` only ask for another read.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [key, round, enabled])
  return { data, error, settled: data !== null || error !== null, reload }
}
