// Calls `onWake` when the tab comes back to the front and just after local midnight (a tab left
// open overnight is a day behind). Nothing runs on a timer otherwise. The one place that knows
// both triggers: the sidebar's counts and the date Home shows use it.
import { useEffect, useRef } from 'react'

export function useWake(onWake: () => void): void {
  const latest = useRef(onWake)
  useEffect(() => {
    latest.current = onWake
  })
  useEffect(() => {
    function back(): void {
      if (document.visibilityState === 'visible') latest.current()
    }
    document.addEventListener('visibilitychange', back)
    let timer: ReturnType<typeof setTimeout>
    function arm(): void {
      const now = new Date()
      const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1)
      timer = setTimeout(
        () => {
          latest.current()
          arm()
        },
        Math.max(next.getTime() - now.getTime(), 1000),
      )
    }
    arm()
    return () => {
      document.removeEventListener('visibilitychange', back)
      clearTimeout(timer)
    }
  }, [])
}
