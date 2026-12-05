// Whether the person asked for less motion. Code that waits for a transition to end asks first:
// with reduced motion the stylesheet turns every transition off, so no end event will come.
export function reducedMotion(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}
