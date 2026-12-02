// Whether the content of a scrolling element has moved past a threshold (by default a little more
// than the big title's height), so the toolbar can show its hairline and the small title.
import { type RefObject, useEffect, useState } from 'react'

export function useScrolled(ref: RefObject<HTMLElement | null>, threshold = 56): boolean {
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    const element = ref.current
    if (element === null) return
    const read = () => setScrolled(element.scrollTop > threshold)
    read()
    element.addEventListener('scroll', read, { passive: true })
    return () => element.removeEventListener('scroll', read)
  }, [ref, threshold])
  return scrolled
}
