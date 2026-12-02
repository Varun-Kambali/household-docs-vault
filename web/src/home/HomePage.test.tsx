import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { ActivityOut, NeedsALookOut, RowOut, SummaryOut } from '../api/types.ts'
import {
  PAN_MISSING,
  PEOPLE,
  activityEntry,
  listOut,
  lockedItem,
  reminder,
  row,
  stubApi,
  summary,
  waitingItem,
  type Call,
} from '../test/api.ts'
import { HomePage } from './HomePage.tsx'

// The Home screen runs on the day 2026-11-29, the day the fixtures are dated against.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 10, 29, 10, 0, 0) })
  Element.prototype.scrollIntoView = vi.fn<(arg?: boolean | ScrollIntoViewOptions) => void>()
})
afterEach(() => {
  vi.useRealTimers()
  window.history.replaceState(null, '', '/')
})

const FOUR = [...PEOPLE, { id: 'p3', name: 'Kiran Rao' }, { id: 'p4', name: 'Suresh Rao' }]

type World = {
  people?: typeof FOUR
  needs?: NeedsALookOut[]
  reminders?: ReturnType<typeof reminder>[]
  summaries?: Record<string, SummaryOut>
  activity?: ActivityOut[]
  rows?: RowOut[]
  fail?: string[] // paths that answer with a refusal
  extra?: (call: Call) => ReturnType<Parameters<typeof stubApi>[0]>
}

function serve(world: World = {}) {
  const failing = new Set(world.fail ?? [])
  return stubApi((call) => {
    const mine = world.extra?.(call)
    if (mine !== undefined) return mine
    const path = call.path.split('?')[0]!
    if (failing.has(path)) return { status: 500, body: { detail: `${path} is not answering.` } }
    if (path === '/v1/people') return { body: world.people ?? FOUR }
    if (path === '/v1/needs-a-look') return { body: world.needs ?? [] }
    if (path === '/v1/coming-up')
      return { body: { reminders: world.reminders ?? [], count_due_now: 0 } }
    if (path === '/v1/activity') return { body: world.activity ?? [] }
    if (path === '/v1/search/list') return { body: listOut({ rows: world.rows ?? [] }) }
    const read = /^\/v1\/people\/([^/]+)\/what-we-have$/.exec(path)
    if (read !== null) {
      const one = world.summaries?.[read[1]!]
      return {
        body: one ?? summary({ person_id: read[1]!, attention: [], groups: [] }),
      }
    }
    return undefined
  })
}

const SIX: World = {
  needs: [waitingItem(), lockedItem()],
  reminders: [reminder({ key: 'k1', title: 'Renew vehicle insurance', person_ids: ['p3'] })],
  summaries: {
    p1: summary({ person_id: 'p1' }),
    p2: summary({
      person_id: 'p2',
      attention: [{ ...PAN_MISSING, doc_type: 'aadhaar', type_label: 'Aadhaar card' }],
      groups: [],
    }),
  },
}

async function column(name: string) {
  return screen.findByRole('region', { name })
}

describe('the summary', () => {
  test('counts: "6 things need you today"; with none, "Nothing needs you today"', async () => {
    serve(SIX)
    const first = render(<HomePage spot={null} />)
    expect(await screen.findByText('6 things need you today')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '2 need your answer' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '1 due soon' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '1 expired' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '2 missing' })).toBeInTheDocument()
    first.unmount()
    serve()
    render(<HomePage spot={null} />)
    expect(await screen.findByText('Nothing needs you today')).toBeInTheDocument()
  })

  test('filed this week counts activity entries that filed a paper in the last seven days', async () => {
    const at = (day: string, over: Partial<ActivityOut> = {}) =>
      activityEntry({ time: `${day}T09:00:00+05:30`, ...over })
    serve({
      activity: [
        at('2026-11-29', { id: 9 }),
        at('2026-11-23', { id: 8 }), // six days ago: in
        at('2026-11-22', { id: 7 }), // seven days ago: out
        at('2026-11-28', {
          id: 6,
          outcome: 'needs_a_look',
          step: 'needs_a_look',
          document_id: null,
        }),
        at('2026-11-28', { id: 5, outcome: 'ok', step: 'checked', document_id: null }),
      ],
    })
    render(<HomePage spot={null} />)
    const filed = await screen.findByText('filed this week')
    expect(filed.parentElement).toHaveTextContent('2filed this week')
  })

  test('clicking a summary segment scrolls to its column', async () => {
    serve(SIX)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<HomePage spot={null} />)
    const key = await screen.findByRole('button', { name: '1 due soon' })
    await user.click(key)
    const target = await column('Due soon')
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1)
    const [element] = vi.mocked(Element.prototype.scrollIntoView).mock.contexts
    expect(element).toBe(target)
  })
})

describe('the board', () => {
  test('empty vault: every column says it is empty and Recently filed says nothing has been filed yet', async () => {
    serve()
    render(<HomePage spot={null} />)
    expect(await screen.findByText('Nothing is waiting for your answer.')).toBeInTheDocument()
    expect(screen.getByText('Nothing is due soon.')).toBeInTheDocument()
    expect(screen.getByText('Nothing has expired.')).toBeInTheDocument()
    expect(screen.getByText('Nothing is missing.')).toBeInTheDocument()
    expect(await screen.findByText('Nothing has been filed yet.')).toBeInTheDocument()
  })

  test("one failed read shows that column's error with Try again and leaves the others", async () => {
    const api = serve({ ...SIX, fail: ['/v1/coming-up'] })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<HomePage spot={null} />)
    const due = await column('Due soon')
    expect(within(due).getByRole('alert')).toHaveTextContent('/v1/coming-up is not answering.')
    const expired = await column('Expired')
    expect(within(expired).getByRole('alert')).toBeInTheDocument()
    // The answer and missing columns are still there with their tickets.
    expect(within(await column('Needs your answer')).getAllByRole('listitem')).toHaveLength(2)
    expect(within(await column('Missing')).getAllByRole('listitem')).toHaveLength(2)
    const before = api.calls.filter((c) => c.path === '/v1/coming-up').length
    await user.click(within(due).getByRole('button', { name: 'Try again' }))
    await waitFor(() =>
      expect(api.calls.filter((c) => c.path === '/v1/coming-up').length).toBe(before + 1),
    )
  })

  test('a ticket shows its owners as dots with names, and a hollow pin while the owner is a guess', async () => {
    serve(SIX)
    const { container } = render(<HomePage spot={null} />)
    const answer = await column('Needs your answer')
    const [question, locked] = within(answer).getAllByRole('listitem')
    expect(within(question!).getByText('Ravi')).toBeInTheDocument()
    expect(within(question!).getByText('Kavita')).toBeInTheDocument()
    expect(question!.querySelectorAll('.pp.maybe')).toHaveLength(2)
    expect(locked!.querySelectorAll('.pp')).toHaveLength(0)
    expect(within(locked!).getByRole('link', { name: 'Unlock' })).toHaveAttribute('href', '/inbox')
    expect(container.querySelectorAll('.pd:not(.maybe)').length).toBeGreaterThan(0)
  })
})

describe('recently filed', () => {
  test('recently filed shows the last eight filed papers with pins and named dots', async () => {
    const docs = Array.from({ length: 10 }, (_, i) => `doc-${i}`)
    serve({
      activity: docs.map((id, i) =>
        activityEntry({ id: 100 - i, document_id: id, time: '2026-11-29T08:00:00+05:30' }),
      ),
      rows: docs.map((id, i) =>
        row({
          document_id: id,
          doc_type: i === 0 ? 'health_policy' : 'passport',
          people: i === 0 ? ['p1', 'p2'] : ['p3'],
          key_fields: { insurer: 'Care Health' },
          field_kinds: { insurer: 'text' },
        }),
      ),
    })
    render(<HomePage spot={null} />)
    const cards = await screen.findAllByRole('link', { name: /Health policy|Passport/ })
    expect(cards).toHaveLength(8)
    expect(cards[0]).toHaveAccessibleName('Health policy, Care Health, Ravi, Kavita, filed today')
    expect(cards[0]!.querySelectorAll('.pp')).toHaveLength(2)
    expect(cards[0]!.querySelectorAll('.pd')).toHaveLength(2)
    expect(cards[0]).toHaveAttribute('href', '/doc/doc-0')
    expect(screen.getAllByText('filed today')).toHaveLength(8)
  })

  test('a filing that was undone has no card', async () => {
    serve({
      activity: [
        activityEntry({ document_id: 'gone' }),
        activityEntry({ id: 3, document_id: 'doc-a' }),
      ],
      rows: [row({ document_id: 'doc-a' })],
    })
    render(<HomePage spot={null} />)
    expect(await screen.findAllByRole('link', { name: /Health policy/ })).toHaveLength(1)
  })

  test('says so when the filings cannot be read, and reads again on Try again', async () => {
    let up = false
    const api = serve({
      extra: (call) =>
        call.path.startsWith('/v1/activity') && !up
          ? { status: 500, body: { detail: 'The filings could not be read.' } }
          : undefined,
    })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<HomePage spot={null} />)
    const region = await screen.findByRole('region', { name: 'Recently filed' })
    expect(await within(region).findByRole('alert')).toHaveTextContent(
      'The filings could not be read.',
    )
    up = true
    await user.click(within(region).getByRole('button', { name: 'Try again' }))
    expect(await within(region).findByText('Nothing has been filed yet.')).toBeInTheDocument()
    expect(api.calls.filter((c) => c.path.startsWith('/v1/activity')).length).toBe(2)
  })
})

describe('people', () => {
  test('one person: one face, and the spotlight still works', async () => {
    serve({ ...SIX, people: [FOUR[0]!] as typeof FOUR })
    const view = render(<HomePage spot={null} />)
    const faces = await screen.findAllByRole('button', { name: /^Only .* papers$/ })
    expect(faces).toHaveLength(1)
    await screen.findByText('5 things need you today')
    const question = screen
      .getAllByRole('listitem')
      .find((li) => li.textContent?.includes('Whose is it'))!
    expect(question).not.toHaveAttribute('data-dim')
    view.rerender(<HomePage spot="p1" />)
    expect(question).not.toHaveAttribute('data-dim') // Ravi is a maybe owner of it
    const due = screen.getByText('Renew vehicle insurance').closest('li')!
    expect(due).toHaveAttribute('data-dim', 'true') // nobody here owns it
    view.rerender(<HomePage spot={null} />)
    expect(due).not.toHaveAttribute('data-dim')
  })

  test("clicking a face keeps only that person's tickets and cards; Esc and Show everyone clear it", async () => {
    serve({
      ...SIX,
      activity: [
        activityEntry({ id: 2, document_id: 'doc-a' }),
        activityEntry({ id: 1, document_id: 'doc-b' }),
      ],
      rows: [
        row({ document_id: 'doc-a', people: ['p3'], doc_type: 'passport' }),
        row({ document_id: 'doc-b', people: ['p4'], doc_type: 'passport' }),
      ],
    })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<HomePage spot={null} />)
    await screen.findByText('6 things need you today')
    const recent = await screen.findByRole('region', { name: 'Recently filed' })
    expect(await within(recent).findAllByRole('link', { name: /Passport/ })).toHaveLength(2)
    const kiran = screen.getByRole('button', { name: "Only Kiran's papers" })
    expect(kiran).toHaveAttribute('aria-pressed', 'false')
    await user.click(kiran)
    expect(kiran).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('Renew vehicle insurance')).toBeInTheDocument()
    expect(screen.queryByText('Locked PDF')).not.toBeInTheDocument()
    expect(within(recent).getAllByRole('link', { name: /Passport/ })).toHaveLength(1)
    expect(screen.getByRole('status')).toHaveTextContent("Showing only Kiran's papers")
    // Esc puts everyone back.
    await user.keyboard('{Escape}')
    expect(kiran).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByText('Locked PDF')).toBeInTheDocument()
    // So does the link, and it hands the focus back to the face.
    await user.click(kiran)
    await user.click(screen.getByRole('button', { name: 'Show everyone' }))
    expect(within(recent).getAllByRole('link', { name: /Passport/ })).toHaveLength(2)
    expect(kiran).toHaveFocus()
    // A second click on the same face also clears.
    await user.click(kiran)
    await user.click(kiran)
    expect(screen.getByText('Locked PDF')).toBeInTheDocument()
  })

  test('a column with nothing left for that person says so', async () => {
    serve(SIX)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<HomePage spot={null} />)
    await screen.findByText('6 things need you today')
    await user.click(screen.getByRole('button', { name: "Only Suresh's papers" }))
    expect(screen.getAllByText('Nothing for Suresh here.')).toHaveLength(4)
  })
})

describe('the hello', () => {
  test('names the day and the date, once, as the title of the page', async () => {
    serve()
    render(<HomePage spot={null} />)
    expect(screen.getByRole('heading', { level: 1, name: 'Sunday' })).toBeInTheDocument()
    expect(screen.getByText('29 November 2026')).toBeInTheDocument()
    await screen.findByText('Nothing needs you today')
  })
})

describe('the ticket buttons', () => {
  test('Done marks a reminder done and reads the board again', async () => {
    const api = serve({
      ...SIX,
      extra: (call) =>
        call.method === 'POST' && call.path === '/v1/reminders/k1/done' ? { body: {} } : undefined,
    })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<HomePage spot={null} />)
    const due = await column('Due soon')
    await user.click(within(due).getByRole('button', { name: 'Done: Renew vehicle insurance' }))
    await waitFor(() =>
      expect(api.calls.some((c) => c.path === '/v1/reminders/k1/done')).toBe(true),
    )
    await waitFor(() => expect(api.calls.filter((c) => c.path === '/v1/coming-up').length).toBe(2))
  })

  test('Snooze puts a reminder back a week', async () => {
    const api = serve({
      ...SIX,
      extra: (call) =>
        call.method === 'POST' && call.path === '/v1/reminders/k1/snooze'
          ? { body: {} }
          : undefined,
    })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<HomePage spot={null} />)
    const due = await column('Due soon')
    await user.click(within(due).getByRole('button', { name: 'Snooze: Renew vehicle insurance' }))
    await waitFor(() =>
      expect(api.calls.find((c) => c.path === '/v1/reminders/k1/snooze')?.body).toEqual({
        until: '2026-12-06',
      }),
    )
  })

  test('a refusal is said in the column and nothing is hidden', async () => {
    serve({
      ...SIX,
      extra: (call) =>
        call.path === '/v1/reminders/k1/done'
          ? { status: 409, body: { detail: 'That reminder is already done.' } }
          : undefined,
    })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<HomePage spot={null} />)
    const due = await column('Due soon')
    await user.click(within(due).getByRole('button', { name: 'Done: Renew vehicle insurance' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('That reminder is already done.')
    expect(screen.getByText('Renew vehicle insurance')).toBeInTheDocument()
  })

  test('a missing paper links to the Inbox; an answer links to the Inbox', async () => {
    serve(SIX)
    render(<HomePage spot={null} />)
    const missing = await column('Missing')
    expect(within(missing).getAllByRole('link', { name: 'Add it' })[0]).toHaveAttribute(
      'href',
      '/inbox',
    )
    const answer = await column('Needs your answer')
    expect(within(answer).getByRole('link', { name: 'Answer' })).toHaveAttribute('href', '/inbox')
  })
})

describe('links', () => {
  test('a card, a ticket title and a button move inside the app, and a modified click is left to the browser', async () => {
    serve({
      ...SIX,
      activity: [activityEntry({ document_id: 'doc-a' })],
      rows: [row({ document_id: 'doc-a' })],
    })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<HomePage spot={null} />)
    const card = await screen.findByRole('link', { name: /Health policy, Care Health/ })
    await user.keyboard('{Meta>}')
    await user.click(card)
    await user.keyboard('{/Meta}')
    expect(window.location.pathname).toBe('/')
    await user.click(card)
    expect(window.location.pathname).toBe('/doc/doc-a')

    window.history.replaceState(null, '', '/')
    await user.click(screen.getByRole('link', { name: 'Renew vehicle insurance' }))
    expect(window.location.pathname).toBe('/doc/doc-a')

    window.history.replaceState(null, '', '/')
    await user.keyboard('{Shift>}')
    await user.click(screen.getByRole('link', { name: 'Unlock' }))
    await user.keyboard('{/Shift}')
    expect(window.location.pathname).toBe('/')
    await user.click(screen.getByRole('link', { name: 'Unlock' }))
    expect(window.location.pathname).toBe('/inbox')
  })

  test('an expired paper with no reminder has an Open link instead of Done and Snooze', async () => {
    serve({ summaries: { p1: summary({ person_id: 'p1' }) } })
    render(<HomePage spot={null} />)
    const expired = await column('Expired')
    expect(within(expired).getByRole('link', { name: 'Open' })).toHaveAttribute(
      'href',
      '/doc/doc-pp',
    )
    expect(within(expired).queryByRole('button', { name: /Done|Snooze/ })).not.toBeInTheDocument()
  })

  test('says "needs" for one question and counts a single thing', async () => {
    serve({ needs: [lockedItem()] })
    render(<HomePage spot={null} />)
    expect(await screen.findByRole('button', { name: '1 needs your answer' })).toBeInTheDocument()
    expect(screen.getByText('1 thing needs you today')).toBeInTheDocument()
  })

  test('a Done that is already busy ignores a second click', async () => {
    let release: (reply: { body: object }) => void = () => undefined
    const api = serve({
      ...SIX,
      extra: (call) =>
        call.path === '/v1/reminders/k1/done'
          ? new Promise((resolve) => {
              release = resolve
            })
          : undefined,
    })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<HomePage spot={null} />)
    const done = await screen.findByRole('button', { name: 'Done: Renew vehicle insurance' })
    await user.click(done)
    await user.click(done)
    expect(api.calls.filter((c) => c.path === '/v1/reminders/k1/done')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Snooze: Renew vehicle insurance' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    release({ body: {} })
    await waitFor(() => expect(done).not.toHaveAttribute('aria-disabled'))
  })
})

describe('reads that fail', () => {
  test('a household that cannot be read takes down the paper columns and nothing else', async () => {
    const api = serve({ ...SIX, fail: ['/v1/people'] })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<HomePage spot={null} />)
    const missing = await column('Missing')
    expect(within(missing).getByRole('alert')).toHaveTextContent('/v1/people is not answering.')
    expect(within(await column('Expired')).getByRole('alert')).toBeInTheDocument()
    expect(within(await column('Due soon')).getAllByRole('listitem')).toHaveLength(1)
    await user.click(within(missing).getByRole('button', { name: 'Try again' }))
    await waitFor(() =>
      expect(api.calls.filter((c) => c.path === '/v1/people').length).toBeGreaterThan(2),
    )
  })

  test('a person whose page cannot be read takes down the paper columns', async () => {
    serve({
      ...SIX,
      extra: (call) =>
        call.path === '/v1/people/p2/what-we-have'
          ? { status: 500, body: { detail: 'Kavita is not answering.' } }
          : undefined,
    })
    render(<HomePage spot={null} />)
    expect(await within(await column('Missing')).findByRole('alert')).toHaveTextContent(
      'Kavita is not answering.',
    )
    expect(within(await column('Needs your answer')).getAllByRole('listitem')).toHaveLength(2)
  })

  test('a read that is left behind is dropped without an error', async () => {
    serve({ extra: () => 'hang' })
    const view = render(<HomePage spot={null} />)
    view.unmount()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
