// The reminders and how far ahead they look. Two reads (the list and the settings) that must agree,
// so they land together. A re-read keeps the list that was on screen until the new one arrives.
// The error is the sentence the API (or the client) gave.
import { useCallback, useEffect, useState } from 'react'

import { api, isAbort } from '../api/client.ts'
import { useReadAgainWhenBack } from '../app/reach.ts'
import type { ComingUpOut, ReminderSettingsOut } from '../api/types.ts'

export type Read = { list: ComingUpOut; horizon: number }

export function useComingUp(): {
  read: Read | null
  error: string | null
  reload: () => void
  version: number
} {
  const [read, setRead] = useState<Read | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const reload = useCallback(() => setVersion((n) => n + 1), [])
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    Promise.all([
      api<ComingUpOut>('/v1/coming-up', { signal }),
      api<ReminderSettingsOut>('/v1/settings/reminders', { signal }),
    ])
      .then(([list, settings]) => {
        setRead({ list, horizon: settings.horizon_days })
        setError(null)
      })
      .catch((reason: unknown) => {
        if (!isAbort(reason)) setError((reason as Error).message)
      })
    return () => controller.abort()
    // `version` only asks for another read.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [version])
  useReadAgainWhenBack(error, reload)
  return { read, error, reload, version }
}
