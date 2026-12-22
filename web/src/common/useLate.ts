// True once `on` has lasted for `ms`. For saying that something is slow: a quick answer says
// nothing, so the screen does not blink.
import { useEffect, useState } from 'react'

export function useLate(on: boolean, ms = 300): boolean {
  const [late, setLate] = useState(false)
  useEffect(() => {
    if (!on) return
    const timer = setTimeout(() => setLate(true), ms)
    return () => {
      clearTimeout(timer)
      setLate(false)
    }
  }, [on, ms])
  return on && late
}
