import { act, render, screen, waitFor, within } from '@testing-library/react'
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

let detailsSheetStyle: HTMLStyleElement | null = null

// The Home screen runs on the day 2026-11-29, the day the fixtures are dated against.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 10, 29, 10, 0, 0) })
  Element.prototype.scrollIntoView = vi.fn<(arg?: boolean | ScrollIntoViewOptions) => void>()
  detailsSheetStyle = document.createElement('style')
  detailsSheetStyle.textContent = '.home .tk:not([open]) > :not(summary) { display: none; }'
  document.head.append(detailsSheetStyle)
})
afterEach(() => {
  detailsSheetStyle?.remove()
  detailsSheetStyle = null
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
  handled?: string[] // documents whose reminder was dealt with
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
      return {
        body: {
          reminders: world.reminders ?? [],
          count_due_now: 0,
          handled_documents: world.handled ?? [],
        },
      }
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

  test('filed this week counts filings of the last seven days whose paper is still in the list', async () => {
    const at = (day: string, over: Partial<ActivityOut> = {}) =>
      activityEntry({ time: `${day}T09:00:00+05:30`, ...over })
    serve({
      rows: ['a', 'b', 'c'].map((id) => row({ document_id: `doc-${id}` })),
      activity: [
        at('2026-11-29', { id: 9, document_id: 'doc-a' }),
        at('2026-11-29', { id: 10, document_id: 'doc-undone' }), // its paper is gone: not counted
        at('2026-11-23', { id: 8, document_id: 'doc-b' }), // six days ago: in
        at('2026-11-22', { id: 7, document_id: 'doc-c' }), // seven days ago: out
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

  test("the household's own expired paper is on the board, with Home as its owner", async () => {
    const rent = {
      ...PAN_MISSING,
      document_id: 'ra',
      doc_type: 'rent_agreement',
      type_label: 'rent agreement',
      status: 'expired' as const,
      due: '2026-11-01',
    }
    serve({
      summaries: {
        home: summary({ person_id: 'home', name: 'Home', attention: [rent], groups: [] }),
      },
    })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<HomePage spot={null} />)
    const expired = await column('Expired')
    const sum = await within(expired).findByText('Rent agreement')
    expect(within(expired).getByText('Home')).toBeInTheDocument()
    await user.click(sum.closest('summary')!)
    expect(within(expired).getByRole('link', { name: 'Open: Rent agreement' })).toBeInTheDocument()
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
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const { container } = render(<HomePage spot={null} />)
    const answer = await column('Needs your answer')
    const [question, locked] = within(answer).getAllByRole('listitem')
    expect(within(question!).getByText('Ravi')).toBeInTheDocument()
    expect(within(question!).getByText('Kavita')).toBeInTheDocument()
    expect(question!.querySelectorAll('.pp.maybe')).toHaveLength(2)
    expect(locked!.querySelectorAll('.pp')).toHaveLength(0)
    await user.click(locked!.querySelector('summary')!)
    expect(within(locked!).getByRole('link', { name: 'Unlock' })).toHaveAttribute(
      'href',
      `/inbox?item=${lockedItem().id}`,
    )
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
    expect(screen.queryByText('policy-locked.pdf')).not.toBeInTheDocument()
    expect(within(recent).getAllByRole('link', { name: /Passport/ })).toHaveLength(1)
    expect(screen.getByRole('status')).toHaveTextContent("Showing only Kiran's papers")
    // Esc puts everyone back.
    await user.keyboard('{Escape}')
    expect(kiran).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByText('policy-locked.pdf')).toBeInTheDocument()
    // So does the link, and it hands the focus back to the face.
    await user.click(kiran)
    await user.click(screen.getByRole('button', { name: 'Show everyone' }))
    expect(within(recent).getAllByRole('link', { name: /Passport/ })).toHaveLength(2)
    expect(kiran).toHaveFocus()
    // A second click on the same face also clears.
    await user.click(kiran)
    await user.click(kiran)
    expect(screen.getByText('policy-locked.pdf')).toBeInTheDocument()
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

describe('the column headings', () => {
  test('each has its status icon in a tile', async () => {
    serve()
    render(<HomePage spot={null} />)
    await screen.findByText('Nothing needs you today')
    const tiles = document.querySelectorAll('.group-head .group-tile')
    expect(tiles).toHaveLength(4)
    for (const tile of tiles) expect(tile.querySelector('svg')).not.toBeNull()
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

  test('moves on to the next day when the tab comes back after midnight', async () => {
    serve()
    render(<HomePage spot={null} />)
    await screen.findByText('Nothing needs you today')
    vi.setSystemTime(new Date(2026, 10, 30, 8, 0, 0))
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(screen.getByRole('heading', { level: 1, name: 'Monday' })).toBeInTheDocument()
    expect(screen.getByText('30 November 2026')).toBeInTheDocument()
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
    await user.click(screen.getByText('Renew vehicle insurance').closest('summary')!)
    await user.click(screen.getByRole('link', { name: 'Open: Renew vehicle insurance' }))
    expect(window.location.pathname).toBe('/doc/doc-a')

    window.history.replaceState(null, '', '/')
    await user.click(screen.getByText('policy-locked.pdf').closest('summary')!)
    await user.keyboard('{Shift>}')
    await user.click(screen.getByRole('link', { name: 'Unlock' }))
    await user.keyboard('{/Shift}')
    expect(window.location.pathname).toBe('/')
    await user.click(screen.getByRole('link', { name: 'Unlock' }))
    expect(window.location.pathname).toBe('/inbox')
  })

  test('Answer, Replace and Add it are links to the Inbox; Done, Snooze and Not needed are buttons', async () => {
    serve({
      ...SIX,
      reminders: [
        reminder({ key: 'k1', title: 'Renew vehicle insurance', person_ids: ['p3'] }),
        reminder({ key: 'k2', title: 'Renew passport', due: '2026-10-01', document_id: 'doc-x' }),
      ],
    })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<HomePage spot={null} />)
    const href = (region: HTMLElement, name: string) =>
      within(region).getByRole('link', { name }).getAttribute('href')
    const openAll = async (region: HTMLElement) => {
      for (const sum of region.querySelectorAll('summary')) await user.click(sum)
    }
    const due = await column('Due soon')
    await openAll(due)
    expect(within(due).getByRole('button', { name: 'Done: Renew vehicle insurance' })).toBeVisible()
    expect(
      within(due).getByRole('button', { name: 'Snooze: Renew vehicle insurance' }),
    ).toBeVisible()
    const expired = await column('Expired')
    await openAll(expired)
    // A reminder can be snoozed; a paper that only expired cannot.
    expect(href(expired, 'Replace: Renew passport')).toBe('/inbox')
    expect(within(expired).getByRole('button', { name: 'Snooze: Renew passport' })).toBeVisible()
    expect(href(expired, 'Replace: Passport')).toBe('/inbox')
    expect(
      within(expired).queryByRole('button', { name: 'Snooze: Passport' }),
    ).not.toBeInTheDocument()
    const missing = await column('Missing')
    await openAll(missing)
    expect(href(missing, 'Add it: PAN card')).toBe('/inbox')
    expect(within(missing).getByRole('button', { name: 'Not needed: PAN card' })).toBeVisible()
    const answer = await column('Needs your answer')
    await openAll(answer)
    const answers = within(answer).getAllByRole('link', { name: /Answer|Unlock/ })
    // blind-2: each opens its own question, not the first one waiting.
    expect(answers.map((a) => a.getAttribute('href'))).toEqual(
      SIX.needs!.map((n) => `/inbox?item=${n.id}`),
    )
    expect(within(answer).queryByRole('button')).not.toBeInTheDocument()
  })

  test('meta lines: who is named, the file of a locked PDF, where a missing paper is listed', async () => {
    serve(SIX)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<HomePage spot={null} />)
    const answer = await column('Needs your answer')
    for (const sum of answer.querySelectorAll('summary')) await user.click(sum)
    const [question, locked] = within(answer).getAllByRole('listitem')
    expect(question).toHaveTextContent('Names on it:')
    expect(locked).toHaveTextContent('policy-locked.pdf')
    expect(locked).not.toHaveTextContent('Names on it:')
    const missing = await column('Missing')
    for (const sum of missing.querySelectorAll('summary')) await user.click(sum)
    expect(missing).toHaveTextContent('Not on file')
    expect(missing).toHaveTextContent('on the ID checklist')
  })

  test('says "needs" for one question and counts a single thing', async () => {
    serve({ needs: [lockedItem()] })
    render(<HomePage spot={null} />)
    expect(await screen.findByRole('button', { name: '1 needs your answer' })).toBeInTheDocument()
    expect(screen.getByText('1 thing needs you today')).toBeInTheDocument()
  })

  test('the summary does not state counts it could not read', async () => {
    serve({ fail: ['/v1/needs-a-look'] })
    render(<HomePage spot={null} />)
    expect(await screen.findByText('Some of this could not be read')).toBeInTheDocument()
    expect(screen.queryByText('Nothing needs you today')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Needs your answer: not read' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /0 need your answer/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '0 due soon' })).toBeInTheDocument()
  })
})

describe('reads that fail', () => {
  test('Try again keeps the other columns, stays on its button while it works, then moves to the heading', async () => {
    let up = false
    let release: (reply: { body: unknown }) => void = () => undefined
    serve({
      ...SIX,
      extra: (call) =>
        call.path === '/v1/needs-a-look'
          ? up
            ? new Promise((resolve) => {
                release = resolve
              })
            : { status: 500, body: { detail: 'Waiting files could not be read.' } }
          : undefined,
    })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<HomePage spot={null} />)
    const answer = await column('Needs your answer')
    const retry = await within(answer).findByRole('button', { name: 'Try again' })
    up = true
    await user.click(retry)
    // The button stays, busy and focused; the summary and the other columns stay.
    expect(retry).toBeInTheDocument()
    expect(retry).toHaveAttribute('aria-disabled', 'true')
    expect(retry).toHaveFocus()
    expect(screen.getByRole('button', { name: '1 due soon' })).toBeInTheDocument()
    expect(within(await column('Due soon')).getAllByRole('listitem')).toHaveLength(1)
    expect(screen.queryByText('Loading what needs you.')).not.toBeInTheDocument()
    release({ body: [waitingItem()] })
    await waitFor(() => expect(within(answer).getAllByRole('listitem')).toHaveLength(1))
    // The focus moves just after the rows are drawn.
    await waitFor(() =>
      expect(within(answer).getByRole('heading', { name: 'Needs your answer' })).toHaveFocus(),
    )
  })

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

describe('carried from the Home review', () => {
  test('the summary bar scrolls to a column with the mouse and stays hidden from a screen reader', async () => {
    serve(SIX)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const { container } = render(<HomePage spot={null} />)
    await screen.findByText('6 things need you today')
    const bar = container.querySelector('.bar')!
    expect(bar).toHaveAttribute('aria-hidden', 'true')
    expect(within(bar as HTMLElement).queryByRole('button')).not.toBeInTheDocument()
    await user.click(bar.querySelector('.bar-due')!)
    const [element] = vi.mocked(Element.prototype.scrollIntoView).mock.contexts
    expect(element).toBe(await column('Due soon'))
  })

  test("with a face picked, the summary and the column counts are that person's and agree", async () => {
    serve(SIX)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<HomePage spot={null} />)
    await screen.findByText('6 things need you today')
    await user.click(screen.getByRole('button', { name: "Only Kiran's papers" }))
    // Kiran owns the vehicle insurance reminder and is a guess on the question.
    expect(screen.getByRole('button', { name: '1 due soon' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '0 missing' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '0 expired' })).toBeInTheDocument()
    expect(screen.getByText('1 thing needs you today')).toBeInTheDocument()
    const missing = await column('Missing')
    expect(missing.querySelector('.group-count')).toHaveTextContent('0')
    expect((await column('Due soon')).querySelector('.group-count')).toHaveTextContent('1')
  })

  test('when reminders cannot be read the Expired column still shows the expired papers, with a note and Try again', async () => {
    const api = serve({ ...SIX, fail: ['/v1/coming-up'] })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<HomePage spot={null} />)
    const expired = await column('Expired')
    // Ravi's passport expired and has no reminder of its own to read.
    const passportSum = await within(expired).findByText('Passport')
    await user.click(passportSum.closest('summary')!)
    expect(within(expired).getByRole('link', { name: 'Replace: Passport' })).toBeVisible()
    expect(within(expired).getByRole('alert')).toHaveTextContent('Reminders could not be read.')
    const before = api.calls.filter((c) => c.path === '/v1/coming-up').length
    const people = api.calls.filter((c) => c.path === '/v1/people').length
    await user.click(within(expired).getByRole('button', { name: 'Try again' }))
    await waitFor(() =>
      expect(api.calls.filter((c) => c.path === '/v1/coming-up').length).toBe(before + 1),
    )
    // Only the read that failed is asked again.
    expect(api.calls.filter((c) => c.path === '/v1/people').length).toBe(people)
  })

  test('an expired paper whose reminder was handled does not come back as an expired ticket', async () => {
    serve({ ...SIX, handled: ['doc-pp'] })
    render(<HomePage spot={null} />)
    await screen.findByText('5 things need you today')
    expect(within(await column('Expired')).queryByText('Passport')).not.toBeInTheDocument()
  })

  test('Try again on Recently filed hands the keyboard to its heading once it reads', async () => {
    let up = false
    serve({
      extra: (call) =>
        call.path.startsWith('/v1/activity') && !up
          ? { status: 500, body: { detail: 'The filings could not be read.' } }
          : undefined,
    })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<HomePage spot={null} />)
    const region = await screen.findByRole('region', { name: 'Recently filed' })
    up = true
    await user.click(await within(region).findByRole('button', { name: 'Try again' }))
    await within(region).findByText('Nothing has been filed yet.')
    expect(within(region).getByRole('heading', { name: 'Recently filed' })).toHaveFocus()
  })

  test('a Try again that fails again leaves the focus alone, and a later read does not take it', async () => {
    let state: 'down' | 'up' = 'down'
    let reads = 0
    serve({
      extra: (call) => {
        if (!call.path.startsWith('/v1/activity')) return undefined
        reads += 1
        return state === 'down'
          ? { status: 500, body: { detail: 'The filings could not be read.' } }
          : undefined
      },
    })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<HomePage spot={null} />)
    const region = await screen.findByRole('region', { name: 'Recently filed' })
    const retry = await within(region).findByRole('button', { name: 'Try again' })
    await user.click(retry)
    await waitFor(() => expect(reads).toBe(2))
    await waitFor(() => expect(retry).not.toHaveAttribute('aria-disabled'))
    expect(retry).toHaveFocus() // still on the button; nothing took it
    // The next click starts a new wish; the old one was dropped when the read failed.
    state = 'up'
    await user.click(retry)
    await within(region).findByText('Nothing has been filed yet.')
    expect(within(region).getByRole('heading', { name: 'Recently filed' })).toHaveFocus()
  })
})

describe('Finder sheets', () => {
  test('each column is a sheet with its heading row', async () => {
    serve(SIX)
    render(<HomePage spot={null} />)
    await screen.findByText('6 things need you today')
    const sheets = document.querySelectorAll('.board section.group')
    expect(sheets).toHaveLength(4)
    for (const sheet of sheets) {
      expect(sheet).toHaveAttribute('data-status')
      const head = sheet.querySelector(':scope > .group-head')!
      expect(head).not.toBeNull()
      expect(head.querySelector('.group-tile svg')).not.toBeNull()
      expect(head.querySelector('.group-count')).not.toBeNull()
    }
  })

  test('at most one filled button is on screen with one ticket open', async () => {
    serve(SIX)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<HomePage spot={null} />)
    await screen.findByText('6 things need you today')
    const visibleFilled = () =>
      [...document.querySelectorAll<HTMLElement>('.b.p')].filter(
        (el) => el.closest('details[open]') !== null,
      )
    expect(visibleFilled()).toHaveLength(0)
    await user.click(screen.getByText('Renew vehicle insurance').closest('summary')!)
    expect(visibleFilled()).toHaveLength(1)
  })
})
