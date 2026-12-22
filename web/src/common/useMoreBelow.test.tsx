import { act, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import { useMoreBelow } from './useMoreBelow.ts'

function Box({ open }: { open: boolean }) {
  const { end, more } = useMoreBelow(open)
  return (
    <div data-testid="box" data-more={more}>
      {open && <div ref={end} />}
    </div>
  )
}

afterEach(() => vi.unstubAllGlobals())

test('there is more while the marker is out of sight, none once it shows, none when closed', () => {
  let tell: (inView: boolean) => void = () => {}
  let root: unknown
  const disconnect = vi.fn<() => void>()
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit) {
        root = options.root
        tell = (inView) =>
          callback(
            [{ isIntersecting: inView } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver,
          )
      }
      observe(): void {}
      disconnect = disconnect
    },
  )
  const view = render(<Box open />)
  const box = screen.getByTestId('box')
  expect(root).toBe(box)
  expect(box).toHaveAttribute('data-more', 'false')
  act(() => tell(false))
  expect(box).toHaveAttribute('data-more', 'true')
  act(() => tell(true))
  expect(box).toHaveAttribute('data-more', 'false')
  act(() => tell(false))
  view.rerender(<Box open={false} />)
  expect(box).toHaveAttribute('data-more', 'false')
  expect(disconnect).toHaveBeenCalledOnce()
})

test('no hint where the browser has no observer', () => {
  vi.stubGlobal('IntersectionObserver', undefined)
  render(<Box open />)
  expect(screen.getByTestId('box')).toHaveAttribute('data-more', 'false')
})
