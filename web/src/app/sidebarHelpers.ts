// What the sidebar's rows share that is not a component: how papers are counted in words, and what
// pointing at or focusing a person reports.
import type { FocusEvent } from 'react'

export const papers = (n: number) => `${n} ${n === 1 ? 'paper' : 'papers'}`

// Pointing at or focusing a person's row reports them, and leaving it reports null, so the screen
// can fade the papers that are not theirs. Spread onto the item, so pointing at the chevron or at
// the areas unfolded below keeps the spot; the controls inside report the same by focus.
export function spotHandlers(id: string, onSpot: (personId: string | null) => void) {
  return {
    onPointerEnter: () => onSpot(id),
    onPointerLeave: () => onSpot(null),
    onFocus: () => onSpot(id),
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget)) onSpot(null)
    },
  }
}
