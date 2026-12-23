/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { BottomBar } from './BottomBar.tsx'
import type { Route } from './route.ts'

beforeEach(() => window.history.replaceState(null, '', '/'))
afterEach(() => vi.unstubAllGlobals())

function mount(over: Partial<Parameters<typeof BottomBar>[0]> = {}) {
  const props = {
    route: { name: 'home' } as Route,
    menuOpen: false,
    onMenu: vi.fn<() => void>(),
    ...over,
  }
  render(<BottomBar {...props} />)
  return props
}

describe('the bottom bar', () => {
  test('five places with names, the current one marked aria-current="page"', () => {
    mount({ route: { name: 'coming' } })
    const bar = screen.getByRole('navigation', { name: 'Main' })
    const names = [...bar.querySelectorAll('a, button')].map((el) => el.textContent)
    expect(names).toEqual(['Home', 'Search', 'Add', 'Coming up', 'Menu'])
    const current = within(bar).getAllByRole('link', { current: 'page' })
    expect(current).toHaveLength(1)
    expect(current[0]).toHaveTextContent('Coming up')
  })

  test('Add is current on the add screen and Search on search', () => {
    const view = render(
      <BottomBar route={{ name: 'add' }} menuOpen={false} onMenu={() => undefined} />,
    )
    expect(screen.getByRole('link', { current: 'page' })).toHaveTextContent('Add')
    view.rerender(
      <BottomBar route={{ name: 'search', q: '' }} menuOpen={false} onMenu={() => undefined} />,
    )
    expect(screen.getByRole('link', { current: 'page' })).toHaveTextContent('Search')
  })

  test('a screen that is none of the five marks none of them', () => {
    mount({ route: { name: 'inbox' } })
    expect(screen.queryByRole('link', { current: 'page' })).not.toBeInTheDocument()
  })

  test('the current place is marked by a box around its icon, and aria-current', () => {
    mount({ route: { name: 'add' } })
    const bar = screen.getByRole('navigation', { name: 'Main' })
    const current = within(bar).getByRole('link', { current: 'page' })
    expect(current).toHaveAttribute('data-current', 'true')
    const iconBox = current.querySelector('.bar-icon')
    expect(iconBox).not.toBeNull()
    expect(iconBox!.querySelector('svg.ic')).not.toBeNull()
    const phoneCss = readFileSync(join(import.meta.dirname, '../styles/phone.css'), 'utf8')
    expect(phoneCss).toMatch(
      /\.bar-place\[data-current='true'\]\s+\.bar-icon\s*\{[^}]*background:\s*var\(--color-brand-soft\)/,
    )
    expect(phoneCss).not.toMatch(/\.bar-place\[data-current='true'\]\s*\{[^}]*background:/)
  })

  test('the label of the current place sits below its box', () => {
    mount({ route: { name: 'search', q: '' } })
    const bar = screen.getByRole('navigation', { name: 'Main' })
    const current = within(bar).getByRole('link', { current: 'page' })
    const iconBox = current.querySelector('.bar-icon')
    const word = current.querySelector('.bar-word')
    expect(iconBox).not.toBeNull()
    expect(word).not.toBeNull()
    expect(word).toHaveTextContent('Search')
    // Structure: the box wraps only .bar-icon, and the label sits below it outside the box.
    expect(iconBox).not.toContainElement(word as HTMLElement)
    expect(iconBox!.nextElementSibling).toBe(word)
    expect(current.children[0]).toBe(iconBox)
    expect(current.children[1]).toBe(word)
    const phoneCss = readFileSync(join(import.meta.dirname, '../styles/phone.css'), 'utf8')
    expect(phoneCss).toMatch(/\.bar-place\s*\{[^}]*flex-direction:\s*column/)
    expect(phoneCss).toMatch(
      /\.bar-icon\s*\{[^}]*width:\s*min\(var\(--bar-box-width\), 100%\)[^}]*height:\s*var\(--space-6\)/,
    )
  })

  test('Search is a link to /search', async () => {
    const user = userEvent.setup()
    mount()
    await user.click(screen.getByRole('link', { name: 'Search' }))
    expect(window.location.pathname).toBe('/search')
  })

  test('each link goes to its screen and Menu asks for the sheet', async () => {
    const user = userEvent.setup()
    const props = mount()
    await user.click(screen.getByRole('link', { name: 'Add' }))
    expect(window.location.pathname).toBe('/add')
    await user.click(screen.getByRole('link', { name: 'Coming up' }))
    expect(window.location.pathname).toBe('/coming-up')
    await user.click(screen.getByRole('link', { name: 'Home' }))
    expect(window.location.pathname).toBe('/')
    const menu = screen.getByRole('button', { name: 'Menu' })
    expect(menu).toHaveAttribute('aria-expanded', 'false')
    await user.click(menu)
    expect(props.onMenu).toHaveBeenCalledOnce()
  })

  test('pressing Menu focuses it, so the sheet can give the focus back to it', async () => {
    const user = userEvent.setup()
    mount()
    const menu = screen.getByRole('button', { name: 'Menu' })
    await user.click(menu)
    expect(menu).toHaveFocus()
  })

  test('Menu says when its sheet is open', () => {
    mount({ menuOpen: true })
    expect(screen.getByRole('button', { name: 'Menu' })).toHaveAttribute('aria-expanded', 'true')
  })

  test('held papers: a count on Add and its name says how many wait, with no extra row', () => {
    const view = render(
      <BottomBar route={{ name: 'home' }} held={2} menuOpen={false} onMenu={() => undefined} />,
    )
    const add = screen.getByRole('link', { name: 'Add, 2 papers waiting' })
    expect(add).toHaveTextContent('2')
    expect(screen.getAllByRole('navigation')).toHaveLength(1)
    view.rerender(
      <BottomBar route={{ name: 'home' }} held={1} menuOpen={false} onMenu={() => undefined} />,
    )
    expect(screen.getByRole('link', { name: 'Add, 1 paper waiting' })).toBeInTheDocument()
    view.rerender(
      <BottomBar route={{ name: 'home' }} held={0} menuOpen={false} onMenu={() => undefined} />,
    )
    expect(screen.getByRole('link', { name: 'Add' })).not.toHaveTextContent(/\d/)
  })

  test('the bar is hidden while the keyboard is open', () => {
    const viewport = Object.assign(new EventTarget(), {
      width: 393,
      height: 800,
      offsetTop: 0,
      scale: 1,
    })
    vi.stubGlobal('visualViewport', viewport)
    vi.stubGlobal('innerHeight', 800)
    vi.stubGlobal('innerWidth', 393)
    mount()
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument()
    const input = document.createElement('input')
    document.body.append(input)
    act(() => input.focus())
    act(() => {
      viewport.height = 480
      viewport.dispatchEvent(new Event('resize'))
    })
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument()
    act(() => input.blur())
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument()
    input.remove()
  })
})
