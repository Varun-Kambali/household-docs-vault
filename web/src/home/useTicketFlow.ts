// How a ticket leaves a page: where the keyboard goes, and how the space closes.
import { useLayoutEffect, useRef } from 'react'

import { reducedMotion } from '../common/reducedMotion.ts'
import { useTicketActions } from './useTicketActions.ts'

// The first control of the next ticket in the column; with none, the column's heading. It is only
// moved when the keyboard was on the ticket whose line is closing.
function moveOnFrom(key: string): void {
  const slot = [...document.querySelectorAll<HTMLElement>('.home [data-ticket]')].find(
    (el) => el.dataset.ticket === key,
  )
  if (slot === undefined || !slot.contains(document.activeElement)) return
  let next = slot.nextElementSibling
  while (next !== null && next.querySelector('.left') !== null) next = next.nextElementSibling
  const details = next?.querySelector<HTMLDetailsElement>('details.tk')
  const target =
    details?.open === true
      ? details.querySelector<HTMLElement>('.act a, .act button')
      : next?.querySelector<HTMLElement>('summary')
  const heading = slot.closest('section')?.querySelector<HTMLElement>('h2, h3')
  ;(target ?? heading)?.focus()
}

// The tickets after a slot that is about to leave, and where each one is now. Once the slot is gone
// each starts where it was and slides to its place, so the space closes by transform alone, in a
// list or in a grid of several columns. With reduced motion they just move.
type Below = { moving: HTMLElement[]; from: DOMRect[] }

// Where a box sits in the layout, whatever slide is still running on it.
function layoutRect(el: HTMLElement): DOMRect {
  const { transform, transition } = el.style
  el.style.transition = 'none'
  el.style.transform = ''
  const rect = el.getBoundingClientRect()
  el.style.transform = transform
  el.style.transition = transition
  return rect
}

export function measureBelow(key: string): Below | null {
  const slot = [...document.querySelectorAll<HTMLElement>('.home [data-ticket]')].find(
    (el) => el.dataset.ticket === key,
  )
  const next = slot?.nextElementSibling
  if (slot === undefined || !(next instanceof HTMLElement)) return null
  const moving: HTMLElement[] = []
  for (let el: Element | null = next; el instanceof HTMLElement; el = el.nextElementSibling)
    moving.push(el)
  return { moving, from: moving.map(layoutRect) }
}

export function slideUp({ moving, from }: Below): void {
  // No slide, so no end to wait for and nothing left behind on the tickets.
  if (reducedMotion()) return
  const slid: HTMLElement[] = []
  moving.forEach((el, i) => {
    const now = layoutRect(el)
    const dx = from[i]!.left - now.left
    const dy = from[i]!.top - now.top
    if (dx === 0 && dy === 0) return
    el.style.transition = 'none'
    el.style.transform = `translate(${dx}px, ${dy}px)`
    slid.push(el)
  })
  void document.body.offsetHeight // the start is drawn before the slide
  for (const el of slid) {
    el.style.transition = 'transform var(--dur-short) var(--ease)'
    el.style.transform = ''
    const settle = (event: TransitionEvent): void => {
      // Only this ticket's own slide ends it: a child's transition bubbles up here too.
      if (event.target !== el || event.propertyName !== 'transform') return
      el.style.transition = ''
      el.removeEventListener('transitionend', settle)
    }
    el.addEventListener('transitionend', settle)
  }
}

// Done, Snooze and Not needed in place, wired for a page that lists tickets: the keyboard moves on
// when a line closes, and the tickets below a slot that leaves slide up. Home and the person page
// both use it, inside an element with the class `home` (the tickets' styles and the lookups above
// start there).
export function useTicketFlow(onChanged: () => void) {
  const below = useRef<Below | null>(null)
  const tickets = useTicketActions({
    onClosing: moveOnFrom,
    onRemoving: (key) => {
      below.current = measureBelow(key)
    },
    onChanged,
  })
  const removed = tickets.gone
  useLayoutEffect(() => {
    if (below.current === null) return
    slideUp(below.current)
    below.current = null
    // Runs when a ticket has left the page; `removed` only says that one has.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [removed])
  return tickets
}
