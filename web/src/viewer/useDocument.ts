// One document's stored record (its pages, fields and where it is filed), with the sentence the
// API gave when it cannot be read.
import { useCallback, useEffect, useState } from 'react'

import { api, isAbort } from '../api/client.ts'
import type { DocumentOut } from '../api/types.ts'
import { useReadAgainWhenBack } from '../app/reach.ts'

export type Loaded =
  { state: 'loading' } | { state: 'error'; error: string } | { state: 'full'; doc: DocumentOut }

export function useDocument(id: string): { loaded: Loaded; reload: () => void } {
  const [round, setRound] = useState(0)
  // Read again in place: what is on screen stays until the new answer is here.
  const reload = useCallback(() => setRound((n) => n + 1), [])
  const [read, setRead] = useState<{ id: string; result: Loaded } | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    api<DocumentOut>(`/v1/documents/${encodeURIComponent(id)}`, { signal: controller.signal })
      .then((doc) => setRead({ id, result: { state: 'full', doc } }))
      .catch((error: unknown) => {
        if (!isAbort(error)) {
          setRead({ id, result: { state: 'error', error: (error as Error).message } })
        }
      })
    return () => controller.abort()
    // `round` only asks for another read.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [id, round])
  const loaded: Loaded = read !== null && read.id === id ? read.result : { state: 'loading' }
  useReadAgainWhenBack(loaded.state === 'error' ? loaded.error : null, reload)
  return { loaded, reload }
}
