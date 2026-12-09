import { fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { describe, expect, test, vi } from 'vitest'

import { useSwipe } from './useSwipe.ts'

function Card(props: { onLeft?: () => void; onRight?: () => void; enabled?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useSwipe(ref, { threshold: 110, ...props })
  return (
    <div ref={ref} data-testid="card">
      <button type="button">Inside</button>
    </div>
  )
}

const drag = (el: Element, from: number, to: number) => {
  fireEvent.pointerDown(el, { pointerId: 1, button: 0, clientX: from })
  fireEvent.pointerMove(el, { pointerId: 1, clientX: to })
  fireEvent.pointerUp(el, { pointerId: 1, clientX: to })
}

describe('useSwipe', () => {
  test('past the threshold it calls the handler for that side; shorter springs back', () => {
    const onLeft = vi.fn<() => void>()
    const onRight = vi.fn<() => void>()
    render(<Card onLeft={onLeft} onRight={onRight} />)
    const card = screen.getByTestId('card')
    drag(card, 100, 200) // 100 px
    drag(card, 100, 211) // 111 px
    expect(onRight).toHaveBeenCalledTimes(1)
    drag(card, 300, 150)
    expect(onLeft).toHaveBeenCalledTimes(1)
    expect(card.style.getPropertyValue('--dx')).toBe('')
    expect(card).not.toHaveAttribute('data-drag')
  })

  test('shows the side while dragging, marks it armed past the threshold, and clears on release', () => {
    render(<Card onRight={() => undefined} onLeft={() => undefined} />)
    const card = screen.getByTestId('card')
    fireEvent.pointerDown(card, { pointerId: 1, button: 0, clientX: 100 })
    fireEvent.pointerMove(card, { pointerId: 1, clientX: 130 })
    expect(card).toHaveAttribute('data-swipe', 'right')
    expect(card).not.toHaveAttribute('data-armed')
    expect(card.style.getPropertyValue('--dx')).toBe('30px')
    fireEvent.pointerMove(card, { pointerId: 1, clientX: 240 })
    expect(card).toHaveAttribute('data-armed')
    fireEvent.pointerCancel(card, { pointerId: 1 })
    expect(card).not.toHaveAttribute('data-swipe')
  })

  test('a side with no handler does not move, and a disabled card ignores the drag', () => {
    const onRight = vi.fn<() => void>()
    const { rerender } = render(<Card onRight={onRight} />)
    const card = screen.getByTestId('card')
    drag(card, 300, 100)
    expect(onRight).not.toHaveBeenCalled()
    rerender(<Card onRight={onRight} enabled={false} />)
    drag(card, 100, 300)
    expect(onRight).not.toHaveBeenCalled()
  })

  test('a drag that starts on a button is left to the button', () => {
    const onRight = vi.fn<() => void>()
    render(<Card onRight={onRight} />)
    drag(screen.getByRole('button', { name: 'Inside' }), 100, 300)
    expect(onRight).not.toHaveBeenCalled()
  })

  test('a swipe on a summary moves the target element and cancels the trailing click', () => {
    const onRight = vi.fn<() => void>()
    const onClick = vi.fn<() => void>()
    function DetailsCard() {
      const targetRef = useRef<HTMLDetailsElement>(null)
      const summaryRef = useRef<HTMLElement>(null)
      useSwipe(summaryRef, { threshold: 110, target: targetRef, onRight })
      return (
        <details ref={targetRef} data-testid="target">
          <summary ref={summaryRef} onClick={onClick}>
            Summary row
          </summary>
        </details>
      )
    }
    render(<DetailsCard />)
    const target = screen.getByTestId('target')
    const sum = screen.getByText('Summary row')
    drag(sum, 100, 240)
    expect(onRight).toHaveBeenCalledTimes(1)
    expect(target.getAttribute('style')).toBe('')
    // Trailing click after a drag must not reach click handlers / toggle details.
    fireEvent.click(sum)
    expect(onClick).not.toHaveBeenCalled()
    // A plain click with no drag goes through normally.
    fireEvent.click(sum)
    expect(onClick).toHaveBeenCalledTimes(1)
  })
})
