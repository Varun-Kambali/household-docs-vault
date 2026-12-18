import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'

import { BackControl } from './BackControl.tsx'
import { canGoBack, navigate } from './location.ts'
import { parseRoute } from './route.ts'

beforeEach(() => window.history.replaceState(null, '', '/'))

const here = () => parseRoute(window.location.pathname, window.location.search)

describe('the Back control', () => {
  test('hidden on tab routes and shown on deeper routes', async () => {
    const user = userEvent.setup()
    for (const route of [
      { name: 'home' },
      { name: 'search', q: '' },
      { name: 'add' },
      { name: 'coming' },
    ] as const) {
      const view = render(<BackControl route={route} />)
      expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument()
      view.unmount()
    }
    for (const route of [
      { name: 'person', id: 'p1' },
      { name: 'area', area: 'insurance' },
      { name: 'doc', id: 'doc-pdf', page: 1, lines: null },
      { name: 'inbox' },
      { name: 'devices' },
      { name: 'notfound' },
    ] as const) {
      const view = render(<BackControl route={route} />)
      expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument()
      view.unmount()
    }
    navigate('/search?q=policy')
    navigate('/doc/doc-pdf?page=1')
    render(<BackControl route={here()} />)
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await vi.waitFor(() =>
      expect(window.location.pathname + window.location.search).toBe('/search?q=policy'),
    )
  })

  test('with no history in the app, a doc goes Home', async () => {
    const user = userEvent.setup()
    window.history.replaceState(null, '', '/doc/doc-pdf')
    render(<BackControl route={here()} />)
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(window.location.pathname).toBe('/')
  })

  test('a person and an area go Home when nothing came before them', async () => {
    const user = userEvent.setup()
    for (const address of ['/people/p1', '/area/insurance']) {
      window.history.replaceState(null, '', address)
      const view = render(<BackControl route={here()} />)
      await user.click(screen.getByRole('button', { name: 'Back' }))
      expect(window.location.pathname).toBe('/')
      view.unmount()
    }
  })

  test('the app knows whether it has an earlier screen of its own', () => {
    expect(canGoBack()).toBe(false)
    navigate('/inbox')
    expect(canGoBack()).toBe(true)
    // An address that replaces the current one is not a step to go back to.
    window.history.replaceState(null, '', '/')
    navigate('/inbox', { replace: true })
    expect(canGoBack()).toBe(false)
  })
})
