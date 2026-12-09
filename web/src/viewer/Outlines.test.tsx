import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { Outlines } from './Outlines.tsx'

const LINES = [
  { idx: 0, bbox: [0.1, 0.2, 0.4, 0.21] as const, text: 'Policy number' },
  { idx: 1, bbox: [0.1, 0.23, 0.4, 0.24] as const },
]

afterEach(() => vi.unstubAllGlobals())

// A page frame of 328 x 430 px and a 44 px minimum target, as a phone measures them.
function measured(): void {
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
  vi.spyOn(window, 'getComputedStyle').mockImplementation(
    (el, pseudo) => ({ ...real(el, pseudo), paddingTop: '44px' }) as unknown as CSSStyleDeclaration,
  )
}

describe('Outlines', () => {
  test('each cited line is a button named by its line and number, and opens that line', async () => {
    const onOpen = vi.fn<(idx: number) => void>()
    render(<Outlines outlines={LINES} onOpen={onOpen} />)
    await userEvent.click(screen.getByRole('button', { name: 'Line 1: Policy number' }))
    expect(onOpen).toHaveBeenCalledWith(0)
    expect(screen.getByRole('button', { name: 'Line 2' })).toBeInTheDocument()
  })

  test('a long line text is cut in the name', () => {
    const text = 'x'.repeat(60)
    render(
      <Outlines outlines={[{ idx: 4, bbox: LINES[0]!.bbox, text }]} onOpen={() => undefined} />,
    )
    expect(screen.getByRole('button', { name: `Line 5: ${'x'.repeat(40)}...` })).toBeInTheDocument()
  })

  test('before the frame is measured the targets are left to the stylesheet', () => {
    render(<Outlines outlines={LINES} onOpen={() => undefined} />)
    for (const button of screen.getAllByRole('button')) {
      expect(button.style.getPropertyValue('--hx')).toBe('')
      expect(button.style.getPropertyValue('--cx')).not.toBe('')
    }
  })

  test('once the frame is measured, close lines in a column share the space between them', () => {
    measured()
    render(<Outlines outlines={LINES} onOpen={() => undefined} />)
    const [first, second] = screen.getAllByRole('button')
    const top = (el: HTMLElement) => parseFloat(el.style.getPropertyValue('--hy'))
    const height = (el: HTMLElement) => parseFloat(el.style.getPropertyValue('--hh'))
    const mid = ((0.205 + 0.235) / 2) * 430
    expect(top(first!) + height(first!)).toBeCloseTo(mid)
    expect(top(second!)).toBeCloseTo(mid)
    expect(first!.style.getPropertyValue('--shift')).toBe('0 0')
  })
})
