import { afterEach, describe, expect, test, vi } from 'vitest'

import { measureBelow, slideUp } from './useTicketFlow.ts'

// jsdom has no layout, so a box's place is faked: a base top plus whatever translateY is applied.
function place(el: HTMLElement, top: number): void {
  el.getBoundingClientRect = () => {
    const shift = /translate\(0px, (-?[\d.]+)px\)/.exec(el.style.transform)
    const y = top + (shift === null ? 0 : Number(shift[1]))
    return { left: 0, top: y, width: 10, height: 10, right: 10, bottom: y + 10, x: 0, y } as DOMRect
  }
}

function mount(): { slot: HTMLElement; next: HTMLElement } {
  document.body.innerHTML = `<div class="home"><ul>
    <li data-ticket="a"></li><li data-ticket="b"></li></ul></div>`
  const slot = document.querySelector<HTMLElement>('[data-ticket="a"]')!
  const next = document.querySelector<HTMLElement>('[data-ticket="b"]')!
  place(slot, 0)
  place(next, 100)
  return { slot, next }
}

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('measuring the tickets below a slot', () => {
  test('ignores a slide that is still running on them', () => {
    const { next } = mount()
    next.style.transform = 'translate(0px, 30px)'
    const below = measureBelow('a')
    expect(below?.from[0]?.top).toBe(100)
    expect(next.style.transform).toBe('translate(0px, 30px)') // left as it was
  })
})

describe('sliding up', () => {
  test('starts from where the ticket was and clears its transition only when its own transform ends', () => {
    const { slot, next } = mount()
    const below = measureBelow('a')!
    slot.remove()
    place(next, 60) // the space has closed
    slideUp(below)
    expect(next.style.transform).toBe('')
    expect(next.style.transition).not.toBe('')
    const child = document.createElement('span')
    next.append(child)
    const ended = (target: HTMLElement, propertyName: string) => {
      const event = new Event('transitionend', { bubbles: true })
      Object.assign(event, { propertyName })
      target.dispatchEvent(event)
    }
    ended(child, 'transform') // a child's transition bubbling up
    expect(next.style.transition).not.toBe('')
    ended(next, 'opacity') // another property of the ticket itself
    expect(next.style.transition).not.toBe('')
    ended(next, 'transform')
    expect(next.style.transition).toBe('')
  })

  test('a second removal during a slide measures the new place without the running transform', () => {
    const { next } = mount()
    next.style.transform = 'translate(0px, 10px)' // an earlier slide, still running
    place(next, 60) // where the layout puts it once the slot has gone
    slideUp({ moving: [next], from: [{ top: 70, left: 0 } as DOMRect] })
    // Measured through the old 10px it would read 70: a slide of 30 instead of 40, or none. The layout place is 60.
    expect(next.style.transition).toContain('transform')
  })
})
