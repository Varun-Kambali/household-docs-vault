// A new build of the app, found by the service worker and waiting. The page never swaps itself:
// "Update ready" appears, and the swap (a reload) happens only when the person taps it, so nothing
// is lost half-way through a send. `setUpdateHold` lets a send in progress hold the line back.
import { useCallback, useSyncExternalStore } from 'react'

type Update = { waiting: ServiceWorker | null; held: boolean; applied: boolean }
let state: Update = { waiting: null, held: false, applied: false }
const watchers = new Set<() => void>()

function set(next: Partial<Update>): void {
  state = { ...state, ...next }
  for (const watcher of [...watchers]) watcher()
}
function subscribe(onChange: () => void): () => void {
  watchers.add(onChange)
  return () => {
    watchers.delete(onChange)
  }
}
const read = (): Update => state

// How often a page left open asks the server whether there is a newer build.
const CHECK_EVERY_MS = 60 * 60 * 1000

// Registers /sw.js and watches it. Returns the way to stop watching (the tests use it; the page
// keeps it for its whole life). `reload` is the page reload, passed in so a test can see it.
export async function registerUpdates(
  container: ServiceWorkerContainer | undefined,
  reload: () => void = () => window.location.reload(),
): Promise<() => void> {
  if (container === undefined) return () => undefined
  let registered: ServiceWorkerRegistration | undefined
  try {
    registered = await container.register('/sw.js', { scope: '/' })
  } catch {
    // A browser that refuses the worker (a private window, an insecure address) runs the app as a
    // plain page: nothing to update.
    return () => undefined
  }
  // Playwright's serviceWorkers: 'block' makes register() resolve to undefined; treat as no worker.
  if (typeof registered !== 'object' || registered === null) return () => undefined
  const registration: ServiceWorkerRegistration = registered
  // The first install is not an update: it is only an update when an older build is in charge.
  // It is an update only while it is really waiting: a worker that goes on to be active straight
  // away (a first install, or one that took over) is withdrawn the moment its state moves on.
  const offer = (worker: ServiceWorker | null): void => {
    if (worker === null || container.controller === null || registration.waiting !== worker) return
    set({ waiting: worker })
    worker.addEventListener('statechange', () => {
      if (worker.state !== 'installed' && state.waiting === worker) set({ waiting: null })
    })
  }
  offer(registration.waiting)
  registration.addEventListener('updatefound', () => {
    const worker = registration.installing
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed') offer(worker)
    })
  })
  const swapped = (): void => {
    // The new build has taken over. Reload only if the person asked: the first install also takes
    // over (clients.claim), and that must not move the page.
    if (state.applied) reload()
  }
  container.addEventListener('controllerchange', swapped)
  const ask = (): void => {
    void registration.update().catch(() => undefined)
  }
  const back = (): void => {
    if (document.visibilityState === 'visible') ask()
  }
  document.addEventListener('visibilitychange', back)
  const timer = setInterval(ask, CHECK_EVERY_MS)
  return () => {
    container.removeEventListener('controllerchange', swapped)
    document.removeEventListener('visibilitychange', back)
    clearInterval(timer)
    state = { waiting: null, held: false, applied: false }
    for (const watcher of [...watchers]) watcher()
  }
}

// A send in progress holds the line back: a reload now would cut it off.
export function setUpdateHold(hold: boolean): void {
  set({ held: hold })
}

export function useUpdateReady(): { ready: boolean; apply(): void } {
  const now = useSyncExternalStore(subscribe, read)
  const ready = now.waiting !== null && !now.held
  const apply = useCallback(() => {
    if (state.waiting === null || state.held) return
    set({ applied: true })
    state.waiting.postMessage({ type: 'SKIP_WAITING' })
  }, [])
  return { ready, apply }
}
