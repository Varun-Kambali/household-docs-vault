// A sheet that rises from the bottom edge of a phone: a native <dialog> opened as a modal, with a
// title row (its name and a Close button) and a body that scrolls inside it, never the page behind.
// The menu, the sentence pickers, the viewer's line sheet and the reveal all use it.
//
// Closing: `closedby="any"` lets the browser close it on Escape, the Android back gesture and a tap
// on the backdrop. Where the browser does not know `closedby` (iPhone Safari before 27.3) the
// backdrop tap is handled here, and the Close button always works. Its contents exist only while
// it is open, so whatever was typed in it is gone when it closes. The focus goes back to what
// opened it, and to the page's title if that is gone.
import { useEffect, useId, useRef, type ReactNode } from 'react'

import { useKeyboard } from '../app/useKeyboard.ts'
import { Icon } from '../app/icons.tsx'
import { useMoreBelow } from './useMoreBelow.ts'

// The body's own controls come first, so a menu opens with its first link focused and a picker
// with its first field; the Close button is the fallback.
const FOCUSABLE = 'a[href], input:not([type=hidden]), select, textarea, button'
function first(dialog: HTMLElement): HTMLElement | null {
  return (
    dialog.querySelector<HTMLElement>('[data-autofocus]') ??
    dialog.querySelector('.sheet-body')?.querySelector<HTMLElement>(FOCUSABLE) ??
    dialog.querySelector<HTMLElement>('.sheet-close')
  )
}

const supportsClosedBy = (): boolean => 'closedBy' in HTMLDialogElement.prototype

export function Sheet({
  open,
  title,
  onClose,
  opener,
  children,
}: {
  open: boolean
  title: string
  onClose: () => void
  opener?: () => HTMLElement | null
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  // Where the on-screen keyboard is not given room by the browser, the sheet lifts above it.
  const { inset } = useKeyboard()
  const { end, more } = useMoreBelow(open)

  // The listeners that are not about keys read the keyboard's lift from here.
  const lift = useRef(0)
  // The latest onClose and opener, so a parent that passes a new function every render does not reopen the sheet.
  const closer = useRef(onClose)
  const returnTo = useRef(opener)
  useEffect(() => {
    lift.current = inset
    closer.current = onClose
    returnTo.current = opener
  })

  // The field that raises the keyboard has the focus before the keyboard is up, so the lift is 0
  // when it takes the focus. Once the keyboard covers part of the page, the field with the focus
  // is scrolled into view.
  useEffect(() => {
    const at = document.activeElement
    if (inset > 0 && at instanceof HTMLElement && ref.current?.contains(at))
      at.scrollIntoView({ block: 'nearest' })
  }, [inset])

  useEffect(() => {
    const dialog = ref.current
    if (!open || dialog === null) return
    // The backdrop is the dialog itself and the panel fills it, so a press and click that both land
    // on the dialog and not on something in the panel landed outside the sheet. Where closedby is
    // supported the browser has already closed it.
    let downOnBackdrop = false
    function down(event: PointerEvent): void {
      downOnBackdrop = event.target === dialog
    }
    function outside(event: MouseEvent): void {
      const startedOnBackdrop = downOnBackdrop
      downOnBackdrop = false
      if (!supportsClosedBy() && startedOnBackdrop && event.target === dialog) closer.current()
    }
    // A field that takes the focus above a keyboard that covers it is scrolled into view.
    function focused(event: FocusEvent): void {
      if (lift.current > 0 && event.target instanceof HTMLElement)
        event.target.scrollIntoView({ block: 'nearest' })
    }
    dialog.addEventListener('pointerdown', down)
    dialog.addEventListener('click', outside)
    dialog.addEventListener('focusin', focused)
    // A touch on iPhone Safari does not focus the button it presses, so there may be no opener.
    const was = document.activeElement
    const captured = was instanceof HTMLElement && was !== document.body ? was : null
    // jsdom (the tests) has no showModal; the attribute is the same state.
    if (typeof dialog.showModal === 'function') dialog.showModal()
    else dialog.setAttribute('open', '')
    first(dialog)?.focus()
    return () => {
      dialog.removeEventListener('pointerdown', down)
      dialog.removeEventListener('click', outside)
      dialog.removeEventListener('focusin', focused)
      if (typeof dialog.close === 'function') dialog.close()
      else dialog.removeAttribute('open')
      // A link chosen in the sheet has already taken the keyboard to the new screen's title: leave
      // it there. Otherwise return to the given opener, the captured focus, or the title.
      const at = document.activeElement
      if (at !== null && at !== document.body && !dialog.contains(at)) return
      const given = returnTo.current?.() ?? null
      const candidate = given?.isConnected ? given : captured?.isConnected ? captured : null
      const back = candidate ?? document.querySelector<HTMLElement>('main h1')
      back?.focus()
    }
  }, [open])

  const lifted =
    inset > 0 ? ({ '--keyboard-inset': `${inset}px` } as React.CSSProperties) : undefined
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby={titleId}
      style={lifted}
      {...{ closedby: 'any' }}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onKeyDown={(event) => {
        // A control's own popup that took the Escape (a menu, a date picker) keeps it.
        if (event.key !== 'Escape' || event.defaultPrevented) return
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}
    >
      {open && (
        <div className="sheet-panel">
          <div className="sheet-head">
            <h2 id={titleId}>{title}</h2>
            <button type="button" className="sheet-close" onClick={onClose}>
              <Icon name="x" />
              <span>Close</span>
            </button>
          </div>
          <div className="sheet-body" data-more={more}>
            {children}
            <div className="sheet-end" ref={end} aria-hidden="true" />
          </div>
        </div>
      )}
    </dialog>
  )
}
