import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi, type Mock } from 'vitest'

import { Mark } from './Mark.tsx'
import { ThemeSwitch } from './ThemeSwitch.tsx'

afterEach(() => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(document, 'startViewTransition')
})

beforeEach(() => {
  localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
})

test('the button names the theme it switches to', async () => {
  const user = userEvent.setup()
  render(<ThemeSwitch />)
  await user.click(screen.getByRole('button', { name: 'Switch to dark mode' }))
  expect(document.documentElement.dataset.theme).toBe('dark')
  await user.click(screen.getByRole('button', { name: 'Switch to light mode' }))
  expect(document.documentElement.dataset.theme).toBe('light')
})

test('the mark is decoration and turns its dial only when asked', () => {
  const { container, rerender } = render(<Mark size={28} animate={false} />)
  const svg = container.querySelector('svg')!
  expect(svg).toHaveAttribute('aria-hidden', 'true')
  expect(svg).toHaveAttribute('width', '28')
  expect(container.querySelector('.mark-dial')).not.toHaveClass('mark-turn')
  rerender(<Mark size={28} animate />)
  expect(container.querySelector('.mark-dial')).toHaveClass('mark-turn')
})

type Animate = (keyframes: { clipPath: string[] }, options: { pseudoElement: string }) => void

function canAnimatePageChanges(): { animate: Mock<Animate> } {
  const animate = vi.fn<Animate>()
  document.documentElement.animate = animate as unknown as Element['animate']
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    value: (change: () => void) => {
      change()
      return { ready: Promise.resolve() }
    },
  })
  return { animate }
}

test('where the browser can animate a page change, the new theme spreads from the button', async () => {
  const user = userEvent.setup()
  const { animate } = canAnimatePageChanges()
  render(<ThemeSwitch />)
  await user.click(screen.getByRole('button', { name: 'Switch to dark mode' }))
  expect(document.documentElement.dataset.theme).toBe('dark')
  await vi.waitFor(() => expect(animate).toHaveBeenCalledTimes(1))
  const [keyframes, options] = animate.mock.calls[0]!
  expect(keyframes.clipPath).toHaveLength(2)
  expect(options.pseudoElement).toBe('::view-transition-new(root)')
})

test('with reduced motion the theme switches with no spread', async () => {
  const user = userEvent.setup()
  const { animate } = canAnimatePageChanges()
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({ matches: query.includes('reduce'), media: query })),
  )
  render(<ThemeSwitch />)
  await user.click(screen.getByRole('button', { name: 'Switch to dark mode' }))
  expect(document.documentElement.dataset.theme).toBe('dark')
  expect(animate).not.toHaveBeenCalled()
})

test('a transition that is aborted by a second click leaves no unhandled rejection', async () => {
  const user = userEvent.setup()
  const { animate } = canAnimatePageChanges()
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    value: (change: () => void) => {
      change()
      return { ready: Promise.reject(new DOMException('Skipped', 'AbortError')) }
    },
  })
  const unhandled = vi.fn<(reason: unknown) => void>()
  process.on('unhandledRejection', unhandled)
  try {
    render(<ThemeSwitch />)
    await user.click(screen.getByRole('button', { name: 'Switch to dark mode' }))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(unhandled).not.toHaveBeenCalled()
    expect(animate).not.toHaveBeenCalled()
  } finally {
    process.off('unhandledRejection', unhandled)
  }
})
