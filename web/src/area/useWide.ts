// Whether the window is wide enough for the details pane to sit beside the list. The same width
// area.css shows the pane at; without matchMedia (a test) the window counts as narrow.
import { useSyncExternalStore } from 'react'

const WIDE = '(min-width: 64rem)'

function subscribe(onChange: () => void): () => void {
  const query = window.matchMedia?.(WIDE)
  query?.addEventListener('change', onChange)
  return () => query?.removeEventListener('change', onChange)
}

const snapshot = (): boolean => window.matchMedia?.(WIDE).matches ?? false

export function useWide(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false)
}
