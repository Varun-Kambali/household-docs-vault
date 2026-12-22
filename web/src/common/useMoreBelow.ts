// Whether a scrolling box has more below what it shows. Its last child is an empty marker: while
// that is out of sight there is more to scroll to. An observer and not a scroll-driven animation,
// because the app turns every animation off for a person who asked for less motion, and the hint
// is not motion. Where there is no IntersectionObserver there is no hint.
import { useEffect, useRef, useState } from 'react'

export function useMoreBelow(open: boolean): {
  end: React.RefObject<HTMLDivElement | null>
  more: boolean
} {
  const end = useRef<HTMLDivElement | null>(null)
  const [more, setMore] = useState(false)
  useEffect(() => {
    const marker = end.current
    if (!open || marker === null || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => setMore(!(entries.at(-1)?.isIntersecting ?? true)),
      { root: marker.parentElement, rootMargin: '1px' },
    )
    observer.observe(marker)
    return () => {
      observer.disconnect()
      setMore(false)
    }
  }, [open])
  return { end, more }
}
