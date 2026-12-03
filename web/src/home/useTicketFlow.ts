// How a ticket leaves a page: where the keyboard goes, and how the space closes.
import { useLayoutEffect, useRef } from 'react'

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
  const target =
    next?.querySelector<HTMLElement>('.act a, .act button') ??
    next?.querySelector<HTMLElement>('.ti a')
  const heading = slot.closest('section')?.querySelector<HTMLElement>('h2, h3')
  ;(target ?? heading)?.focus()
}

// The tickets below a slot that is about to leave, and how far they will move up. Once the slot is
// gone they start where they were and slide to their place, so the space closes by transform
// alone. With reduced motion they just move.
type Below = { moving: HTMLElement[]; by: number }

function measureBelow(key: string): Below | null {
  const slot = [...document.querySelectorAll<HTMLElement>('.home [data-ticket]')].find(
    (el) => el.dataset.ticket === key,
  )
  const next = slot?.nextElementSibling
  if (slot === undefined || !(next instanceof HTMLElement)) return null
  const moving: HTMLElement[] = []
  for (let el: Element | null = next; el instanceof HTMLElement; el = el.nextElementSibling)
    moving.push(el)
  return { moving, by: next.getBoundingClientRect().top - slot.getBoundingClientRect().top }
}

function slideUp({ moving, by }: Below): void {
  const calm =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (calm || by === 0) return
  for (const el of moving) {
    el.style.transition = 'none'
    el.style.transform = `translateY(${by}px)`
  }
  void document.body.offsetHeight // the start is drawn before the slide
  for (const el of moving) {
    el.style.transition = 'transform var(--dur-short) var(--ease)'
    el.style.transform = ''
    el.addEventListener('transitionend', () => (el.style.transition = ''), { once: true })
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
