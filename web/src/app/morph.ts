import { flushSync } from 'react-dom'

import { reducedMotion } from '../common/reducedMotion.ts'
import { navigate } from './location.ts'

// A card grows into the screen it opens. The browser draws the move between two elements that
// carry the same view-transition-name: the one clicked (source) and its twin on the new screen
// (target). Where View Transitions are missing, or with reduced motion, the page just changes.
export type MorphKind = 'paper' | 'person'

export const MORPH: Record<
  MorphKind,
  { name: string; source: (link: HTMLElement) => HTMLElement | null; target: string }
> = {
  paper: {
    name: 'arca-paper',
    source: (link) => link.closest('.tk')?.querySelector<HTMLElement>('.pv .page') ?? null,
    target: '.viewer-page',
  },
  person: {
    name: 'arca-person',
    source: (link) => link.querySelector<HTMLElement>('.av'),
    target: '.pp-head .av-page',
  },
}

// How many morphs are running: the `morphing` class stays until the last one has finished.
let running = 0

// Resolves with the first match for `selector`, or null once `ms` have passed. A screen that is
// still loading can show its target a moment after the address changes.
export function waitForElement(selector: string, ms: number): Promise<Element | null> {
  const now = document.querySelector(selector)
  if (now !== null) return Promise.resolve(now)
  return new Promise((resolve) => {
    const finish = (found: Element | null): void => {
      observer.disconnect()
      clearTimeout(timer)
      resolve(found)
    }
    const observer = new MutationObserver(() => {
      const found = document.querySelector(selector)
      if (found !== null) finish(found)
    })
    const timer = setTimeout(() => finish(null), ms)
    observer.observe(document.body, { childList: true, subtree: true })
  })
}

// `after` runs right after the address changes, on every path, so a caller can close a sheet
// without focus landing on the sheet's button before the new screen takes it.
export function morphNavigate(
  href: string,
  kind: MorphKind,
  link: HTMLElement,
  after?: () => void,
): void {
  // Already here: there is nothing to grow into, so skip the transition.
  if (href === window.location.pathname + window.location.search) {
    navigate(href)
    after?.()
    return
  }
  const spec = MORPH[kind]
  const source = spec.source(link)
  if (typeof document.startViewTransition !== 'function' || reducedMotion() || source === null) {
    navigate(href)
    after?.()
    return
  }
  const root = document.documentElement
  let target: HTMLElement | null = null
  source.style.viewTransitionName = spec.name
  root.classList.add('morphing')
  running++
  let cleaned = false
  const clean = (): void => {
    if (cleaned) return
    cleaned = true
    if (target !== null) target.style.viewTransitionName = ''
    source.style.viewTransitionName = ''
    running--
    if (running === 0) root.classList.remove('morphing')
  }
  let transition: ViewTransition
  try {
    transition = document.startViewTransition(async () => {
      // The new screen is drawn before the browser takes the "after" picture.
      flushSync(() => {
        navigate(href)
        after?.()
      })
      // The source may still be on screen; two elements with one name would void the transition.
      source.style.viewTransitionName = ''
      const found = await waitForElement(spec.target, 300)
      if (found instanceof HTMLElement) {
        target = found
        found.style.viewTransitionName = spec.name
      }
    })
  } catch {
    // The browser refused to start: undo what was set and just change the page.
    clean()
    navigate(href)
    after?.()
    return
  }
  // A second morph skips this one; its promises can reject, and `finished` still settles.
  transition.ready.catch(() => undefined)
  transition.updateCallbackDone.catch(() => undefined)
  transition.finished.then(clean, clean)
}
