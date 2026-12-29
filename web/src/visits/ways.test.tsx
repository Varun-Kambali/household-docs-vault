import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'

import type { OpenVisitOut } from '../api/types.ts'
import { buildBoard } from '../home/board.ts'
import { stubApi } from '../test/api.ts'
import { visit } from './testData.ts'
import { VisitLink } from './VisitLink.tsx'
import { VisitRows } from './VisitRows.tsx'

const one = (given: Partial<OpenVisitOut> = {}): OpenVisitOut => ({
  id: 'doc-visit',
  person: 'p6',
  person_name: 'Meera Rao',
  day: '2026-12-14',
  state: 'to_check',
  trouble: null,
  locked: null,
  ...given,
})

describe('the Inbox rows', () => {
  test('only a ready or failed visit is a link, and one being heard says papers wait', async () => {
    stubApi(() => ({
      body: [
        one(),
        one({ id: 'b', state: 'hearing', day: '2026-12-15' }),
        one({ id: 'c', state: 'failed', day: '2026-12-16' }),
      ],
    }))
    render(<VisitRows version={0} />)
    expect(
      await screen.findByRole('link', { name: /Meera's visit, 14 December.*Ready to check/ }),
    ).toHaveAttribute('href', '/visits/doc-visit')
    expect(screen.getByRole('link', { name: /16 December.*Could not be heard/ })).toBeVisible()
    expect(screen.queryByRole('link', { name: /15 December/ })).toBeNull()
    expect(screen.getByText('Being heard')).toBeInTheDocument()
    expect(screen.getByText(/Papers wait until this visit is heard/)).toBeInTheDocument()
  })

  test('nothing is drawn with no visit', async () => {
    const api = stubApi(() => ({ body: [] }))
    const { container } = render(<VisitRows version={0} />)
    await Promise.resolve()
    expect(api.calls).toHaveLength(1)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('the recording page', () => {
  test.each([
    ['to_check', 'Check the visit'],
    ['confirmed', 'See the checked visit'],
  ] as const)('%s has the button %s', async (state, words) => {
    stubApi(() => ({ body: visit({ state }) }))
    render(<VisitLink id="doc-visit" />)
    expect(await screen.findByRole('link', { name: words })).toHaveAttribute(
      'href',
      '/visits/doc-visit',
    )
  })

  test.each([
    ['waiting', 'Waiting to be heard.'],
    ['hearing', 'Arca is listening to this visit.'],
    ['drafting', 'Arca is writing down what was said.'],
  ] as const)('%s is one line', async (state, words) => {
    stubApi(() => ({ body: visit({ state }) }))
    render(<VisitLink id="doc-visit" />)
    expect(await screen.findByText(words)).toBeInTheDocument()
    expect(screen.queryByRole('link')).toBeNull()
  })
})

describe('a recording that is looked at while it is being heard', () => {
  afterEach(() => vi.useRealTimers())
  const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

  test('gets its button by itself, and then is not read again', async () => {
    vi.useFakeTimers()
    const states = ['waiting', 'hearing', 'drafting', 'to_check'] as const
    let reads = 0
    const api = stubApi(() => ({ body: visit({ state: states[Math.min(reads++, 3)]! }) }))
    render(<VisitLink id="doc-visit" />)
    await later(0)
    expect(screen.getByText('Waiting to be heard.')).toBeInTheDocument()
    await later(10_000)
    expect(screen.getByText('Arca is listening to this visit.')).toBeInTheDocument()
    await later(10_000)
    expect(screen.getByText('Arca is writing down what was said.')).toBeInTheDocument()
    await later(10_000)
    expect(screen.getByRole('link', { name: 'Check the visit' })).toBeInTheDocument()
    await later(60_000)
    expect(api.calls).toHaveLength(4)
  })

  test('and looks at once when the person comes back to it', async () => {
    vi.useFakeTimers()
    let state: 'hearing' | 'to_check' = 'hearing'
    stubApi(() => ({ body: visit({ state }) }))
    render(<VisitLink id="doc-visit" />)
    await later(0)
    state = 'to_check'
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await later(0)
    expect(screen.getByRole('link', { name: 'Check the visit' })).toBeInTheDocument()
  })
})

describe('Home', () => {
  test('a visit to check or failed is a ticket for its person, one being heard is none', () => {
    const board = buildBoard({
      needs: [],
      coming: { reminders: [], count_due_now: 0, handled_documents: [] },
      summaries: new Map(),
      today: '2026-12-15',
      visits: [
        one(),
        one({ id: 'b', state: 'hearing' }),
        one({ id: 'c', state: 'failed', trouble: 'crashed' }),
      ],
    })
    expect(board.answer.map((t) => [t.visit, t.title, t.need, t.owners])).toEqual([
      ['doc-visit', "Meera's visit, 14 December", 'Ready to check', ['p6']],
      ['c', "Meera's visit, 14 December", 'Could not be heard', ['p6']],
    ])
    expect(board.answer[1]!.full).toBe('Listening stopped before the end. Try again.')
    expect(board.answer.map((t) => t.unheard)).toEqual([false, true])
  })
})

describe('a Mac that cannot listen', () => {
  const stuck = one({ state: 'waiting', trouble: 'not_set_up' })

  test('the Inbox says so, and promises no wait', async () => {
    stubApi(() => ({ body: [stuck] }))
    render(<VisitRows version={1} />)
    expect(await screen.findByText('Listening is not set up on this Mac.')).toBeInTheDocument()
    expect(screen.queryByText(/Papers wait/)).toBeNull()
  })

  test('the recording says so', async () => {
    stubApi(() => ({ body: visit({ state: 'waiting', trouble: 'not_set_up' }) }))
    render(<VisitLink id="doc-visit" />)
    expect(await screen.findByText('Listening is not set up on this Mac.')).toBeInTheDocument()
  })
})
