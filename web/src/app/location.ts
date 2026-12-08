// The browser's address as a store, so a screen re-renders when it changes (a link, the back
// button, or a screen rewriting its own query).
import { useSyncExternalStore } from 'react'

import { type Route, parseRoute } from './route.ts'

const CHANGED = 'vault:locationchange'

function subscribe(onChange: () => void): () => void {
  window.addEventListener('popstate', onChange)
  window.addEventListener(CHANGED, onChange)
  return () => {
    window.removeEventListener('popstate', onChange)
    window.removeEventListener(CHANGED, onChange)
  }
}

// One string for the whole address: a snapshot must be the same value until it really changes.
const snapshot = (): string => window.location.pathname + window.location.search

// Each entry the app pushes carries its place in the app's own run of screens: the first screen is
// 0 and every push adds one. The browser cannot say whether Back would stay in the app or leave it
// (for a shortcut opened from the home screen it leaves), so the Back control asks this instead.
function depth(): number {
  const state: unknown = window.history.state
  const at = typeof state === 'object' && state !== null ? (state as { vault?: unknown }).vault : 0
  return typeof at === 'number' ? at : 0
}

export function canGoBack(): boolean {
  return depth() > 0
}

export function navigate(href: string, options: { replace?: boolean } = {}): void {
  if (href === snapshot()) return
  if (options.replace) window.history.replaceState({ vault: depth() }, '', href)
  else window.history.pushState({ vault: depth() + 1 }, '', href)
  window.dispatchEvent(new Event(CHANGED))
}

export function useRoute(): Route {
  const address = useSyncExternalStore(subscribe, snapshot)
  const [pathname = '/', search = ''] = splitAddress(address)
  return parseRoute(pathname, search)
}

function splitAddress(address: string): [string, string] {
  const at = address.indexOf('?')
  return at === -1 ? [address, ''] : [address.slice(0, at), address.slice(at)]
}
