// Reads the device's recent papers from /v1/papers/recent and polls every 3 s while any paper
// is still reading, stopping when none is, while the page is hidden, or on unmount.
import { useCallback, useEffect, useState } from 'react'

import { api, isAbort } from '../api/client.ts'
import type { PaperOut } from '../api/types.ts'

export const POLL_MS = 3000

export function usePapers(): { recent: PaperOut[]; refresh(): void } {
  const [recent, setRecent] = useState<PaperOut[]>([])
  const [round, setRound] = useState(0)
  const refresh = useCallback(() => setRound((n) => n + 1), [])

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined

    function read(): void {
      clearTimeout(timer)
      api<PaperOut[]>('/v1/papers/recent', { signal: controller.signal })
        .then((list) => {
          setRecent(list)
          const anyReading = list.some((paper) => paper.state === 'reading')
          if (anyReading && !document.hidden) timer = setTimeout(read, POLL_MS)
        })
        .catch((error: unknown) => {
          if (isAbort(error)) return
        })
    }

    function onVisibility(): void {
      if (document.hidden) clearTimeout(timer)
      else refresh()
    }

    read()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      controller.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
    // `round` only asks for another read.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [round, refresh])

  return { recent, refresh }
}
