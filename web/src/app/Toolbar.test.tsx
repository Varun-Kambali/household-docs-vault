import { fireEvent, render, renderHook, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import { Toolbar } from './Toolbar.tsx'
import { useScrolled } from './useScrolled.ts'

afterEach(() => vi.restoreAllMocks())

function mount(over: Partial<Parameters<typeof Toolbar>[0]> = {}) {
  const props = {
    title: 'Inbox',
    scrolled: false,
    menuOpen: false,
    onSearch: vi.fn<() => void>(),
    onMenu: vi.fn<() => void>(),
    ...over,
  }
  render(<Toolbar {...props} />)
  return props
}

test('shows the screen title only once scrolled', () => {
  const { rerender } = render(
    <Toolbar
      title="Inbox"
      scrolled={false}
      menuOpen={false}
      onSearch={vi.fn<() => void>()}
      onMenu={vi.fn<() => void>()}
    />,
  )
  expect(screen.getByRole('banner')).toHaveAttribute('data-scrolled', 'false')
  expect(screen.getByText('Inbox')).toHaveAttribute('aria-hidden', 'true')
  rerender(
    <Toolbar
      title="Inbox"
      scrolled
      menuOpen={false}
      onSearch={vi.fn<() => void>()}
      onMenu={vi.fn<() => void>()}
    />,
  )
  expect(screen.getByRole('banner')).toHaveAttribute('data-scrolled', 'true')
  expect(screen.getByText('Inbox')).toHaveAttribute('aria-hidden', 'false')
})

test('the search box asks to search and hints the shortcut', async () => {
  const user = userEvent.setup()
  const props = mount()
  const search = screen.getByRole('button', { name: 'Search' })
  expect(search).toHaveTextContent('⌘K')
  await user.click(search)
  expect(props.onSearch).toHaveBeenCalledOnce()
})

test('back and forward use the browser history', async () => {
  const back = vi.spyOn(window.history, 'back').mockImplementation(() => undefined)
  const forward = vi.spyOn(window.history, 'forward').mockImplementation(() => undefined)
  const user = userEvent.setup()
  mount()
  await user.click(screen.getByRole('button', { name: 'Back' }))
  await user.click(screen.getByRole('button', { name: 'Forward' }))
  expect(back).toHaveBeenCalledOnce()
  expect(forward).toHaveBeenCalledOnce()
})

test('carries the theme switch and a menu button that says whether the sheet is open', async () => {
  const user = userEvent.setup()
  const props = mount({ menuOpen: true })
  expect(screen.getByRole('button', { name: /Switch to (dark|light) mode/ })).toBeInTheDocument()
  const menu = screen.getByRole('button', { name: 'Menu' })
  expect(menu).toHaveAttribute('aria-expanded', 'true')
  await user.click(menu)
  expect(props.onMenu).toHaveBeenCalledOnce()
})

test('useScrolled turns true once the content has moved past the threshold', () => {
  const element = document.createElement('div')
  const ref = { current: element }
  const { result } = renderHook(() => useScrolled(ref, 56))
  expect(result.current).toBe(false)
  element.scrollTop = 40
  fireEvent.scroll(element)
  expect(result.current).toBe(false)
  element.scrollTop = 100
  fireEvent.scroll(element)
  expect(result.current).toBe(true)
  element.scrollTop = 0
  fireEvent.scroll(element)
  expect(result.current).toBe(false)
})

test('useScrolled with nothing to watch stays false', () => {
  const { result } = renderHook(() => useScrolled({ current: null }))
  expect(result.current).toBe(false)
})
