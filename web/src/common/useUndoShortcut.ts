// Cmd+Z (or Ctrl+Z) undoes the latest reminder whose Undo is still showing, on every list. A
// field or editable text keeps the key for its own undo. `undoLatest` says whether it undid
// anything, and the key's default is stopped only then.
import { useEffect } from 'react'

const FIELDS = ['INPUT', 'SELECT', 'TEXTAREA']
const editable = (el: HTMLElement): boolean =>
  el.isContentEditable || el.closest('[contenteditable]:not([contenteditable="false"])') !== null

export function useUndoShortcut(undoLatest: () => boolean): void {
  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z') return
      const on = event.target instanceof HTMLElement ? event.target : null
      if (on !== null && (FIELDS.includes(on.tagName) || editable(on))) return
      if (undoLatest()) event.preventDefault()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [undoLatest])
}
