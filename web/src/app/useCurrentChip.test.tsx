import { act, render } from '@testing-library/react'
import { StrictMode, useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useCurrentChip } from './useCurrentChip'

const LIST = { left: 10, top: 100, width: 200, height: 300 }
const ROWS: Record<string, { left: number; top: number; width: number; height: number }> = {
  a: { left: 10, top: 100, width: 200, height: 32 },
  b: { left: 10, top: 132, width: 200, height: 32 },
}

function rect(box: { left: number; top: number; width: number; height: number }): DOMRect {
  return {
    ...box,
    right: box.left + box.width,
    bottom: box.top + box.height,
    x: box.left,
    y: box.top,
  } as DOMRect
}

function Harness({ current }: { current: string | null }) {
  const listRef = useRef<HTMLDivElement>(null)
  const chipRef = useCurrentChip(listRef)
  return (
    <div ref={listRef} data-testid="list">
      <div className="chip" ref={chipRef} aria-hidden="true" />
      {Object.keys(ROWS).map((id) => (
        <div key={id} data-glide="" data-id={id} data-current={current === id}>
          {id}
        </div>
      ))}
    </div>
  )
}

// The effect measures during the first render, so the rects come from a prototype stub that
// reads each element's own data.
function stubProto() {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this.getAttribute('data-testid') === 'list') return rect(LIST)
    const id = this.dataset.id
    return rect(id !== undefined ? ROWS[id]! : LIST)
  })
}

function frames() {
  const queue: FrameRequestCallback[] = []
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => queue.push(cb))
  vi.stubGlobal('cancelAnimationFrame', () => {})
  return () => act(() => queue.splice(0).forEach((cb) => cb(0)))
}

afterEach(() => vi.restoreAllMocks())

describe('useCurrentChip', () => {
  it('places the chip without a slide the first time', () => {
    stubProto()
    const flush = frames()
    const { container } = render(<Harness current="b" />)
    const chip = container.querySelector<HTMLElement>('.chip')!
    expect(chip.style.transform).toBe('translate(0px, 32px)')
    expect(chip.style.width).toBe('200px')
    expect(chip.style.height).toBe('32px')
    expect(chip.dataset.shown).toBe('true')
    expect(chip.dataset.ready).toBeUndefined()
    flush()
    expect(chip.dataset.ready).toBe('true')
  })

  it('moves the chip to the new current row', () => {
    stubProto()
    frames()
    const { container, rerender } = render(<Harness current="b" />)
    rerender(<Harness current="a" />)
    expect(container.querySelector<HTMLElement>('.chip')!.style.transform).toBe(
      'translate(0px, 0px)',
    )
  })

  it('hides the chip when no row is current', () => {
    stubProto()
    frames()
    const { container } = render(<Harness current={null} />)
    expect(container.querySelector<HTMLElement>('.chip')!.dataset.shown).toBe('false')
  })

  it('re-places the chip when the list changes size', () => {
    stubProto()
    frames()
    let notify: () => void = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          notify = cb
        }
        observe() {}
        disconnect() {}
      },
    )
    const { container } = render(<Harness current="a" />)
    const chip = container.querySelector<HTMLElement>('.chip')!
    ROWS.a = { left: 10, top: 110, width: 180, height: 32 }
    act(() => notify())
    expect(chip.style.transform).toBe('translate(0px, 10px)')
    expect(chip.style.width).toBe('180px')
    ROWS.a = { left: 10, top: 100, width: 200, height: 32 }
  })

  it('places the chip again when a row inside the list finishes an animation', () => {
    stubProto()
    frames()
    const { container, getByTestId } = render(<Harness current="a" />)
    const chip = container.querySelector<HTMLElement>('.chip')!
    ROWS.a = { left: 6, top: 100, width: 200, height: 32 }
    act(() => {
      getByTestId('list')
        .querySelector('[data-id="a"]')!
        .dispatchEvent(new Event('animationend', { bubbles: true }))
    })
    expect(chip.style.transform).toBe('translate(-4px, 0px)')
    ROWS.a = { left: 10, top: 100, width: 200, height: 32 }
  })

  it('works without ResizeObserver', () => {
    stubProto()
    frames()
    vi.stubGlobal('ResizeObserver', undefined)
    const { container } = render(<Harness current="a" />)
    expect(container.querySelector<HTMLElement>('.chip')!.dataset.shown).toBe('true')
  })

  it('schedules its first frame again after a remount', () => {
    stubProto()
    const queue = new Map<number, FrameRequestCallback>()
    let next = 0
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      queue.set(++next, cb)
      return next
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => queue.delete(id))
    const { container } = render(
      <StrictMode>
        <Harness current="a" />
      </StrictMode>,
    )
    act(() => [...queue.values()].forEach((cb) => cb(0)))
    expect(container.querySelector<HTMLElement>('.chip')!.dataset.ready).toBe('true')
  })
})
