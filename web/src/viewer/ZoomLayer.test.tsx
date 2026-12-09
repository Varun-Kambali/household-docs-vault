import { act, fireEvent, render, screen } from '@testing-library/react'
import { useRef, useState } from 'react'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { Outlines } from './Outlines.tsx'
import { ZoomLayer, type ZoomHandle } from './ZoomLayer.tsx'

function tap(el: Element, x: number, y: number, pointerId = 1): void {
  fireEvent.pointerDown(el, { pointerId, button: 0, clientX: x, clientY: y })
  fireEvent.pointerUp(el, { pointerId, button: 0, clientX: x, clientY: y })
}

async function flushFrame(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  })
}

function mockNow(): { advance: (ms: number) => void } {
  let now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  return {
    advance: (ms: number) => {
      now += ms
    },
  }
}

function mockBox(content: HTMLElement, width = 400, height = 600): void {
  const makeRect = (w: number, h: number) =>
    ({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: w,
      bottom: h,
      width: w,
      height: h,
      toJSON: () => ({}),
    }) as DOMRect
  vi.spyOn(content, 'getBoundingClientRect').mockImplementation(() => {
    const match = /scale\(([\d.]+)\)/.exec(content.style.transform)
    const s = match ? Number(match[1]) : 1
    return makeRect(width * s, height * s)
  })
  if (content.parentElement !== null) {
    vi.spyOn(content.parentElement, 'getBoundingClientRect').mockReturnValue(
      makeRect(width, height),
    )
  }
}

// Measures the outline probe as a 328 x 430 px phone frame with a 44 px minimum target.
function measuredOutlineFrame(): void {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn<(el: Element) => void>()
      disconnect = vi.fn<() => void>()
    },
  )
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(328)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(430)
  const real = window.getComputedStyle.bind(window)
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
    const base = real(el, pseudo)
    return new Proxy(base, {
      get(target, prop) {
        if (prop === 'paddingTop') return '44px'
        const val = Reflect.get(target, prop, target)
        return typeof val === 'function' ? val.bind(target) : val
      },
    })
  })
}

function Harness({ onOpen = () => undefined }: { onOpen?: (idx: number) => void }) {
  const zoom = useRef<ZoomHandle>(null)
  const [scale, setScale] = useState(1)
  return (
    <div>
      <output data-testid="scale">{scale}</output>
      <button type="button" onClick={() => zoom.current?.zoomOut()}>
        Zoom out
      </button>
      <button type="button" onClick={() => zoom.current?.reset()}>
        Reset zoom
      </button>
      <button type="button" onClick={() => zoom.current?.snap()}>
        Snap zoom
      </button>
      <button type="button" onClick={() => zoom.current?.zoomIn()}>
        Zoom in
      </button>
      <ZoomLayer ref={zoom} min={1} max={4} onScaleChange={setScale}>
        <img src="/page.png" alt="Page 1" />
        <Outlines
          outlines={[{ idx: 3, bbox: [0.2, 0.4, 0.6, 0.42], text: 'Policy Number' }]}
          onOpen={onOpen}
        />
      </ZoomLayer>
    </div>
  )
}

afterEach(() => {
  document.documentElement.style.removeProperty('--dur-short')
  document.documentElement.style.removeProperty('--ease')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('ZoomLayer', () => {
  test('plus, minus and reset change the scale between 1 and 4', async () => {
    render(<Harness />)
    await flushFrame()
    const scale = screen.getByTestId('scale')
    const zoomIn = screen.getByRole('button', { name: 'Zoom in' })
    const zoomOut = screen.getByRole('button', { name: 'Zoom out' })
    const reset = screen.getByRole('button', { name: 'Reset zoom' })

    expect(Number(scale.textContent)).toBe(1)
    fireEvent.click(zoomOut)
    expect(Number(scale.textContent)).toBe(1)

    fireEvent.click(zoomIn)
    const afterOne = Number(scale.textContent)
    expect(afterOne).toBeGreaterThan(1)
    expect(afterOne).toBeLessThan(4)

    for (let i = 0; i < 6; i += 1) fireEvent.click(zoomIn)
    expect(Number(scale.textContent)).toBe(4)

    fireEvent.click(zoomOut)
    expect(Number(scale.textContent)).toBeLessThan(4)
    expect(Number(scale.textContent)).toBeGreaterThan(1)

    fireEvent.click(reset)
    expect(Number(scale.textContent)).toBe(1)
    await flushFrame()
    const content = document.querySelector('.zoom-content') as HTMLElement
    expect(content.style.transform).toContain('scale(1)')
  })

  test('the layer lets the page scroll at scale 1 and takes the pan once zoomed', async () => {
    render(<Harness />)
    await flushFrame()
    const layer = document.querySelector('.zoom-layer') as HTMLElement
    const content = document.querySelector('.zoom-content') as HTMLElement

    expect(layer.style.overflow).toBe('clip')
    expect(layer.style.touchAction).toBe('pan-x pan-y')
    expect(content.style.touchAction).toBe('pan-x pan-y')
    expect(document.documentElement.style.touchAction).toBe('')
    expect(document.body.style.touchAction).toBe('')

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(layer.style.touchAction).toBe('none')
    expect(content.style.touchAction).toBe('none')

    fireEvent.click(screen.getByRole('button', { name: 'Reset zoom' }))
    expect(layer.style.touchAction).toBe('pan-x pan-y')
    expect(content.style.touchAction).toBe('pan-x pan-y')
    await flushFrame()
  })

  test('four Zoom in presses then four Zoom out presses snap back to scale 1 and pan-x pan-y', async () => {
    render(<Harness />)
    await flushFrame()
    const layer = document.querySelector('.zoom-layer') as HTMLElement
    const scale = screen.getByTestId('scale')
    const zoomIn = screen.getByRole('button', { name: 'Zoom in' })
    const zoomOut = screen.getByRole('button', { name: 'Zoom out' })

    for (let i = 0; i < 4; i += 1) fireEvent.click(zoomIn)
    expect(Number(scale.textContent)).toBeGreaterThan(3)
    expect(layer.style.touchAction).toBe('none')

    for (let i = 0; i < 4; i += 1) fireEvent.click(zoomOut)
    expect(Number(scale.textContent)).toBe(1)
    expect(layer.style.touchAction).toBe('pan-x pan-y')
    await flushFrame()
  })

  test('reads motion duration and easing tokens from the layer and keeps double-tap reset and snap non-animated', async () => {
    document.documentElement.style.setProperty('--dur-short', '0.32s')
    document.documentElement.style.setProperty('--ease', 'ease-out')
    const clock = mockNow()
    render(<Harness />)
    const content = document.querySelector('.zoom-content') as HTMLElement
    mockBox(content, 400, 600)
    await flushFrame()

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    await flushFrame()
    expect(content.style.transition).toBe('transform 320ms ease-out')

    tap(content, 200, 300)
    clock.advance(150)
    tap(content, 200, 300)
    await flushFrame()
    expect(content.style.transition).toBe('none')

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    await flushFrame()
    expect(content.style.transition).toBe('transform 320ms ease-out')

    fireEvent.click(screen.getByRole('button', { name: 'Snap zoom' }))
    await flushFrame()
    expect(content.style.transition).toBe('none')
    expect(Number(screen.getByTestId('scale').textContent)).toBe(1)
  })

  test('a double tap zooms to 2 at the tap and a second double tap resets', async () => {
    const clock = mockNow()
    render(<Harness />)
    const content = document.querySelector('.zoom-content') as HTMLElement
    const scale = screen.getByTestId('scale')
    mockBox(content, 400, 600)
    await flushFrame()

    tap(content, 300, 150)
    clock.advance(150)
    tap(content, 306, 154)
    expect(Number(scale.textContent)).toBe(2)
    await flushFrame()
    expect(content.style.transform).toContain('scale(2)')
    // Tapping right and above center (200, 300) shifts content left (negative x) and down (positive y).
    expect(content.style.transform).toMatch(/translate\(-[\d.]+px,\s*[\d.]+px\)/)

    clock.advance(400)
    tap(content, 200, 300)
    clock.advance(150)
    tap(content, 200, 300)
    expect(Number(scale.textContent)).toBe(1)
    await flushFrame()
    expect(content.style.transform).toContain('scale(1)')
    expect(content.style.transition).toBe('none')
  })

  test('slow or distant taps and taps on an outline do not double-tap zoom', async () => {
    const clock = mockNow()
    render(<Harness />)
    await flushFrame()
    const content = document.querySelector('.zoom-content') as HTMLElement
    const outline = screen.getByRole('button', { name: /Line 4/ })
    const scale = screen.getByTestId('scale')

    // Too slow (> 300 ms)
    tap(content, 100, 100)
    clock.advance(350)
    tap(content, 100, 100)
    expect(Number(scale.textContent)).toBe(1)

    // Too far (> 24 px)
    clock.advance(500)
    tap(content, 100, 100)
    clock.advance(100)
    tap(content, 140, 100)
    expect(Number(scale.textContent)).toBe(1)

    // Double tap on an outline does not zoom
    clock.advance(500)
    tap(outline, 120, 176)
    clock.advance(100)
    tap(outline, 120, 176)
    expect(Number(scale.textContent)).toBe(1)
    await flushFrame()
  })

  test('a tap within 8 px of an outline selects that line while zoomed', async () => {
    measuredOutlineFrame()
    const onOpen = vi.fn<(idx: number) => void>()
    const clock = mockNow()
    render(<Harness onOpen={onOpen} />)

    const content = document.querySelector('.zoom-content') as HTMLElement
    mockBox(content, 328, 430)
    await flushFrame()

    // Double-tap on blank page area to zoom to 2.
    tap(content, 280, 350)
    clock.advance(120)
    tap(content, 280, 350)
    expect(Number(screen.getByTestId('scale').textContent)).toBe(2)

    const outline = screen.getByRole('button', { name: /Line 4/ })
    // Drawn box at 430 px height is y = 172..180.6; 44 px hit box spans y = 154.3..198.3.
    // A tap 8 px outside the drawn box (y = 188.6) lands inside the hit box.
    expect(parseFloat(outline.style.getPropertyValue('--hy'))).toBeCloseTo(154.3, 1)
    expect(parseFloat(outline.style.getPropertyValue('--hh'))).toBeCloseTo(44, 1)
    fireEvent.pointerDown(outline, { pointerId: 1, button: 0, clientX: 130, clientY: 189 })
    fireEvent.pointerUp(outline, { pointerId: 1, button: 0, clientX: 130, clientY: 189 })
    fireEvent.click(outline, { clientX: 130, clientY: 189 })

    expect(onOpen).toHaveBeenCalledWith(3)
    expect(Number(screen.getByTestId('scale').textContent)).toBe(2)
    await flushFrame()
  })

  test('a drag pan does not trigger an outline click, and a pinch updates scale via panzoomchange', async () => {
    const onOpen = vi.fn<(idx: number) => void>()
    render(<Harness onOpen={onOpen} />)
    const content = document.querySelector('.zoom-content') as HTMLElement
    mockBox(content, 400, 600)
    await flushFrame()

    // Zoom in first, then drag starting on the outline (> 8 px) -> trailing click is suppressed.
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    const outline = screen.getByRole('button', { name: /Line 4/ })
    fireEvent.pointerDown(outline, { pointerId: 1, button: 0, clientX: 100, clientY: 100 })
    fireEvent.pointerMove(document, { pointerId: 1, clientX: 130, clientY: 100 })
    fireEvent.pointerUp(document, { pointerId: 1, clientX: 130, clientY: 100 })
    fireEvent.click(outline)
    expect(onOpen).not.toHaveBeenCalled()

    // Two-finger pinch out increases scale and updates touch-action to none.
    fireEvent.click(screen.getByRole('button', { name: 'Reset zoom' }))
    fireEvent.pointerDown(content, { pointerId: 1, button: 0, clientX: 180, clientY: 300 })
    fireEvent.pointerDown(content, { pointerId: 2, button: 0, clientX: 220, clientY: 300 })
    fireEvent.pointerMove(document, { pointerId: 2, clientX: 340, clientY: 300 })
    fireEvent.pointerUp(document, { pointerId: 1, clientX: 180, clientY: 300 })
    fireEvent.pointerUp(document, { pointerId: 2, clientX: 340, clientY: 300 })
    await flushFrame()
    expect(Number(screen.getByTestId('scale').textContent)).toBeGreaterThan(1)
    expect((document.querySelector('.zoom-layer') as HTMLElement).style.touchAction).toBe('none')
  })

  test('does not animate zoom when prefers-reduced-motion is reduce', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
    }))
    render(<Harness />)
    await flushFrame()
    const content = document.querySelector('.zoom-content') as HTMLElement

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    await flushFrame()
    expect(content.style.transition).toBe('none')

    fireEvent.click(screen.getByRole('button', { name: 'Reset zoom' }))
    await flushFrame()
    expect(content.style.transition).toBe('none')
  })

  test('ignores secondary clicks and cancelled pointers, and handles unmeasured frames on double-tap', async () => {
    const clock = mockNow()
    render(<Harness />)
    await flushFrame()
    const content = document.querySelector('.zoom-content') as HTMLElement
    const scale = screen.getByTestId('scale')

    // Secondary button does not register a tap.
    fireEvent.pointerDown(content, { pointerId: 1, button: 2, clientX: 50, clientY: 50 })
    fireEvent.pointerUp(content, { pointerId: 1, button: 2, clientX: 50, clientY: 50 })

    // Cancelled pointer clears pending tap.
    fireEvent.pointerDown(content, { pointerId: 1, button: 0, clientX: 50, clientY: 50 })
    fireEvent.pointerCancel(document, { pointerId: 1 })
    clock.advance(100)
    tap(content, 50, 50)
    expect(Number(scale.textContent)).toBe(1)

    // Pointer jumping beyond tap slop on pointerUp without pointerMove does not count as tap.
    fireEvent.pointerDown(content, { pointerId: 1, button: 0, clientX: 50, clientY: 50 })
    fireEvent.pointerUp(document, { pointerId: 1, button: 0, clientX: 90, clientY: 50 })
    expect(Number(scale.textContent)).toBe(1)

    // Unmeasured frame (0x0 bounding rect) still double-tap zooms to 2 cleanly.
    clock.advance(500)
    tap(content, 50, 50)
    clock.advance(100)
    tap(content, 50, 50)
    expect(Number(scale.textContent)).toBe(2)
    await flushFrame()
  })
})
