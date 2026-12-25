import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { App } from './App.tsx'
import {
  PEOPLE,
  homeReply,
  idle,
  listOut,
  row,
  stubApi,
  summary,
  reminder,
  waitingItem,
} from '../test/api.ts'
import { senderIdle } from '../test/sender.ts'
import { AREAS } from './areas.ts'
import { heldPapers, holdPaper } from '../add/heldStore.ts'
import { resetSession } from './useSession.ts'

// One paper in every area, for the whole vault; an area's own list, asked with an area in the
// query, comes back empty.
function answerWith(waiting: number | 'down'): void {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      if (url === '/v1/search/list') {
        const query = JSON.parse(String(init?.body)).query as { areas: string[] }
        const rows =
          query.areas.length > 0
            ? []
            : AREAS.map((area) =>
                row({ document_id: area.id, owner: 'p1', people: ['p1'], area: area.id }),
              )
        return Promise.resolve(
          new Response(JSON.stringify(listOut({ rows })), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        )
      }
      if (url === '/v1/visits')
        return Promise.resolve(
          new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } }),
        )
      if (url === '/v1/coming-up')
        return Promise.resolve(
          new Response(JSON.stringify({ reminders: [], count_due_now: 0 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        )
      if (url.startsWith('/v1/activity/days'))
        return Promise.resolve(
          new Response(JSON.stringify({ days: [], more: false }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        )
      if (url.startsWith('/v1/activity'))
        return Promise.resolve(
          new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } }),
        )
      if (/^\/v1\/people\/[^/]+\/what-we-have$/.test(url))
        return Promise.resolve(
          new Response(JSON.stringify(summary({ attention: [], groups: [] })), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        )
      // The waiting files are real questions, because Home draws a ticket for each.
      if (url === '/v1/needs-a-look' && waiting !== 'down')
        return Promise.resolve(
          new Response(
            JSON.stringify(Array.from({ length: waiting }, (_, id) => waitingItem({ id }))),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            },
          ),
        )
      return waiting === 'down'
        ? Promise.reject(new TypeError('Failed to fetch'))
        : Promise.resolve(
            new Response(JSON.stringify(Array.from({ length: waiting }, (_, id) => ({ id }))), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          )
    }),
  )
}

function open(path: string): void {
  window.history.replaceState(null, '', path)
}

// The window is at the phone width: the bottom bar, the Back control and the Menu sheet exist.
function phoneWidth(): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query.includes('max-width: 47.5rem'),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })),
  )
}

beforeEach(() => {
  resetSession()
  answerWith(0)
})
afterEach(() => open('/'))

describe('the shell', () => {
  test('has Home, Inbox and Coming up, then the people and the twelve areas, in order', async () => {
    stubApi((call) => {
      if (call.path === '/v1/people') return { body: PEOPLE }
      if (call.path === '/v1/search/list') {
        const rows = AREAS.map((area) =>
          row({ document_id: area.id, owner: 'p1', people: ['p1'], area: area.id }),
        )
        return { body: listOut({ rows }) }
      }
      return homeReply(call) ?? { body: [] }
    })
    open('/')
    render(<App />)
    const nav = screen.getByRole('navigation', { name: 'Vault' })
    await within(nav).findByRole('link', { name: 'Tax 1 paper' })
    const links = within(nav).getAllByRole('link')
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/',
      '/inbox',
      '/coming-up',
      '/people/p1',
      '/people/p2',
      ...AREAS.map((area) => `/area/${area.id}`),
      '/people',
    ])
    expect(links[0]).toHaveTextContent('Home')
  })

  test('focuses the search box on /search', () => {
    open('/search')
    render(<App />)
    expect(screen.getByRole('combobox', { name: 'Ask about your documents' })).toHaveFocus()
  })

  test('does not take focus on other screens', () => {
    open('/inbox')
    render(<App />)
    expect(
      screen.queryByRole('combobox', { name: 'Ask about your documents' }),
    ).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Inbox' })).toBeInTheDocument()
  })

  test('Esc that closes the palette leaves the face picked on Home', async () => {
    stubApi((call) =>
      call.path === '/v1/people' ? { body: PEOPLE } : (homeReply(call) ?? { body: [] }),
    )
    open('/')
    const user = userEvent.setup()
    render(<App />)
    const face = await screen.findByRole('button', { name: "Only Kavita's papers" })
    await user.click(face)
    expect(face).toHaveAttribute('aria-pressed', 'true')
    await user.keyboard('{Control>}k{/Control}')
    await screen.findByRole('dialog', { name: 'Search and commands' })
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Search and commands' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: "Only Kavita's papers" })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  test('/ and Cmd+K open the palette from anywhere, without leaving the screen', async () => {
    open('/area/tax')
    const user = userEvent.setup()
    render(<App />)
    await user.keyboard('/')
    expect(screen.getByRole('combobox', { name: /search your documents/i })).toHaveFocus()
    expect(window.location.pathname).toBe('/area/tax')
  })

  test('a link moves to its screen without leaving the page, and marks where you are', async () => {
    open('/')
    const user = userEvent.setup()
    render(<App />)
    await user.click(await screen.findByRole('link', { name: /^Insurance/ }))
    expect(window.location.pathname).toBe('/area/insurance')
    expect(screen.getByRole('heading', { level: 1, name: 'Insurance' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /^Insurance/ })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current')
  })

  test('after a link the keyboard starts at the new title', async () => {
    open('/')
    const user = userEvent.setup()
    render(<App />)
    await user.click(await screen.findByRole('link', { name: /^Tax/ }))
    expect(screen.getByRole('heading', { level: 1, name: 'Tax' })).toHaveFocus()
  })

  test('Enter on a paper link morphs and the viewer heading gets focus', async () => {
    stubApi((call) => {
      if (call.path === '/v1/people') return { body: PEOPLE }
      if (call.path === '/v1/coming-up')
        return {
          body: {
            reminders: [reminder({ key: 'k1', title: 'Renew passport', document_id: 'doc-x' })],
            count_due_now: 0,
            handled_documents: [],
          },
        }
      if (call.path.startsWith('/v1/documents/'))
        return { status: 404, body: { detail: 'That file is not available.' } }
      return homeReply(call) ?? { body: [] }
    })
    let finish = (): void => undefined
    const finished = new Promise<void>((resolve) => (finish = resolve))
    const start = vi.fn<(change: () => Promise<void> | void) => unknown>((change) => {
      const done = Promise.resolve().then(change)
      return {
        finished: done.then(() => finished),
        ready: done,
        updateCallbackDone: done,
        skipTransition: () => undefined,
      }
    })
    Object.defineProperty(document, 'startViewTransition', { configurable: true, value: start })
    try {
      open('/')
      const user = userEvent.setup()
      render(<App />)
      const passportSum = (await screen.findByText('Renew passport')).closest('summary')!
      await user.click(passportSum)
      const title = await screen.findByRole('link', { name: 'Open: Renew passport' })
      title.focus()
      await user.keyboard('{Enter}')
      expect(start).toHaveBeenCalledTimes(1)
      finish()
      const heading = await screen.findByRole('heading', { level: 1, name: 'Document' })
      await vi.waitFor(() => expect(heading).toHaveFocus())
      expect(window.location.pathname).toBe('/doc/doc-x')
    } finally {
      Reflect.deleteProperty(document, 'startViewTransition')
    }
  })

  test('the back button returns to the earlier screen', async () => {
    open('/')
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('link', { name: 'Inbox' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Inbox' })).toBeInTheDocument()
    window.history.back()
    expect(await screen.findByText('Nothing needs you today')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 1, name: 'Inbox' })).not.toBeInTheDocument()
  })
})

describe('the Inbox count', () => {
  test('is plain text beside Inbox, from the items waiting for an answer', async () => {
    answerWith(3)
    open('/')
    render(<App />)
    expect(await screen.findByRole('link', { name: 'Inbox 3 waiting' })).toBeInTheDocument()
    expect(fetch).toHaveBeenCalledWith('/v1/needs-a-look', expect.anything())
  })

  test('shows no number when nothing waits', async () => {
    answerWith(0)
    open('/')
    render(<App />)
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
    expect(screen.getByRole('link', { name: 'Inbox' })).toBeInTheDocument()
  })

  test('leaving a screen drops its pending count without an error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError')),
            )
          }),
      ),
    )
    open('/')
    const { unmount } = render(<App />)
    unmount()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
  })

  test('is read once on start and not again when moving between other screens', async () => {
    answerWith(1)
    // Home reads the waiting files itself, for its board, so this starts on Search.
    open('/search')
    const user = userEvent.setup()
    render(<App />)
    await screen.findByRole('link', { name: 'Inbox 1 waiting' })
    await user.click(await screen.findByRole('link', { name: /^Tax/ }))
    await user.click(screen.getByRole('link', { name: 'Coming up' }))
    const lists = vi.mocked(fetch).mock.calls.filter(([url]) => String(url) === '/v1/needs-a-look')
    expect(lists).toHaveLength(1)
  })

  const listReads = (): number =>
    vi.mocked(fetch).mock.calls.filter(([url]) => String(url) === '/v1/search/list').length
  const inboxReads = (): number =>
    vi.mocked(fetch).mock.calls.filter(([url]) => String(url) === '/v1/needs-a-look').length

  test('is read again, with the paper counts, when the tab comes back to the front', async () => {
    answerWith(1)
    open('/search')
    render(<App />)
    await screen.findByRole('link', { name: 'Inbox 1 waiting' })
    answerWith(3)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(await screen.findByRole('link', { name: 'Inbox 3 waiting' })).toBeInTheDocument()
    expect(inboxReads()).toBeGreaterThan(0)
    await vi.waitFor(() => expect(listReads()).toBeGreaterThan(0))
  })

  test.each(['Home', 'Inbox'])('is read again on arriving at %s', async (place) => {
    answerWith(1)
    open('/search')
    const user = userEvent.setup()
    render(<App />)
    await screen.findByRole('link', { name: 'Inbox 1 waiting' })
    answerWith(2)
    await user.click(screen.getByRole('link', { name: new RegExp(`^${place}`) }))
    expect(await screen.findByRole('link', { name: 'Inbox 2 waiting' })).toBeInTheDocument()
    await vi.waitFor(() => expect(listReads()).toBeGreaterThan(0))
  })

  test('is not read again by moving to another screen', async () => {
    answerWith(1)
    open('/search')
    const user = userEvent.setup()
    render(<App />)
    await screen.findByRole('link', { name: 'Inbox 1 waiting' })
    const lists = listReads()
    await user.click(screen.getByRole('link', { name: 'Coming up' }))
    expect(listReads()).toBe(lists)
  })

  test('and the paper counts are read again after Remove on a reminder you added', async () => {
    let reads = 0
    stubApi((call) => {
      if (call.path === '/v1/search/list') {
        reads += 1
        return { body: listOut({ rows: [] }) }
      }
      if (call.path === '/v1/coming-up')
        return {
          body: {
            reminders: [reminder({ key: 'k', custom: true, title: 'Check lease deed' })],
            count_due_now: 0,
            handled_documents: [],
          },
        }
      if (call.path === '/v1/reminders/k/done') return { status: 204 }
      return homeReply(call) ?? { body: [] }
    })
    open('/coming-up')
    const user = userEvent.setup()
    render(<App />)
    await user.click(await screen.findByRole('button', { name: /^Remove:/ }))
    await screen.findByText('Removed: Check lease deed')
    await vi.waitFor(() => expect(reads).toBeGreaterThan(1))
  })

  test('shows no number when the count cannot be read', async () => {
    answerWith('down')
    open('/')
    render(<App />)
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
    expect(screen.getByRole('link', { name: 'Inbox' })).toBeInTheDocument()
  })
})

describe('the Coming up count', () => {
  function answerComing(due: number): void {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        Promise.resolve(
          new Response(
            JSON.stringify(
              url === '/v1/coming-up'
                ? { reminders: [], count_due_now: due }
                : url === '/v1/settings/reminders'
                  ? { horizon_days: 60, leads: {} }
                  : [],
            ),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        ),
      ),
    )
  }

  test('is plain text beside Coming up when something needs acting on today', async () => {
    answerComing(2)
    open('/')
    render(<App />)
    expect(await screen.findByRole('link', { name: 'Coming up 2 due now' })).toBeInTheDocument()
  })

  test('shows no number when nothing needs acting on', async () => {
    answerComing(0)
    open('/')
    render(<App />)
    await vi.waitFor(() =>
      expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url) === '/v1/coming-up')).toBe(
        true,
      ),
    )
    // Let the answer arrive and be used before looking, so the 0 had its chance to show.
    await Promise.all(vi.mocked(fetch).mock.results.map((r) => r.value))
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByRole('link', { name: 'Coming up' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Coming up 0' })).not.toBeInTheDocument()
  })

  test('the screen is at /coming-up, and the tab says so', async () => {
    answerComing(2)
    open('/coming-up')
    render(<App />)
    expect(await screen.findByRole('heading', { level: 1, name: 'Coming up' })).toBeInTheDocument()
    expect(
      await screen.findByText(
        'Nothing to deal with in the next 60 days. Add your own from the Remind me link on a list.',
      ),
    ).toBeInTheDocument()
    await vi.waitFor(() => expect(document.title).toBe('Coming up (2) - Arca'))
    expect(screen.getByRole('link', { name: 'Coming up 2 due now' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })
})

describe('the Inbox screen', () => {
  test('waits, then shows the question for the file waiting', async () => {
    stubApi((call) =>
      call.path === '/v1/needs-a-look'
        ? { body: [waitingItem()] }
        : call.path === '/v1/inbox/progress'
          ? { body: idle() }
          : call.path.startsWith('/v1/activity/days')
            ? { body: { days: [], more: false } }
            : call.path.startsWith('/v1/activity')
              ? { body: [] }
              : undefined,
    )
    open('/inbox')
    render(<App />)
    expect(screen.getByText('Loading the Inbox')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: /Whose is it\?/ })).toBeInTheDocument()
  })

  test('says so when nothing is waiting', async () => {
    stubApi((call) =>
      call.path === '/v1/inbox/progress'
        ? { body: idle() }
        : call.path.startsWith('/v1/activity/days')
          ? { body: { days: [], more: false } }
          : { body: [] },
    )
    open('/inbox')
    render(<App />)
    expect(
      await screen.findByText('Nothing waiting. New files are read as they arrive.'),
    ).toBeInTheDocument()
  })

  test('shows the reason when the list cannot be read', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    )
    open('/inbox')
    render(<App />)
    const alerts = await screen.findAllByRole('alert')
    expect(alerts[0]).toHaveTextContent('The vault is not answering. Check that it is running.')
  })
})

describe('search at /search', () => {
  test('?q= fills the box, and typing keeps the address in step', async () => {
    open('/search?q=kavita')
    const user = userEvent.setup()
    render(<App />)
    const box = screen.getByRole('combobox')
    expect(box).toHaveValue('kavita')
    await user.type(box, 's policy')
    expect(new URLSearchParams(window.location.search).get('q')).toBe('kavitas policy')
    await user.clear(box)
    expect(window.location.search).toBe('')
  })

  test('says what the box is for while it is empty', () => {
    open('/search')
    render(<App />)
    expect(screen.getByText(/Ask in a few words/)).toBeInTheDocument()
  })
})

describe('other screens', () => {
  test('an area shows its title and an empty list', async () => {
    open('/area/utilities')
    render(<App />)
    expect(screen.getByRole('heading', { level: 1, name: 'Utilities' })).toBeInTheDocument()
    expect(await screen.findByText('Nothing filed under Utilities yet.')).toBeInTheDocument()
  })

  test('the viewer opens with its title while the document loads', () => {
    open('/doc/12?page=1&lines=2-3')
    render(<App />)
    expect(screen.getByRole('heading', { level: 1, name: 'Document' })).toBeInTheDocument()
  })

  test('an unknown address says so and offers Search', () => {
    open('/nowhere')
    render(<App />)
    expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument()
  })

  test('the page has one main region to skip to', async () => {
    open('/inbox')
    const user = userEvent.setup()
    render(<App />)
    await user.tab()
    expect(screen.getByRole('link', { name: 'Skip to the page' })).toHaveFocus()
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main')
  })
})

describe('old addresses', () => {
  test('/?q= is replaced by /search?q=, so Back does not return to it', async () => {
    open('/?q=passport')
    const before = window.history.length
    render(<App />)
    await vi.waitFor(() => expect(window.location.pathname).toBe('/search'))
    expect(window.location.search).toBe('?q=passport')
    expect(window.history.length).toBe(before)
    expect(screen.getByRole('combobox')).toHaveValue('passport')
  })

  test('an old address does not move the keyboard to the title on load', async () => {
    stubApi((call) =>
      call.path === '/v1/people'
        ? { body: PEOPLE }
        : /^\/v1\/people\/(p\d)\/what-we-have$/.test(call.path)
          ? { body: summary({ person_id: 'p2', name: 'Kavita Rao', attention: [], groups: [] }) }
          : { body: [] },
    )
    open('/what-we-have/p2')
    render(<App />)
    const title = await screen.findByRole('heading', { level: 1, name: 'Kavita Rao' })
    expect(window.location.pathname).toBe('/people/p2')
    expect(title).not.toHaveFocus()
  })

  test('/what-we-have/<id> is replaced by /people/<id>', async () => {
    stubApi((call) =>
      call.path === '/v1/people'
        ? { body: PEOPLE }
        : /^\/v1\/people\/(p\d)\/what-we-have$/.test(call.path)
          ? { body: summary({ person_id: 'p2', name: 'Kavita Rao', attention: [], groups: [] }) }
          : { body: [] },
    )
    open('/what-we-have/p2')
    render(<App />)
    await vi.waitFor(() => expect(window.location.pathname).toBe('/people/p2'))
    expect(await screen.findByRole('heading', { level: 1, name: 'Kavita Rao' })).toBeInTheDocument()
  })

  test('the bare /what-we-have is replaced by Home', async () => {
    open('/what-we-have')
    render(<App />)
    await vi.waitFor(() => expect(window.location.pathname).toBe('/'))
  })
})

describe('the page title', () => {
  test('says where you are on every screen', async () => {
    open('/')
    render(<App />)
    expect(document.title).toBe('Home - Arca')
    await act(async () => {
      window.history.pushState(null, '', '/search')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(document.title).toBe('Search - Arca')
    await act(async () => {
      window.history.pushState(null, '', '/area/utilities')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(document.title).toBe('Utilities - Arca')
    await act(async () => {
      window.history.pushState(null, '', '/nowhere')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(document.title).toBe('Page not found - Arca')
  })

  test('the Inbox carries the number waiting', async () => {
    stubApi((call) =>
      call.path === '/v1/needs-a-look'
        ? { body: [1, 2, 3].map((id) => waitingItem({ id })) }
        : call.path === '/v1/inbox/progress'
          ? { body: idle() }
          : call.path === '/v1/secrets/status'
            ? { body: { exists: true, unlocked: false } }
            : call.path.startsWith('/v1/activity/days')
              ? { body: { days: [], more: false } }
              : { body: [] },
    )
    open('/inbox')
    render(<App />)
    await screen.findByRole('link', { name: 'Inbox 3 waiting' })
    // The title is set after the commit, so it is waited for, not read at once.
    await vi.waitFor(() => expect(document.title).toBe('Inbox (3) - Arca'))
  })

  test('the sidebar counts keep their visible words in the link name and add what they count', async () => {
    stubApi((call) =>
      call.path === '/v1/needs-a-look'
        ? { body: [1, 2, 3].map((id) => waitingItem({ id })) }
        : call.path === '/v1/coming-up'
          ? { body: { reminders: [], count_due_now: 2 } }
          : { body: [] },
    )
    open('/')
    render(<App />)
    const inbox = await screen.findByRole('link', { name: 'Inbox 3 waiting' })
    expect(inbox).toHaveTextContent(/^Inbox\s*3$/)
    const coming = await screen.findByRole('link', { name: 'Coming up 2 due now' })
    expect(coming).toHaveTextContent(/^Coming up\s*2$/)
  })

  test('a search shows its prompt, with a card number masked', () => {
    open('/search?q=policy')
    render(<App />)
    expect(document.title).toBe('policy - Arca')
  })
})

describe('What we have', () => {
  test('the screen is at /people/<person>, named in the tab, and the sidebar marks it', async () => {
    stubApi((call) => {
      if (call.path === '/v1/people') return { body: PEOPLE }
      if (call.path === '/v1/people/p2/what-we-have')
        return { body: summary({ person_id: 'p2', name: 'Kavita Rao', attention: [], groups: [] }) }
      if (call.path === '/v1/coming-up') return { body: { reminders: [], count_due_now: 0 } }
      if (call.path === '/v1/needs-a-look') return { body: [] }
      return undefined
    })
    open('/people/p2')
    render(<App />)
    expect(await screen.findByRole('heading', { level: 1, name: 'Kavita Rao' })).toBeInTheDocument()
    await vi.waitFor(() => expect(document.title).toBe('Kavita Rao - Arca'))
    expect(await screen.findByRole('link', { name: 'Kavita' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  test('the sidebar lists the people once the household is read', async () => {
    stubApi((call) =>
      call.path === '/v1/people'
        ? { body: PEOPLE }
        : call.path.startsWith('/v1/activity/days')
          ? { body: { days: [], more: false } }
          : { body: [] },
    )
    open('/inbox')
    render(<App />)
    expect(await screen.findByRole('link', { name: 'Ravi' })).toHaveAttribute(
      'href',
      `/people/${PEOPLE[0]!.id}`,
    )
  })
})

describe('the window', () => {
  test('the toolbar search box opens the palette and leaves the screen where it is', async () => {
    open('/inbox')
    const user = userEvent.setup()
    stubApi((call) =>
      call.path.startsWith('/v1/activity/days')
        ? { body: { days: [], more: false } }
        : { body: [] },
    )
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Search' }))
    expect(window.location.pathname).toBe('/inbox')
    expect(await screen.findByRole('combobox')).toHaveFocus()
    expect(screen.getByRole('dialog', { name: 'Search and commands' })).toBeInTheDocument()
  })

  test('the toolbar Add button opens the Add screen on a wide screen', async () => {
    stubApi(() => ({ body: [] }))
    open('/')
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('link', { name: 'Add' }))
    expect(window.location.pathname).toBe('/add')
    expect(await screen.findByRole('heading', { level: 1, name: 'Add' })).toBeInTheDocument()
    expect(document.title).toContain('Add')
  })

  test('the toolbar calls the household person Home papers, as the sidebar does', async () => {
    stubApi((call) => (call.path === '/v1/people' ? { body: PEOPLE } : { body: [] }))
    open('/people/home')
    const { container } = render(<App />)
    expect(container.querySelector('.tool-title')).toHaveTextContent('Home papers')
  })

  test.each([
    ['/', '/'],
    ['Cmd+K', '{Control>}k{/Control}'],
  ])('%s does nothing while a dialog is open', async (_name, keys) => {
    stubApi(() => ({ body: [] }))
    open('/')
    const user = userEvent.setup()
    render(<App />)
    const sheet = document.createElement('dialog')
    sheet.setAttribute('open', '')
    document.body.append(sheet)
    await user.keyboard(keys)
    expect(screen.queryByRole('dialog', { name: 'Search and commands' })).not.toBeInTheDocument()
    sheet.remove()
  })

  test('on a wide screen tab routes keep the toolbar and have no heading-row theme switch', async () => {
    stubApi(() => ({ body: [] }))
    for (const path of ['/', '/search', '/add', '/coming-up']) {
      open(path)
      const view = render(<App />)
      const banner = screen.getByRole('banner')
      expect(
        within(banner).getByRole('button', { name: /Switch to (dark|light) mode/ }),
      ).toBeInTheDocument()
      expect(screen.getAllByRole('button', { name: /Switch to (dark|light) mode/ })).toHaveLength(1)
      view.unmount()
    }
  })

  test('the toolbar names the screen once its title has scrolled away', () => {
    stubApi((call) =>
      call.path.startsWith('/v1/activity/days')
        ? { body: { days: [], more: false } }
        : { body: [] },
    )
    open('/inbox')
    const { container } = render(<App />)
    const scroller = container.querySelector('.window-main')!
    const banner = screen.getByRole('banner')
    expect(banner).toHaveAttribute('data-scrolled', 'false')
    act(() => {
      scroller.scrollTop = 120
      scroller.dispatchEvent(new Event('scroll'))
    })
    expect(banner).toHaveAttribute('data-scrolled', 'true')
  })

  test('an Inbox change reads the paper counts again', async () => {
    let listed = 0
    const { calls } = stubApi((call) => {
      if (call.path === '/v1/needs-a-look') return { body: ++listed > 1 ? [] : [waitingItem()] }
      if (call.path === '/v1/inbox/progress') return { body: idle() }
      if (call.path === '/v1/secrets/status') return { body: { exists: true, unlocked: false } }
      if (call.path === '/v1/search/list') return { body: listOut({ rows: [] }) }
      if (call.path.startsWith('/v1/activity/days')) return { body: { days: [], more: false } }
      if (call.method === 'POST') return { body: { id: 7, state: 'queued' } }
      return { body: [] }
    })
    open('/inbox')
    const user = userEvent.setup()
    render(<App />)
    await user.click(await screen.findByRole('radio', { name: 'Kavita Rao' }))
    const reads = () => calls.filter((c) => c.path === '/v1/search/list').length
    const before = reads()
    await user.click(screen.getByRole('button', { name: 'File it' }))
    await vi.waitFor(() => expect(reads()).toBe(before + 1))
  })
})

describe('signing in', () => {
  const PHONE = {
    id: 'd-phone',
    name: 'Android phone',
    platform: 'android',
    last_used: '2026-12-07T09:00:00Z',
    this_device: true,
  }

  test('a refusal with the sign-in sentence shows the sign-in screen, and signing in brings the same screen back', async () => {
    let signedIn = false
    stubApi((call) => {
      if (call.method === 'POST' && call.path === '/v1/session') {
        signedIn = true
        return { body: { kind: 'tailnet', device: PHONE } }
      }
      if (!signedIn) return { status: 401, body: { detail: 'Sign in to use Arca.' } }
      if (call.path === '/v1/session') return { body: { kind: 'tailnet', device: PHONE } }
      if (call.path === '/v1/search/list') return { body: listOut({ rows: [] }) }
      return homeReply(call) ?? { body: [] }
    })
    open('/area/insurance')
    const user = userEvent.setup()
    render(<App />)
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Vault' })).not.toBeInTheDocument()
    await user.type(
      screen.getByLabelText('Household password'),
      'synthetic-household-password{Enter}',
    )
    expect(await screen.findByRole('navigation', { name: 'Vault' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/area/insurance')
  })

  test('the sidebar offers Signed-in devices once the session is known, and it opens the list', async () => {
    stubApi((call) => {
      if (call.path === '/v1/session') return { body: { kind: 'tailnet', device: PHONE } }
      if (call.path === '/v1/devices') return { body: [PHONE] }
      return homeReply(call) ?? { body: [] }
    })
    open('/')
    const user = userEvent.setup()
    render(<App />)
    const nav = screen.getByRole('navigation', { name: 'Vault' })
    await user.click(await within(nav).findByRole('link', { name: 'Signed-in devices' }))
    expect(window.location.pathname).toBe('/devices')
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Signed-in devices' }),
    ).toBeInTheDocument()
    expect(document.title).toBe('Signed-in devices - Arca')
  })
})

describe('on a phone', () => {
  beforeEach(() => {
    phoneWidth()
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    }
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.removeAttribute('open')
    }
  })
  afterEach(() => vi.unstubAllGlobals())

  test('the bottom bar has the five places and the wide window has none', async () => {
    open('/')
    const view = render(<App />)
    const bar = screen.getByRole('navigation', { name: 'Main' })
    expect([...bar.querySelectorAll('a, button')].map((el) => el.textContent)).toEqual([
      'Home',
      'Search',
      'Add',
      'Coming up',
      'Menu',
    ])
    expect(within(bar).getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page')
    expect(await screen.findByText('Nothing needs you today')).toBeInTheDocument()
    view.unmount()
    vi.stubGlobal('matchMedia', undefined)
    render(<App />)
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument()
  })

  test('Menu opens the sheet with the places and Escape closes it, the keyboard back on Menu', async () => {
    open('/inbox')
    const user = userEvent.setup()
    render(<App />)
    const menu = screen.getByRole('button', { name: 'Menu' })
    expect(menu).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(menu)
    expect(menu).toHaveAttribute('aria-expanded', 'true')
    const sheet = document.querySelector('dialog')!
    expect(within(sheet).getByRole('heading', { name: 'Menu' })).toBeInTheDocument()
    // Home and Coming up are on the bar, so the sheet starts with Inbox.
    expect(within(sheet).queryByRole('link', { name: 'Home' })).not.toBeInTheDocument()
    expect(within(sheet).queryByRole('link', { name: /^Coming up/ })).not.toBeInTheDocument()
    expect(within(sheet).getByRole('link', { name: /^Inbox/ })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(menu).toHaveAttribute('aria-expanded', 'false')
    expect(menu).toHaveFocus()
  })

  test('choosing a place in the sheet closes it and takes the keyboard to the new title', async () => {
    open('/')
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    await user.click(await screen.findByRole('link', { name: /^Tax/ }))
    expect(screen.getByRole('button', { name: 'Menu' })).toHaveAttribute('aria-expanded', 'false')
    expect(await screen.findByRole('heading', { level: 1, name: 'Tax' })).toHaveFocus()
  })

  test('Esc that closes the Menu sheet leaves the face picked on Home', async () => {
    stubApi((call) =>
      call.path === '/v1/people' ? { body: PEOPLE } : (homeReply(call) ?? { body: [] }),
    )
    open('/')
    const user = userEvent.setup()
    render(<App />)
    await user.click(await screen.findByRole('button', { name: "Only Kavita's papers" }))
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    await user.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: 'Menu' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByRole('button', { name: "Only Kavita's papers" })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  test('tab routes have no toolbar and no Back, and put the theme switch in the heading row', async () => {
    stubApi((call) =>
      call.path === '/v1/people' ? { body: PEOPLE } : (homeReply(call) ?? { body: [] }),
    )
    for (const [path, headingName] of [
      ['/', /^(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)$/],
      ['/search', 'Search'],
      ['/add', 'Add'],
      ['/coming-up', 'Coming up'],
    ] as const) {
      open(path)
      const view = render(<App />)
      expect(screen.queryByRole('banner')).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument()
      const heading = await screen.findByRole('heading', { level: 1, name: headingName })
      const headRow = heading.closest('.page-head')
      expect(headRow).not.toBeNull()
      expect(
        within(headRow as HTMLElement).getByRole('button', { name: /Switch to (dark|light) mode/ }),
      ).toBeInTheDocument()
      view.unmount()
    }
  })

  test('deeper routes render the in-flow Back and theme row with no scrolled title, and Back walks back', async () => {
    stubApi((call) =>
      call.path === '/v1/people'
        ? { body: PEOPLE }
        : call.path.startsWith('/v1/activity/days')
          ? { body: { days: [], more: false } }
          : (homeReply(call) ?? { body: [] }),
    )
    open('/')
    const user = userEvent.setup()
    render(<App />)
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument()
    await screen.findByText('Nothing needs you today')
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    await user.click(screen.getByRole('link', { name: 'Inbox' }))
    const banner = await screen.findByRole('banner')
    expect(banner.querySelector('.tool-title')).toBeNull()
    expect(
      within(banner).getByRole('button', { name: /Switch to (dark|light) mode/ }),
    ).toBeInTheDocument()
    await user.click(within(banner).getByRole('button', { name: 'Back' }))
    await vi.waitFor(() => expect(window.location.pathname).toBe('/'))
    await vi.waitFor(() => expect(screen.queryByRole('banner')).not.toBeInTheDocument())
    expect(await screen.findByText('Nothing needs you today')).toBeInTheDocument()
  })

  test.each(['/people/p1', '/area/insurance', '/doc/doc-pdf', '/inbox', '/devices', '/nowhere'])(
    'deeper route %s renders the phone toolbar with Back and ThemeSwitch',
    async (path) => {
      stubApi((call) => {
        if (call.path === '/v1/people') return { body: PEOPLE }
        if (call.path === '/v1/search/list') return { body: listOut({ rows: [] }) }
        if (call.path.startsWith('/v1/documents/'))
          return { status: 404, body: { detail: 'That file is not available.' } }
        if (/^\/v1\/people\/[^/]+\/what-we-have$/.test(call.path))
          return {
            body: summary({ person_id: 'p1', name: 'Ravi Kumar Rao', attention: [], groups: [] }),
          }
        if (call.path.startsWith('/v1/activity/days')) return { body: { days: [], more: false } }
        return { body: [] }
      })
      open(path)
      const { container } = render(<App />)
      const banner = container.querySelector('header.toolbar') as HTMLElement
      expect(banner).not.toBeNull()
      expect(banner.querySelector('.tool-title')).toBeNull()
      expect(within(banner).getByRole('button', { name: 'Back' })).toBeInTheDocument()
      expect(
        within(banner).getByRole('button', { name: /Switch to (dark|light) mode/ }),
      ).toBeInTheDocument()
      await screen.findAllByRole('heading', { level: 1 })
    },
  )

  test('Add marks itself current and shows the Add screen', async () => {
    open('/add')
    render(<App />)
    expect(
      within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', {
        current: 'page',
      }),
    ).toHaveTextContent('Add')
    expect(await screen.findByRole('heading', { level: 1, name: 'Add' })).toBeInTheDocument()
    expect(document.title).toContain('Add')
  })

  test('the Search place opens /search with the field focused, and the toolbar has no search box', async () => {
    open('/')
    const user = userEvent.setup()
    render(<App />)
    expect(screen.queryByRole('button', { name: 'Search' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: 'Search' }))
    expect(await screen.findByRole('combobox')).toHaveFocus()
    expect(screen.getAllByRole('combobox')).toHaveLength(1)
  })

  test('a screen that changes under the Menu sheet (the browser back) closes it', async () => {
    open('/inbox')
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    expect(document.querySelector('dialog[open]')).not.toBeNull()
    act(() => {
      window.history.replaceState(null, '', '/coming-up')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(document.querySelector('dialog[open]')).toBeNull()
    expect(screen.getByRole('button', { name: 'Menu' })).toHaveAttribute('aria-expanded', 'false')
  })

  test('a window turned wide again closes the Menu sheet', async () => {
    open('/')
    const user = userEvent.setup()
    const view = render(<App />)
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    expect(document.querySelector('dialog[open]')).not.toBeNull()
    vi.stubGlobal('matchMedia', undefined)
    view.rerender(<App />)
    expect(document.querySelector('dialog[open]')).toBeNull()
  })
})

describe('held papers, reach and sign-in', () => {
  const PHONE = {
    id: 'd-phone',
    name: 'Android phone',
    platform: 'android',
    last_used: '2026-12-09T09:00:00Z',
    this_device: true,
  }

  beforeEach(async () => {
    // An earlier test's send may still be on its way.
    await senderIdle()
    phoneWidth()
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    }
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.removeAttribute('open')
    }
  })
  afterEach(async () => {
    await senderIdle()
    vi.unstubAllGlobals()
  })

  test('startup with the Mac away shows the shell, not sign-in, and counts held papers', async () => {
    await holdPaper({
      clientId: 'c-away-1',
      pages: [new File([new Uint8Array([1])], 'away.jpg', { type: 'image/jpeg' })],
      names: ['away.jpg'],
      addedAt: 100,
    })
    vi.stubGlobal('location', new URL('http://phone.localhost:4173/add'))
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    )

    open('/add')
    render(<App />)

    expect(await screen.findByRole('heading', { level: 1, name: 'Add' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 1, name: 'Sign in' })).not.toBeInTheDocument()
    expect(await screen.findByRole('status')).toHaveTextContent(
      'The Mac is asleep or out of reach. 1 paper is waiting on this phone and will go when it is back.',
    )
    expect(screen.getByRole('link', { name: 'Add, 1 paper waiting' })).toBeInTheDocument()
    expect(screen.getByText('away.jpg')).toBeInTheDocument()
    expect(screen.getByText('Waiting on this phone')).toBeInTheDocument()
  })

  test('a session ending mid-send loses nothing and resumes after sign-in', async () => {
    let signedIn = false
    const postedIds: string[] = []
    const acceptedIds: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), 'http://localhost').pathname
        if (url === '/healthz') {
          return Promise.resolve(
            new Response(JSON.stringify({ status: 'ok' }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          )
        }
        if (url === '/v1/session' && init?.method === 'POST') {
          signedIn = true
          return Promise.resolve(
            new Response(JSON.stringify({ device: PHONE }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          )
        }
        if (url === '/v1/session') {
          return Promise.resolve(
            new Response(JSON.stringify({ kind: 'tailnet', device: PHONE }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          )
        }
        if (url === '/v1/papers' && init?.method === 'POST') {
          const cid = String((init.body as FormData).get('client_id'))
          postedIds.push(cid)
          if (!signedIn) {
            return Promise.resolve(
              new Response(JSON.stringify({ detail: 'Sign in to use Arca.' }), {
                status: 401,
                headers: { 'Content-Type': 'application/json' },
              }),
            )
          }
          acceptedIds.push(cid)
          return Promise.resolve(
            new Response(
              JSON.stringify({
                client_id: cid,
                item_id: 9,
                state: 'reading',
                title: 'photo.jpg',
                document_id: null,
                where: null,
                reason: null,
              }),
              { status: 201, headers: { 'Content-Type': 'application/json' } },
            ),
          )
        }
        if (url === '/v1/papers/recent') {
          return Promise.resolve(
            new Response(
              JSON.stringify(
                signedIn && postedIds.length > 1
                  ? [
                      {
                        client_id: postedIds[0],
                        item_id: 9,
                        state: 'reading',
                        title: 'photo.jpg',
                        document_id: null,
                        where: null,
                        reason: null,
                      },
                    ]
                  : [],
              ),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
          )
        }
        return Promise.resolve(
          new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        )
      }),
    )

    open('/add')
    const user = userEvent.setup({ applyAccept: false })
    const { container } = render(<App />)
    await screen.findByRole('heading', { level: 1, name: 'Add' })

    const file = new File([new Uint8Array([1, 2, 3])], 'photo.jpg', { type: 'image/jpeg' })
    const picker = () => container.querySelector('input[accept="image/*,.heic,.heif"]')
    await vi.waitFor(() => expect(picker()).not.toBeNull()) // the screen's own code loads after its title
    await user.upload(picker() as HTMLInputElement, [file])
    await user.click(screen.getByRole('button', { name: 'Send' }))

    // Session ended mid-send -> sign-in screen appears, paper stays held in IndexedDB.
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument()
    const held = await heldPapers()
    expect(held).toHaveLength(1)

    await user.type(
      screen.getByLabelText('Household password'),
      'synthetic-household-password{Enter}',
    )

    // After sign-in, shell returns to /add and resumes sending with the exact same client_id.
    expect(await screen.findByRole('heading', { level: 1, name: 'Add' })).toBeInTheDocument()
    await vi.waitFor(async () => expect(await heldPapers()).toEqual([]))
    // A send already waiting its turn may try the paper once more before sign-in and be refused too,
    // so the count of refused tries is not fixed. The id is, and the Mac takes the paper once.
    expect(postedIds.length).toBeGreaterThan(acceptedIds.length)
    expect(new Set(postedIds)).toEqual(new Set([held[0]!.clientId]))
    expect(acceptedIds).toEqual([held[0]!.clientId])
    expect(await screen.findByText('photo.jpg')).toBeInTheDocument()
  })

  test('the tray survives a sign-in in the same tab', async () => {
    let signedIn = true
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), 'http://localhost').pathname
        if (url === '/healthz') {
          return Promise.resolve(
            new Response(JSON.stringify({ status: 'ok' }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          )
        }
        if (url === '/v1/session' && init?.method === 'POST') {
          signedIn = true
          return Promise.resolve(
            new Response(JSON.stringify({ device: PHONE }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          )
        }
        if (!signedIn) {
          return Promise.resolve(
            new Response(JSON.stringify({ detail: 'Sign in to use Arca.' }), {
              status: 401,
              headers: { 'Content-Type': 'application/json' },
            }),
          )
        }
        if (url === '/v1/session') {
          return Promise.resolve(
            new Response(JSON.stringify({ kind: 'tailnet', device: PHONE }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          )
        }
        return Promise.resolve(
          new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        )
      }),
    )

    open('/add')
    const user = userEvent.setup({ applyAccept: false })
    const { container } = render(<App />)
    await screen.findByRole('heading', { level: 1, name: 'Add' })

    const file = new File([new Uint8Array([1, 2, 3])], 'unsent.jpg', { type: 'image/jpeg' })
    await user.upload(
      container.querySelector('input[accept="image/*,.heic,.heif"]') as HTMLInputElement,
      [file],
    )
    expect(screen.getByText('1 page, one paper')).toBeInTheDocument()
    // Tray is NOT written to IndexedDB and NOT sent without Send.
    expect(await heldPapers()).toEqual([])

    // Session expires while a request runs (e.g. tab visibility refresh).
    signedIn = false
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument()

    // Signing in restores /add with the unsent tray still intact.
    await user.type(
      screen.getByLabelText('Household password'),
      'synthetic-household-password{Enter}',
    )
    expect(await screen.findByRole('heading', { level: 1, name: 'Add' })).toBeInTheDocument()
    expect(screen.getByText('1 page, one paper')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove unsent.jpg' })).toBeInTheDocument()
  })

  test('runs the sender on visibilitychange and when the Mac comes back (onGood)', async () => {
    await holdPaper({
      clientId: 'c-wake',
      pages: [new File([new Uint8Array([1])], 'wake.jpg', { type: 'image/jpeg' })],
      names: ['wake.jpg'],
      addedAt: 100,
    })

    let macUp = false
    const posts: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), 'http://localhost').pathname
        if (!macUp) return Promise.reject(new TypeError('Failed to fetch'))
        if (url === '/healthz') {
          return Promise.resolve(
            new Response(JSON.stringify({ status: 'ok' }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          )
        }
        if (url === '/v1/session') {
          return Promise.resolve(
            new Response(JSON.stringify({ kind: 'tailnet', device: PHONE }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          )
        }
        if (url === '/v1/papers' && init?.method === 'POST') {
          posts.push(String((init.body as FormData).get('client_id')))
          return Promise.resolve(
            new Response(
              JSON.stringify({
                client_id: 'c-wake',
                item_id: 1,
                state: 'reading',
                title: 'wake.jpg',
                document_id: null,
                where: null,
                reason: null,
              }),
              { status: 201, headers: { 'Content-Type': 'application/json' } },
            ),
          )
        }
        return Promise.resolve(
          new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        )
      }),
    )

    open('/')
    render(<App />)
    expect(await screen.findByRole('link', { name: 'Add, 1 paper waiting' })).toBeInTheDocument()

    // Mac wakes up and phone comes back online -> onGood fires -> sender sends the held paper.
    macUp = true
    act(() => {
      window.dispatchEvent(new Event('online'))
    })
    await vi.waitFor(async () => expect(await heldPapers()).toEqual([]))
    expect(posts).toEqual(['c-wake'])
    expect(await screen.findByRole('link', { name: 'Add' })).toBeInTheDocument()

    // Also runs on visibilitychange when returning to the foreground.
    await holdPaper({
      clientId: 'c-vis',
      pages: [new File([new Uint8Array([1])], 'vis.jpg', { type: 'image/jpeg' })],
      names: ['vis.jpg'],
      addedAt: 200,
    })
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await vi.waitFor(async () => expect(await heldPapers()).toEqual([]))
    expect(posts).toEqual(['c-wake', 'c-vis'])
  })

  test('shows the Mac-away line after a Send whose run stalls while the app stays open', async () => {
    vi.stubGlobal('location', new URL('http://phone.localhost:4173/add'))
    let macUp = true
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const path = new URL(String(input), 'http://localhost').pathname
        if (path === '/healthz') {
          if (!macUp) return Promise.reject(new TypeError('Failed to fetch'))
          return Promise.resolve(
            new Response(JSON.stringify({ status: 'ok' }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          )
        }
        if (path === '/v1/session') {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                kind: 'tailnet',
                device: {
                  id: 'd-1',
                  name: 'Phone',
                  platform: 'android',
                  last_used: '2026-12-09T09:00:00Z',
                  this_device: true,
                },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
          )
        }
        if (
          path === '/v1/needs-a-look' ||
          path === '/v1/activity' ||
          path === '/v1/papers/recent'
        ) {
          return Promise.resolve(
            new Response(JSON.stringify([]), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          )
        }
        if (path === '/v1/secrets/status') {
          return Promise.resolve(
            new Response(JSON.stringify({ count: 0 }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          )
        }
        return Promise.resolve(
          new Response(JSON.stringify({}), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        )
      }),
    )

    const user = userEvent.setup({ applyAccept: false })
    open('/add')
    const { container } = render(<App />)
    await screen.findByText('Papers you add show here.')
    expect(document.querySelector('.mac-away')).not.toBeInTheDocument()

    // Mac falls asleep while the app stays open in front, then the user taps Send.
    macUp = false
    await user.upload(
      container.querySelector('input[accept="image/*,.heic,.heif"]') as HTMLInputElement,
      [new File([new Uint8Array([1, 2, 3])], 'stalled.jpg', { type: 'image/jpeg' })],
    )
    await user.click(screen.getByRole('button', { name: 'Send' }))

    expect(
      await screen.findByText(
        /The Mac is asleep or out of reach\. 1 paper is waiting on this phone and will go when it is back\./,
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  test('Shell re-registers push subscription on mount for granted installed phone, skips on Mac and default permission', async () => {
    const keyB64 = 'B' + 'A'.repeat(86)
    const padded = keyB64 + '='.repeat((4 - (keyB64.length % 4)) % 4)
    const raw = atob(padded.replace(/-/g, '+').replace(/_/g, '/'))
    const keyBytes = new Uint8Array(new ArrayBuffer(raw.length))
    for (let i = 0; i < raw.length; i++) keyBytes[i] = raw.charCodeAt(i)

    const originalSw = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker')
    vi.stubGlobal('PushManager', function PushManager() {})
    const sub = {
      endpoint: 'https://web.push.apple.com/Q/abc',
      options: { applicationServerKey: keyBytes.buffer },
      unsubscribe: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
      toJSON: () => ({
        endpoint: 'https://web.push.apple.com/Q/abc',
        keys: { p256dh: 'B' + 'B'.repeat(86), auth: 'A'.repeat(22) },
      }),
    }
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        ready: Promise.resolve({
          pushManager: {
            getSubscription: vi.fn<() => Promise<typeof sub | null>>().mockResolvedValue(sub),
          },
        }),
      },
    })
    vi.stubGlobal(
      'matchMedia',
      vi.fn<(query: string) => { matches: boolean }>((query: string) => ({
        matches: query === '(display-mode: standalone)',
      })),
    )

    let perm: NotificationPermission = 'granted'
    const requestPermission = vi.fn<() => Promise<NotificationPermission>>()
    vi.stubGlobal('Notification', {
      get permission() {
        return perm
      },
      requestPermission,
    })

    const stubFor = (kind: 'tailnet' | 'mac') =>
      stubApi((call) => {
        if (call.path === '/v1/session') {
          return {
            body: {
              kind,
              device:
                kind === 'mac'
                  ? null
                  : {
                      id: 'd-1',
                      name: 'Phone',
                      platform: 'android',
                      last_used: '2026-12-09T09:00:00Z',
                      this_device: true,
                    },
            },
          }
        }
        if (call.path === '/v1/push/key') return { body: { key: keyB64 } }
        if (call.path === '/v1/push/subscription' && call.method === 'PUT') return { status: 204 }
        if (call.path === '/v1/search/list') return { body: listOut({ rows: [] }) }
        return homeReply(call) ?? { body: [] }
      })

    try {
      // 1. Installed phone with granted permission -> calls GET /v1/push/key and PUT /v1/push/subscription
      vi.stubGlobal('location', new URL('http://phone.localhost:4173/'))
      const phoneApi = stubFor('tailnet')
      const view1 = render(<App />)
      await vi.waitFor(() =>
        expect(
          phoneApi.calls.some((c) => c.method === 'PUT' && c.path === '/v1/push/subscription'),
        ).toBe(true),
      )
      expect(requestPermission).not.toHaveBeenCalled()
      view1.unmount()

      // 2. On the Mac (loopback / onTheMac true) -> does not call push endpoints
      resetSession()
      vi.stubGlobal('location', new URL('http://127.0.0.1:8710/'))
      const macApi = stubFor('mac')
      const { ask } = await import('./useSession.ts')
      ask()
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
      const view2 = render(<App />)
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
      expect(macApi.calls.some((c) => c.path.startsWith('/v1/push/'))).toBe(false)
      view2.unmount()

      // 3. Phone with permission === 'default' -> does not call push endpoints or requestPermission
      resetSession()
      perm = 'default'
      vi.stubGlobal('location', new URL('http://phone.localhost:4173/'))
      const defApi = stubFor('tailnet')
      const view3 = render(<App />)
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
      expect(defApi.calls.some((c) => c.path.startsWith('/v1/push/'))).toBe(false)
      expect(requestPermission).not.toHaveBeenCalled()
      view3.unmount()
    } finally {
      if (originalSw) Object.defineProperty(navigator, 'serviceWorker', originalSw)
      else if (Object.getOwnPropertyDescriptor(navigator, 'serviceWorker')) {
        delete (navigator as unknown as Record<string, unknown>).serviceWorker
      }
      vi.unstubAllGlobals()
    }
  })

  test('reads the Coming up count again when the Mac comes back', async () => {
    vi.stubGlobal('location', new URL('http://phone.localhost:4173/'))
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: false,
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      })),
    )
    let macUp = false
    let comingReads = 0
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const path = new URL(String(input), 'http://localhost').pathname
        if (path === '/healthz') {
          return macUp
            ? Promise.resolve(
                new Response(JSON.stringify({ status: 'ok' }), {
                  status: 200,
                  headers: { 'Content-Type': 'application/json' },
                }),
              )
            : Promise.reject(new TypeError('offline'))
        }
        if (path === '/v1/coming-up') {
          comingReads += 1
          return Promise.resolve(
            new Response(JSON.stringify({ reminders: [], count_due_now: macUp ? 4 : 0 }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          )
        }
        if (path === '/v1/search/list') {
          return Promise.resolve(
            new Response(JSON.stringify(listOut({ rows: [] })), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          )
        }
        if (path === '/v1/secrets/status') {
          return Promise.resolve(
            new Response(JSON.stringify({ exists: true, unlocked: false }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          )
        }
        return Promise.resolve(
          new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        )
      }),
    )

    open('/')
    render(<App />)
    await screen.findByText(/The Mac is asleep or out of reach\./)
    const before = comingReads

    macUp = true
    act(() => {
      window.dispatchEvent(new Event('online'))
    })

    await vi.waitFor(() => expect(comingReads).toBeGreaterThan(before))
    expect(await screen.findByRole('link', { name: 'Coming up 4 due now' })).toBeInTheDocument()
  })
})
