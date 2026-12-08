// Whether the on-screen keyboard is up, and how much of the page it covers. The keyboard is not
// something a page is told about: what changes is the visual viewport, which loses its lower part.
// A shorter viewport alone is not enough (the browser's address bar sliding away does it, and so
// does a pinch zoom), so the keyboard counts as up only while a text field has the focus, the
// viewport is well under the tallest it has been at this width, and the page is not zoomed.
//
// `inset` is the part of the layout viewport the keyboard covers. Where the browser resizes the
// layout viewport for the keyboard (the viewport meta's `interactive-widget=resizes-content`) it
// is 0; where it does not (iPhone Safari until 27.3), it is the lift a bottom sheet needs to stay
// above the keyboard.
import { useEffect, useState } from 'react'

// Under this much lost height it is a browser bar, not a keyboard.
const LOST_MIN = 150

export type Keyboard = { open: boolean; inset: number }

const CLOSED: Keyboard = { open: false, inset: 0 }

export function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable || target.tagName === 'TEXTAREA') return true
  if (target.tagName !== 'INPUT') return false
  return !['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'range', 'color'].includes(
    (target as HTMLInputElement).type,
  )
}

export function useKeyboard(): Keyboard {
  const [keyboard, setKeyboard] = useState<Keyboard>(CLOSED)

  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    // The tallest the viewport has been at this width: what it is with no keyboard. A turn of the
    // phone changes the width and starts the measure again.
    let tallest = 0
    let width = viewport.width
    let typing = isTextField(document.activeElement)

    function read(): void {
      const view = window.visualViewport
      if (!view) return
      if (view.width !== width) {
        width = view.width
        tallest = 0
      }
      tallest = Math.max(tallest, window.innerHeight, view.height)
      const lost = tallest - view.height
      const open = typing && view.scale <= 1.01 && lost >= LOST_MIN
      const inset = open
        ? Math.max(0, Math.round(window.innerHeight - view.height - view.offsetTop))
        : 0
      setKeyboard((was) => (was.open === open && was.inset === inset ? was : { open, inset }))
    }
    function focusIn(event: FocusEvent): void {
      typing = isTextField(event.target)
      read()
    }
    function focusOut(): void {
      typing = false
      read()
    }
    read()
    viewport.addEventListener('resize', read)
    viewport.addEventListener('scroll', read)
    document.addEventListener('focusin', focusIn)
    document.addEventListener('focusout', focusOut)
    return () => {
      viewport.removeEventListener('resize', read)
      viewport.removeEventListener('scroll', read)
      document.removeEventListener('focusin', focusIn)
      document.removeEventListener('focusout', focusOut)
    }
  }, [])

  return keyboard
}
