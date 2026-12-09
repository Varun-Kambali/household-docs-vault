// What the sidebar's rows share that is not a component: how papers are counted in words, and what
// pointing at or focusing a person reports.
import type { FocusEvent, PointerEvent } from 'react'

export const papers = (n: number) => `${n} ${n === 1 ? 'paper' : 'papers'}`

// Whether the last thing done on a row was a tap. A tap focuses the link it lands on too, but that
// is not a person asking to look at someone's papers, and the focus is never undone when the Menu
// sheet closes, so the spotlight would stay on. A key press or a mouse press puts it back.
let tapped = false

// Any key pressed on the page puts it back (a Tab into a row follows a key press that no row sees),
// and so does the row's own key handler. Registered once, the first time a row asks for handlers.
let listening = false
function listenForKeys(): void {
  if (listening || typeof document === 'undefined') return
  listening = true
  document.addEventListener(
    'keydown',
    () => {
      tapped = false
    },
    true,
  )
}

// Pointing at or focusing a person's row reports them, and leaving it reports null, so the screen
// can fade the papers that are not theirs. Spread onto the item, so pointing at the chevron or at
// the areas unfolded below keeps the spot; the controls inside report the same by focus. Only a
// mouse points (Ruling R48): a tap never fades anything, and a finger has no hover to leave.
export function spotHandlers(id: string, onSpot: (personId: string | null) => void) {
  listenForKeys()
  return {
    onPointerEnter: (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType === 'mouse') onSpot(id)
    },
    onPointerLeave: () => onSpot(null),
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      tapped = event.pointerType !== 'mouse'
    },
    onKeyDown: () => {
      tapped = false
    },
    onFocus: () => {
      if (!tapped) onSpot(id)
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget)) onSpot(null)
    },
  }
}
