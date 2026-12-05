// How many reminders have come due today, for the number beside Coming up in the sidebar: the
// API's count_due_now, so the sidebar and the screen's own list cannot disagree. It is null until
// it is known, and null again if it cannot be read: no number is better than a wrong one. It is
// read on start, when the tab comes back to the front, and just after local midnight (a day's
// count is no use the next morning); the Coming up screen calls refresh() after anything that
// changes it.
import { useCallback, useEffect, useState } from 'react'

import { api, isAbort } from '../api/client.ts'
import { useWake } from '../common/useWake.ts'
import type { ComingUpOut } from '../api/types.ts'

export type Due = { count: number | null; refresh: () => void }

export function useComingCount(): Due {
  const [count, setCount] = useState<number | null>(null)
  const [round, setRound] = useState(0)
  const refresh = useCallback(() => setRound((n) => n + 1), [])
  // A tab that is brought back to the front, or left open past midnight, reads the count again.
  useWake(refresh)
  useEffect(() => {
    const controller = new AbortController()
    api<ComingUpOut>('/v1/coming-up', { signal: controller.signal })
      .then((out) => setCount(typeof out.count_due_now === 'number' ? out.count_due_now : null))
      .catch((error: unknown) => {
        if (!isAbort(error)) setCount(null)
      })
    return () => controller.abort()
    // `round` only asks for another read.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [round])
  return { count, refresh }
}
