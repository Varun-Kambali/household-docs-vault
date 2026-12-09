// Whether the window is at the phone width: the same `max-width: 47.5rem` the stylesheets use for
// the phone, plus a touch screen with little height (a phone on its side, Ruling R47). Without matchMedia (a test), or with one that only answers `matches`, the window counts
// as wide, so the phone-only parts (the bottom bar, the Back control, the Menu sheet) are left out
// of every test that does not ask.
import { useSyncExternalStore } from 'react'

const PHONE = '(max-width: 47.5rem), (pointer: coarse) and (max-height: 32rem)'

function subscribe(onChange: () => void): () => void {
  const query = window.matchMedia?.(PHONE)
  query?.addEventListener?.('change', onChange)
  return () => query?.removeEventListener?.('change', onChange)
}

const snapshot = (): boolean => window.matchMedia?.(PHONE).matches ?? false

export function usePhone(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false)
}
