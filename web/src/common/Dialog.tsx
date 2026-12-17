// A native <dialog> for the steps that ask for a password: a focused step, closed by Escape, with
// the focus put back on the button that opened it. Content that loads in after it opened gets the
// focus too. Its contents exist only while it is open, so whatever was typed in it is gone when
// it closes.
import { useEffect, useId, useRef, type ReactNode } from 'react'

const FIELDS = 'input:not([type=hidden]), select, textarea, button'
// A step can name the control that should have the focus first (the safe choice in a confirm) with
// data-autofocus; without one, the first field does.
function first(dialog: HTMLElement): HTMLElement | null {
  return (
    dialog.querySelector<HTMLElement>('[data-autofocus]') ??
    dialog.querySelector<HTMLElement>(FIELDS)
  )
}

export function Dialog({
  open,
  title,
  onClose,
  children,
  opener,
}: {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
  // The button that opened it. iPhone Safari does not focus a button on a tap, so the focused
  // element at open can be the page itself; this says where focus goes back to.
  opener?: () => HTMLElement | null
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const openerRef = useRef(opener)
  useEffect(() => {
    openerRef.current = opener
  })
  const titleId = useId()

  useEffect(() => {
    const dialog = ref.current
    if (!open || dialog === null) return
    const active = document.activeElement
    const focused = active instanceof HTMLElement && active !== document.body ? active : null
    // jsdom (the tests) has no showModal; the attribute is the same state.
    if (typeof dialog.showModal === 'function') dialog.showModal()
    else dialog.setAttribute('open', '')
    first(dialog)?.focus()
    // Contents that load after it opened (a status read, say) get the focus when they appear,
    // unless the person is already on one of them.
    const watcher = new MutationObserver(() => {
      const on = document.activeElement
      if (on !== null && on !== dialog && dialog.contains(on)) return
      first(dialog)?.focus()
    })
    watcher.observe(dialog, { childList: true, subtree: true })
    return () => {
      watcher.disconnect()
      if (typeof dialog.close === 'function') dialog.close()
      else dialog.removeAttribute('open')
      const given = openerRef.current?.() ?? null
      const back =
        [given, focused].find((el) => el?.isConnected === true) ??
        document.querySelector<HTMLElement>('main h1')
      back?.focus()
    }
  }, [open])

  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}
    >
      {open && (
        <div className="dialog-body">
          <h2 id={titleId}>{title}</h2>
          {children}
        </div>
      )}
    </dialog>
  )
}
