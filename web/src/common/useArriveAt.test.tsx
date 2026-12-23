import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { useArriveAt } from './useArriveAt.ts'

let grow: () => void
let stopped: number

beforeEach(() => {
  stopped = 0
  Element.prototype.scrollIntoView = vi.fn<(arg?: boolean | ScrollIntoViewOptions) => void>()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(report: () => void) {
        grow = report
      }
      observe() {}
      disconnect() {
        stopped += 1
      }
    },
  )
})
afterEach(() => vi.unstubAllGlobals())

function Section({ wanted, ready }: { wanted: boolean; ready: boolean }) {
  const title = useArriveAt<HTMLHeadingElement>(wanted, ready)
  return (
    <div>
      <h2 ref={title} tabIndex={-1}>
        Activity
      </h2>
      <button type="button">Next paper</button>
    </div>
  )
}
const scrolls = () => vi.mocked(Element.prototype.scrollIntoView).mock.calls.length

test('it waits for the section to load, then goes there once with the focus', () => {
  const { rerender } = render(<Section wanted ready={false} />)
  expect(scrolls()).toBe(0)
  rerender(<Section wanted ready />)
  expect(scrolls()).toBe(1)
  expect(screen.getByRole('heading')).toHaveFocus()
})

test('what loads above it does not push it away, until the person does something', () => {
  render(<Section wanted ready />)
  act(() => grow())
  expect(scrolls()).toBe(2)
  window.dispatchEvent(new Event('touchstart'))
  expect(stopped).toBe(1)
})

test('a list that is read again later does not go there a second time', () => {
  const { rerender } = render(<Section wanted ready />)
  screen.getByRole('button').focus()
  rerender(<Section wanted ready={false} />)
  rerender(<Section wanted ready />)
  expect(scrolls()).toBe(1)
  expect(screen.getByRole('button')).toHaveFocus()
})

test('a plain visit to the page stays at its top', () => {
  render(<Section wanted={false} ready />)
  expect(scrolls()).toBe(0)
  expect(screen.getByRole('heading')).not.toHaveFocus()
})
