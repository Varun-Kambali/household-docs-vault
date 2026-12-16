/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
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
    onSearch: vi.fn<() => void>(),
    ...over,
  }
  render(<Toolbar {...props} />)
  return props
}

test('shows the screen title only once scrolled', () => {
  const { rerender } = render(
    <Toolbar title="Inbox" scrolled={false} onSearch={vi.fn<() => void>()} />,
  )
  expect(screen.getByRole('banner')).toHaveAttribute('data-scrolled', 'false')
  expect(screen.getByText('Inbox')).toHaveAttribute('aria-hidden', 'true')
  rerender(<Toolbar title="Inbox" scrolled onSearch={vi.fn<() => void>()} />)
  expect(screen.getByRole('banner')).toHaveAttribute('data-scrolled', 'true')
  expect(screen.getByText('Inbox')).toHaveAttribute('aria-hidden', 'false')
})

test('the search box asks to search and hints the shortcut', async () => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel')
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

test('carries the theme switch and the Back control it is given', () => {
  mount({ back: <button type="button">Back control</button> })
  expect(screen.getByRole('button', { name: /Switch to (dark|light) mode/ })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Back control' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Menu' })).not.toBeInTheDocument()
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

test('at the phone width the toolbar has no search box, Add button, history buttons, scrolled state or title', () => {
  const { container } = render(
    <Toolbar
      title="Inbox"
      scrolled
      onSearch={vi.fn<() => void>()}
      phone
      back={<button type="button">Back control</button>}
    />,
  )
  expect(screen.queryByRole('button', { name: 'Search' })).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Add' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Forward' })).not.toBeInTheDocument()
  expect(container.querySelector('.tool-title')).not.toBeInTheDocument()
  expect(screen.getByRole('banner')).not.toHaveAttribute('data-scrolled')
  expect(screen.getByRole('button', { name: 'Back control' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Switch to (dark|light) mode/ })).toBeInTheDocument()
})

test('on a wide screen the toolbar keeps the search box, Add button and the history buttons', () => {
  mount()
  expect(screen.getByRole('button', { name: 'Search' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Add' })).toHaveAttribute('href', '/add')
  expect(screen.getByRole('button', { name: 'Forward' })).toBeInTheDocument()
})

test('shortcut hints show with a fine pointer and hide with a coarse one', () => {
  const platform = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel')
  mount()
  const search = screen.getByRole('button', { name: 'Search' })
  expect(search).toHaveAttribute('aria-keyshortcuts', 'Meta+K Control+K')
  const kbd = search.querySelector('kbd.kbd-hint')
  expect(kbd).not.toBeNull()
  expect(kbd).toHaveAttribute('aria-hidden', 'true')
  expect(kbd).toHaveTextContent('⌘K')

  platform.mockReturnValue('Win32')
  const { container } = render(
    <Toolbar title="Inbox" scrolled={false} onSearch={vi.fn<() => void>()} />,
  )
  const nonApple = container.querySelector('button.tool-search')
  expect(nonApple).toHaveAttribute('aria-keyshortcuts', 'Meta+K Control+K')
  expect(nonApple?.querySelector('kbd.kbd-hint')).toHaveTextContent('Ctrl K')

  const css = readFileSync(join(import.meta.dirname, '../styles/app.css'), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  )
  expect(css).toMatch(/\.kbd-hint\s*\{[^}]*display:\s*inline-block/)
  const coarse = /@media \(pointer: coarse\)\s*\{([\s\S]*?)\n\}/.exec(css)
  expect(coarse).not.toBeNull()
  expect(coarse![1]).toMatch(/\.kbd-hint\s*\{[^}]*display:\s*none/)
})
