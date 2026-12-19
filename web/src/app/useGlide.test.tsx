import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'

import { useGlide } from './useGlide.ts'

function List() {
  const { listRef, glideRef } = useGlide()
  return (
    <div ref={listRef}>
      <a href="/a" data-glide="">
        Insurance
      </a>
      <a href="/b" data-glide="" data-current="true">
        Identity
      </a>
      <div data-testid="glide" ref={glideRef} />
    </div>
  )
}

// A pointer event as the browser sends it, with its kind of pointer.
function pointerOver(target: Element, pointerType: string): void {
  const event = new Event('pointerover', { bubbles: true })
  Object.assign(event, { pointerType })
  target.dispatchEvent(event)
}

test('a mouse over a row brings the highlight to it, and leaving the list hides it', () => {
  render(<List />)
  pointerOver(screen.getByText('Insurance'), 'mouse')
  expect(screen.getByTestId('glide').style.opacity).toBe('1')
  fireEvent.pointerLeave(screen.getByText('Insurance').parentElement!)
  expect(screen.getByTestId('glide').style.opacity).toBe('0')
})

test('the highlight hides over the current row, which has its own chip', () => {
  render(<List />)
  pointerOver(screen.getByText('Identity'), 'mouse')
  expect(screen.getByTestId('glide').style.opacity).toBe('0')
})

test('a touch leaves the highlight where it is', () => {
  // iOS sends no pointerleave after a touch that scrolled, so a highlight it brought stayed on
  // the row under the finger.
  render(<List />)
  pointerOver(screen.getByText('Insurance'), 'touch')
  expect(screen.getByTestId('glide').style.opacity).toBe('')
})

test('the keyboard brings the highlight too, and focus leaving the list hides it', () => {
  render(<List />)
  fireEvent.focusIn(screen.getByText('Insurance'))
  expect(screen.getByTestId('glide').style.opacity).toBe('1')
  fireEvent.focusOut(screen.getByText('Insurance'), { relatedTarget: document.body })
  expect(screen.getByTestId('glide').style.opacity).toBe('0')
})
