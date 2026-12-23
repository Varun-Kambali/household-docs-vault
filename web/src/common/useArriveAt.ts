// Arriving at one section of a page: once it has loaded it comes to the top of the screen and its
// title takes the focus. What stands above it may still be loading (a page's picture has no size
// before it comes) and would push it away again, so it is held there until the person scrolls,
// taps or types. It happens once: a list that is read again later moves nobody.
import { type RefObject, useEffect, useRef } from 'react'

const THEIRS = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const

export function useArriveAt<T extends HTMLElement>(
  wanted: boolean,
  ready: boolean,
): RefObject<T | null> {
  const title = useRef<T>(null)
  const release = useRef<(() => void) | null>(null)
  const arrived = useRef(false)

  useEffect(() => {
    const at = title.current
    if (!wanted || !ready || arrived.current || at === null) return
    arrived.current = true
    const place = () => at.scrollIntoView({ block: 'start' })
    at.focus({ preventScroll: true })
    place()
    const watcher = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null
    const page = at.closest('section')?.parentElement ?? at.parentElement
    if (page !== null) watcher?.observe(page)
    const stop = () => {
      watcher?.disconnect()
      THEIRS.forEach((name) => window.removeEventListener(name, stop, true))
      release.current = null
    }
    THEIRS.forEach((name) => window.addEventListener(name, stop, { capture: true, passive: true }))
    release.current = stop
  }, [wanted, ready])

  useEffect(() => () => release.current?.(), [])
  return title
}
