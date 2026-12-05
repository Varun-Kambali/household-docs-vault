import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { App } from './App.tsx'
import { leaveMs } from './leaveMs.ts'
import { Palette } from './Palette.tsx'
import { AREAS } from './areas.ts'
import { type Counts, countRows } from './useCounts.ts'
import { todayIso } from '../coming/dates.ts'
import { PEOPLE, homeReply, listOut, row, stubApi } from '../test/api.ts'
import type { Call, Reply } from '../test/api.ts'

const VAULT = [
  row({ document_id: 'a', area: 'insurance', people: ['p1'], owner: 'p1' }),
  row({ document_id: 'b', area: 'insurance', people: ['p1', 'p2'], owner: 'p1' }),
  row({ document_id: 'c', area: 'vehicle', people: ['home'], owner: 'home' }),
]
const COUNTS: Counts = countRows(VAULT)
const BOX = { left: 900, top: 8, width: 300, height: 32 } as DOMRect

// The vault answers every list with `docs` when words are asked for, and the whole vault otherwise.
function serve(docs: Reply = { body: listOut({ rows: [] }) }) {
  return stubApi((call: Call) => {
    if (call.path === '/v1/people') return { body: PEOPLE }
    if (call.path === '/v1/search/list') {
      const words = (call.body as { query: { words: string } }).query.words
      return words === '' ? { body: listOut({ rows: VAULT }) } : docs
    }
    return homeReply(call) ?? { body: [] }
  })
}

function mount(over: Partial<Parameters<typeof Palette>[0]> = {}) {
  const props = { open: true, onClose: vi.fn<() => void>(), origin: null, counts: COUNTS, ...over }
  render(<Palette {...props} />)
  return props
}

beforeEach(() => window.history.replaceState(null, '', '/'))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('opening and closing', () => {
  test('Cmd+K and / open it with the field focused', async () => {
    serve()
    const user = userEvent.setup()
    render(<App />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.keyboard('{Meta>}k{/Meta}')
    expect(screen.getByRole('combobox', { name: /search your documents/i })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(document.body)
    await user.keyboard('/')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  test('Cmd+K again closes it, and / typed inside the field stays text', async () => {
    serve()
    const user = userEvent.setup()
    render(<App />)
    await user.keyboard('{Meta>}k{/Meta}')
    await user.keyboard('a/b')
    expect(screen.getByRole('combobox', { name: /search your documents/i })).toHaveValue('a/b')
    await user.keyboard('{Meta>}k{/Meta}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('the search box opens it, and Esc puts the focus back on the box', async () => {
    serve()
    const user = userEvent.setup()
    render(<App />)
    const box = screen.getByRole('button', { name: 'Search' })
    await user.click(box)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(box).toHaveFocus()
  })

  test('a click on the scrim closes it', async () => {
    serve()
    const user = userEvent.setup()
    render(<App />)
    await user.keyboard('{Meta>}k{/Meta}')
    await user.click(document.querySelector('.pal-scrim')!)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('it is a named dialog, and everything behind it is inert while it is open', async () => {
    serve()
    const user = userEvent.setup()
    render(<App />)
    await user.keyboard('{Meta>}k{/Meta}')
    const dialog = screen.getByRole('dialog', { name: 'Search and commands' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(document.querySelector('.window-main')).toHaveAttribute('inert')
    expect(
      screen.getByRole('navigation', { hidden: true, name: 'Vault' }).closest('[inert]'),
    ).not.toBeNull()
    await user.keyboard('{Escape}')
    expect(document.querySelector('.window-main')).not.toHaveAttribute('inert')
  })

  test.each([
    ['Esc', async (user: ReturnType<typeof userEvent.setup>) => user.keyboard('{Escape}')],
    [
      'a scrim click',
      async (user: ReturnType<typeof userEvent.setup>) =>
        user.click(document.querySelector('.pal-scrim')!),
    ],
    ['Cmd+K', async (user: ReturnType<typeof userEvent.setup>) => user.keyboard('{Meta>}k{/Meta}')],
  ])(
    'after %s the box gets the focus only once the window is no longer inert',
    async (_, close) => {
      serve()
      const user = userEvent.setup()
      render(<App />)
      const box = screen.getByRole('button', { name: 'Search' })
      const inertAtFocus: boolean[] = []
      box.addEventListener('focus', () =>
        inertAtFocus.push(document.querySelector('.window-main')!.hasAttribute('inert')),
      )
      await user.keyboard('{Meta>}k{/Meta}')
      await close(user)
      expect(box).toHaveFocus()
      expect(inertAtFocus.at(-1)).toBe(false)
    },
  )

  test('while it is open the skip link is out of reach and Tab stays in the field', async () => {
    serve()
    const user = userEvent.setup()
    render(<App />)
    await user.keyboard('{Meta>}k{/Meta}')
    expect(screen.getByRole('link', { hidden: true, name: 'Skip to the page' })).toHaveAttribute(
      'inert',
    )
    await user.tab()
    expect(screen.getByRole('combobox', { name: /search your documents/i })).toHaveFocus()
    await user.tab({ shift: true })
    expect(screen.getByRole('combobox', { name: /search your documents/i })).toHaveFocus()
  })

  test('reduced motion opens it in place, with no growth', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        matches: true,
        addEventListener: vi.fn<() => void>(),
        removeEventListener: vi.fn<() => void>(),
      })),
    )
    serve()
    mount({ origin: BOX })
    expect(screen.getByRole('dialog').style.transform).toBe('')
  })

  test('reduced motion closes it at once, without waiting for an exit', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        matches: true,
        addEventListener: vi.fn<() => void>(),
        removeEventListener: vi.fn<() => void>(),
      })),
    )
    serve()
    const props = { onClose: vi.fn<() => void>(), origin: BOX, counts: COUNTS }
    const { rerender } = render(<Palette open {...props} />)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    rerender(<Palette open={false} {...props} />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('a render of the parent during the exit does not restart the exit timer', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    try {
      serve()
      const { rerender } = render(
        <Palette open onClose={vi.fn<() => void>()} origin={BOX} counts={COUNTS} />,
      )
      rerender(<Palette open={false} onClose={vi.fn<() => void>()} origin={BOX} counts={COUNTS} />)
      expect(screen.getByRole('dialog', { hidden: true })).toBeInTheDocument()
      act(() => void vi.advanceTimersByTime(leaveMs() - 20))
      rerender(<Palette open={false} onClose={vi.fn<() => void>()} origin={BOX} counts={COUNTS} />)
      act(() => void vi.advanceTimersByTime(25))
      expect(screen.queryByRole('dialog', { hidden: true })).not.toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  test('with motion, it starts from the search box and settles in place', async () => {
    serve()
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 100,
      top: 96,
      width: 620,
      height: 400,
    } as DOMRect)
    mount({ origin: BOX })
    const dialog = screen.getByRole('dialog')
    expect(dialog.style.transform).toContain('scale(')
    await waitFor(() => expect(dialog.style.transform).toBe('none'))
  })
})

describe('the close timer', () => {
  afterEach(() => document.documentElement.style.removeProperty('--dur-palette-out'))

  test.each([
    ['180ms', 190],
    ['0.5s', 510],
    ['', 190],
  ])('reads %s from the token', (value, expected) => {
    document.documentElement.style.setProperty('--dur-palette-out', value)
    expect(leaveMs()).toBe(expected)
  })
})

describe('what it offers', () => {
  test('arrow keys move the selection and wrap; Enter on a person opens their page', async () => {
    serve()
    const user = userEvent.setup()
    const props = mount()
    const input = screen.getByRole('combobox')
    await screen.findByRole('option', { name: /Ravi's papers/ })
    expect(input).toHaveAttribute('aria-expanded', 'true')
    await user.keyboard('{ArrowDown}')
    const first = screen.getAllByRole('option')[0]!
    expect(first).toHaveAttribute('aria-selected', 'true')
    expect(input).toHaveAttribute('aria-activedescendant', first.id)
    await user.keyboard('{ArrowUp}')
    const options = screen.getAllByRole('option')
    expect(options.at(-1)).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{ArrowDown}{Enter}')
    expect(window.location.pathname).toBe('/people/p1')
    expect(props.onClose).toHaveBeenCalled()
  })

  test('Jump to lists people in household order, Home papers, then areas that hold papers', async () => {
    serve()
    mount()
    const jump = await screen.findByRole('group', { name: 'Jump to' })
    const names = within(jump)
      .getAllByRole('option')
      .map((option) => option.textContent)
    expect(names[0]).toContain("Ravi's papers")
    expect(names[1]).toContain("Kavita's papers")
    expect(names[2]).toContain('Home papers')
    expect(names[3]).toContain('Insurance')
    expect(names[3]).toContain('Area · 2')
    expect(names[4]).toContain('Vehicle')
    expect(names).toHaveLength(5)
  })

  test('lists every area, without a count, while the counts are not known', async () => {
    serve()
    mount({ counts: null })
    const jump = await screen.findByRole('group', { name: 'Jump to' })
    const names = within(jump)
      .getAllByRole('option')
      .map((option) => option.textContent ?? '')
    expect(names.filter((name) => name.includes('Area'))).toHaveLength(AREAS.length)
    expect(names.some((name) => /Area · \d/.test(name))).toBe(false)
    expect(names.some((name) => name.includes('Home papers'))).toBe(false)
  })

  test('each typed word has to start a word of the label', async () => {
    serve()
    const user = userEvent.setup()
    mount()
    await screen.findByRole('option', { name: /Ravi's papers/ })
    await user.type(screen.getByRole('combobox'), 'kavita papers')
    const jump = screen.getByRole('group', { name: 'Jump to' })
    expect(within(jump).getAllByRole('option')).toHaveLength(1)
    expect(within(jump).getByRole('option')).toHaveTextContent("Kavita's papers")
  })

  test('typing narrows Jump to by the start of any word', async () => {
    serve()
    const user = userEvent.setup()
    mount()
    await screen.findByRole('option', { name: /Ravi's papers/ })
    await user.type(screen.getByRole('combobox'), 'pap')
    const jump = screen.getByRole('group', { name: 'Jump to' })
    expect(within(jump).getAllByRole('option')).toHaveLength(3)
    await user.clear(screen.getByRole('combobox'))
    await user.type(screen.getByRole('combobox'), 'veh')
    expect(
      within(screen.getByRole('group', { name: 'Jump to' })).getAllByRole('option'),
    ).toHaveLength(1)
  })

  test('Remind me goes to the papers whose end date is still to come', async () => {
    serve()
    const user = userEvent.setup()
    mount()
    await user.click(screen.getByRole('option', { name: /Remind me about a paper/ }))
    const params = new URLSearchParams(window.location.search)
    expect(window.location.pathname).toBe('/search')
    expect(params.get('role')).toBe('expiry')
    expect(params.get('from')).toBe(todayIso())
  })

  test('Ask appears only when text is typed, and Enter on free text opens search', async () => {
    serve()
    const user = userEvent.setup()
    const props = mount()
    expect(screen.queryByRole('option', { name: /^Ask:/ })).not.toBeInTheDocument()
    await user.type(screen.getByRole('combobox'), 'renew car')
    expect(screen.getByRole('option', { name: /^Ask: "renew car"/ })).toBeInTheDocument()
    await user.keyboard('{Enter}')
    expect(window.location.pathname).toBe('/search')
    expect(new URLSearchParams(window.location.search).get('q')).toBe('renew car')
    expect(props.onClose).toHaveBeenCalled()
  })

  test('typing lists matching documents, with each owner named beside a dot', async () => {
    const { calls } = serve({
      body: listOut({
        rows: [row({ document_id: 'x', people: ['p1', 'p2'], owner: 'p1' })],
      }),
    })
    const user = userEvent.setup()
    mount()
    await user.type(screen.getByRole('combobox'), 'health')
    const docs = await screen.findByRole('group', { name: 'Documents' })
    const option = await within(docs).findByRole('option')
    expect(option).toHaveTextContent('Ravi')
    expect(option).toHaveTextContent('Kavita')
    expect(option).toHaveTextContent('Care Health')
    const asked = calls.filter(
      (call) => (call.body as { query: { words: string } } | undefined)?.query.words === 'health',
    )
    expect(asked).toHaveLength(1)
    await user.click(option)
    expect(window.location.pathname).toBe('/doc/x')
  })

  test('a document row names the paper and prints its date once', async () => {
    serve({ body: listOut({ rows: [row({ document_id: 'x' })] }) })
    const user = userEvent.setup()
    mount()
    await user.type(screen.getByRole('combobox'), 'health')
    const option = await within(await screen.findByRole('group', { name: 'Documents' })).findByRole(
      'option',
    )
    expect(option).toHaveTextContent('Health policy · Care Health')
    expect(option.textContent?.match(/20 Sep 2026/g)).toHaveLength(1)
  })

  test('the choice stays on its row when documents arrive after it was made', async () => {
    let arrive: (reply: Reply) => void = () => undefined
    serve(new Promise<Reply>((resolve) => (arrive = resolve)))
    const user = userEvent.setup()
    mount()
    await user.type(screen.getByRole('combobox'), 'renew')
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent('Remind me')
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Looking…'))
    arrive({ body: listOut({ rows: [row({ document_id: 'x' })] }) })
    await screen.findByRole('option', { name: /Health policy/ })
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent('Remind me')
    await user.keyboard('{Enter}')
    expect(window.location.pathname).toBe('/search')
  })

  test('shows at most six documents', async () => {
    serve({
      body: listOut({
        rows: Array.from({ length: 9 }, (_, i) => row({ document_id: `d${i}` })),
      }),
    })
    const user = userEvent.setup()
    mount()
    await user.type(screen.getByRole('combobox'), 'policy')
    const docs = await screen.findByRole('group', { name: 'Documents' })
    await waitFor(() => expect(within(docs).getAllByRole('option')).toHaveLength(6))
  })

  test('says so when no document matches', async () => {
    serve()
    const user = userEvent.setup()
    mount()
    await user.type(screen.getByRole('combobox'), 'zzz')
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('No documents match.'))
  })

  test('the status lines sit in live regions that exist before the text changes', async () => {
    serve({ status: 500, body: { detail: 'broken' } })
    const user = userEvent.setup()
    mount()
    const status = screen.getByRole('status')
    const alert = screen.getByRole('alert')
    expect(status).toBeEmptyDOMElement()
    expect(alert).toBeEmptyDOMElement()
    await user.type(screen.getByRole('combobox'), 'ravi')
    await waitFor(() => expect(alert).toHaveTextContent('Could not load documents.'))
    expect(screen.getByRole('status')).toBe(status)
  })

  test('says so when documents cannot be read, and the rest still works', async () => {
    serve({ status: 500, body: { detail: 'broken' } })
    const user = userEvent.setup()
    mount()
    await user.type(screen.getByRole('combobox'), 'ravi')
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Could not load documents.'),
    )
    expect(screen.getByRole('option', { name: /Ravi's papers/ })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /^Ask: "ravi"/ })).toBeInTheDocument()
  })

  test('a read that is no longer wanted is aborted', async () => {
    const { calls } = serve('hang')
    const user = userEvent.setup()
    mount()
    await user.type(screen.getByRole('combobox'), 'a')
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.signal !== null &&
            (c.body as { query?: { words: string } } | undefined)?.query?.words === 'a',
        ),
      ).toBe(true),
    )
    await user.type(screen.getByRole('combobox'), 'b')
    await waitFor(() =>
      expect(
        calls.find(
          (c) => (c.body as { query?: { words: string } } | undefined)?.query?.words === 'a',
        )?.signal?.aborted,
      ).toBe(true),
    )
    await act(async () => undefined)
  })
})
