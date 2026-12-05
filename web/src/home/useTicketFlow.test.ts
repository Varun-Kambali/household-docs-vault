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

const calm = (matches: boolean): void => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn<(query: string) => Pick<MediaQueryList, 'matches'>>(() => ({ matches })),
  )
}

// A box that records what its inline transition was each time it is measured.
function watch(el: HTMLElement, top: number, seen: string[]): void {
  el.getBoundingClientRect = () => {
    seen.push(el.style.transition)
    return {
      left: 0,
      top,
      width: 10,
      height: 10,
      right: 10,
      bottom: top + 10,
      x: 0,
      y: top,
    } as DOMRect
  }
}

describe('measuring the tickets below a slot', () => {
  test('stops a slide that is running on them while it measures, then lets it go on', () => {
    calm(false)
    const { slot, next } = mount()
    const first = measureBelow('a')!
    slot.remove()
    place(next, 60)
    slideUp(first) // the slide the code itself starts: an inline transition, no inline transform
    const running = next.style.transition
    expect(running).toContain('transform')
    document.body.innerHTML = `<div class="home"><ul>
      <li data-ticket="c"></li><li data-ticket="b"></li></ul></div>`
    const again = document.querySelector<HTMLElement>('[data-ticket="b"]')!
    again.style.transition = running
    const seen: string[] = []
    watch(again, 100, seen)
    expect(measureBelow('c')?.from[0]?.top).toBe(100)
    expect(seen).toEqual(['none']) // measured with its transition off
    expect(again.style.transition).toBe(running) // and put back
  })
})

describe('sliding up', () => {
  test('starts from where the ticket was and clears its transition only when its own transform ends', () => {
    calm(false)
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

  test('a second removal after a slide has started measures the new place and slides again', () => {
    calm(false)
    const { slot, next } = mount()
    slot.remove()
    place(next, 60)
    slideUp({ moving: [next], from: [{ top: 100, left: 0 } as DOMRect] }) // the first slide, running
    expect(next.style.transition).toContain('transform')
    place(next, 20) // a second slot above has gone too: the layout place is now 20
    // At the forced reflow between the start and the release, the ticket must sit 40 px down.
    const start: { transform: string; transition: string }[] = []
    vi.spyOn(document.body, 'offsetHeight', 'get').mockImplementation(() => {
      start.push({ transform: next.style.transform, transition: next.style.transition })
      return 0
    })
    slideUp({ moving: [next], from: [{ top: 60, left: 0 } as DOMRect] })
    expect(start).toEqual([{ transform: 'translate(0px, 40px)', transition: 'none' }])
    expect(next.style.transition).toContain('transform')
    expect(next.style.transform).toBe('') // released to slide from 60 to 20
  })

  test('with reduced motion nothing is set, so there is no end to wait for and nothing is left behind', () => {
    calm(true)
    const { slot, next } = mount()
    const below = measureBelow('a')!
    slot.remove()
    place(next, 60)
    const listen = vi.spyOn(next, 'addEventListener')
    slideUp(below)
    expect(listen).not.toHaveBeenCalled()
    expect(next.style.transition).toBe('')
    expect(next.style.transform).toBe('')
  })
})
