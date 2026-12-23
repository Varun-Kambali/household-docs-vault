import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { QueryIn, RowOut } from '../api/types.ts'
import { useRoute } from '../app/location.ts'
import {
  type Call,
  type Reply,
  document as docOut,
  listOut,
  listQuery,
  remindMade,
  row,
  stubApi,
} from '../test/api.ts'
import { AreaPage } from './AreaPage.tsx'

// The Rao household, as the people list gives it.
const FOUR = [
  { id: 'p1', name: 'Ravi Kumar Rao' },
  { id: 'p2', name: 'Kavita Rao' },
  { id: 'p3', name: 'Kiran Rao' },
  { id: 'p4', name: 'Suresh Rao' },
]

// Three papers: this year (with a date to come), last year, and an older one with two owners.
const HEALTH = row({
  document_id: 'doc-a',
  doc_type: 'health_policy',
  people: ['p2'],
  date: '2026-12-20',
  key_fields: { insurer: 'Care Health', policy_number: 'P/21/2138/5675525' },
  field_kinds: { insurer: 'text', policy_number: 'identifier' },
  lines: [{ page: 0, idx: 3, bbox: [0.07, 0.15, 0.17, 0.16] }],
})
const LIFE = row({
  document_id: 'doc-b',
  doc_type: 'life_policy',
  people: ['p1'],
  date: '2025-03-01',
  key_fields: { insurer: 'Acme Life' },
  field_kinds: { insurer: 'text' },
  lines: [],
})
const VEHICLE = row({
  document_id: 'doc-c',
  doc_type: 'vehicle_policy',
  people: ['p1', 'p3'],
  date: '2023-01-10',
  key_fields: { insurer: 'Zeta General' },
  field_kinds: { insurer: 'text' },
  lines: [],
})
const NO_DATE = row({
  document_id: 'doc-d',
  doc_type: 'home_policy',
  people: ['home'],
  date: null,
  key_fields: {},
  field_kinds: {},
  lines: [],
})
const ALL = [HEALTH, LIFE, VEHICLE]

const inRange = (r: RowOut, range: QueryIn['range']): boolean =>
  range == null ||
  (r.date !== null &&
    (range.start == null || r.date >= range.start) &&
    (range.end == null || r.date <= range.end))

// The list API as far as the page needs it. As on the server, a kind or an area lets a paper in,
// so a kind sent beside its area narrows nothing; the people and the range narrow the rows.
function lists(rows: RowOut[]) {
  return (call: Call): Reply | undefined => {
    if (call.path !== '/v1/search/list') return undefined
    const query = (call.body as { query: QueryIn }).query
    const kept = rows.filter(
      (r) =>
        (query.people.length === 0 || query.people.some((id) => r.people.includes(id))) &&
        ((query.types.length === 0 && query.areas.length === 0) ||
          query.types.includes(r.doc_type as never) ||
          query.areas.includes(r.area as never)) &&
        inRange(r, query.range),
    )
    return { body: listOut({ rows: kept, query: listQuery({ areas: query.areas, role: null }) }) }
  }
}

function Host() {
  const route = useRoute()
  return route.name === 'area' ? (
    <AreaPage area={route.area} list={route.list} sort={route.sort} />
  ) : (
    <p>Elsewhere</p>
  )
}

function show(
  path = '/area/insurance',
  options: { rows?: RowOut[]; extra?: (call: Call) => Reply | undefined } = {},
) {
  const api = stubApi((call) => {
    const mine = options.extra?.(call)
    if (mine !== undefined) return mine
    if (call.path === '/v1/people') return { body: FOUR }
    if (call.method === 'POST' && call.path === '/v1/reminders') return { body: remindMade() }
    if (call.method === 'DELETE' && call.path.startsWith('/v1/reminders/custom/')) {
      return { status: 204 }
    }
    if (call.path === '/v1/documents/doc-a') {
      return {
        body: docOut({ field_lines: { policy_number: { page: 1, lines: [4] } } }),
      }
    }
    return lists(options.rows ?? ALL)(call)
  })
  window.history.replaceState(null, '', path)
  return { ...api, ...render(<Host />) }
}

const listCalls = (calls: Call[]) => calls.filter((c) => c.path === '/v1/search/list')
const names = () =>
  within(screen.getByRole('list', { name: 'Documents' }))
    .getAllByRole('link')
    .map((link) => link.querySelector('.row-name')?.textContent)

function wide() {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 10, 20, 10, 0, 0) })
  window.localStorage.clear()
})
afterEach(() => {
  vi.useRealTimers()
  window.history.replaceState(null, '', '/')
})

describe('the header', () => {
  test('the area tile, its name, and how many papers and people', async () => {
    show()
    const title = await screen.findByRole('heading', { level: 1, name: 'Insurance' })
    const head = title.closest('header') as HTMLElement
    expect(head.querySelector('.tile')).not.toBeNull()
    await waitFor(() => expect(head).toHaveTextContent('3 papers · 3 people'))
  })

  test('one paper and one person use the singular', async () => {
    show('/area/insurance', { rows: [LIFE] })
    expect(await screen.findByText('1 paper · 1 person')).toBeInTheDocument()
  })

  test('the list and grid buttons are a pair, with the list pressed first', async () => {
    show()
    const pair = await screen.findByRole('group', { name: 'View' })
    expect(within(pair).getByRole('button', { name: 'List view' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(within(pair).getByRole('button', { name: 'Grid view' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })
})

describe('the rows', () => {
  test('are newest first by default, each with its name, owners, date and kind', async () => {
    show()
    await screen.findByRole('list', { name: 'Documents' })
    expect(names()).toEqual([
      'Health policy, Care Health',
      'Life policy, Acme Life',
      'Vehicle policy, Zeta General',
    ])
    const first = screen.getAllByRole('link')[0]!
    expect(first).toHaveTextContent('Kavita')
    expect(first).toHaveTextContent('20 Dec 2026')
    expect(first.querySelector('.thumb')).toHaveAttribute('aria-hidden', 'true')
    // The kind is in the name once, not again beside the owners.
    expect(first.querySelector('.row-type')).toBeNull()
    // Two owners are two named dots.
    expect(screen.getAllByRole('link')[2]).toHaveTextContent('Ravi, Kiran')
  })

  test('a paper with no date says so and goes last', async () => {
    show('/area/insurance', { rows: [NO_DATE, ...ALL] })
    await screen.findByRole('list', { name: 'Documents' })
    expect(names().at(-1)).toBe('Home policy')
    expect(screen.getByText('No date')).toBeInTheDocument()
  })
})

describe('Who', () => {
  test('a chip narrows the list and the address, and a second chip widens it', async () => {
    const user = userEvent.setup()
    const { calls } = show()
    await screen.findByRole('list', { name: 'Documents' })
    const who = screen.getByRole('group', { name: 'Who' })
    await user.click(within(who).getByRole('button', { name: 'Ravi' }))
    await waitFor(() => expect(names()).toHaveLength(2))
    expect(window.location.pathname + window.location.search).toBe(
      '/area/insurance?people=p1&areas=insurance',
    )
    expect(within(who).getByRole('button', { name: 'Ravi' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(listCalls(calls).at(-1)?.body).toMatchObject({ query: { people: ['p1'] } })
    await user.click(within(who).getByRole('button', { name: 'Kavita' }))
    await waitFor(() => expect(names()).toHaveLength(3))
    expect(window.location.search).toBe('?people=p1%2Cp2&areas=insurance')
  })

  test('taking the last chip off goes back to the bare path', async () => {
    const user = userEvent.setup()
    show()
    await screen.findByRole('list', { name: 'Documents' })
    const chip = within(screen.getByRole('group', { name: 'Who' })).getByRole('button', {
      name: 'Kavita',
    })
    await user.click(chip)
    await waitFor(() => expect(names()).toHaveLength(1))
    await user.click(chip)
    await waitFor(() => expect(names()).toHaveLength(3))
    expect(window.location.pathname + window.location.search).toBe('/area/insurance')
  })

  test('an address with people has their chips on', async () => {
    show('/area/insurance?people=p3&areas=insurance')
    await screen.findByRole('list', { name: 'Documents' })
    expect(screen.getByRole('button', { name: 'Kiran' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Ravi' })).toHaveAttribute('aria-pressed', 'false')
    expect(names()).toEqual(['Vehicle policy, Zeta General'])
  })
})

describe('When', () => {
  test.each([
    ['This year', { start: '2026-01-01', end: null }, 'from=2026-01-01', ['doc-a']],
    ['Last year', { start: '2025-01-01', end: '2025-12-31' }, 'from=2025-01-01', ['doc-b']],
    ['Older', { start: null, end: '2024-12-31' }, 'to=2024-12-31', ['doc-c']],
  ])('%s asks for its range and shows it in the address', async (label, range, param, ids) => {
    const user = userEvent.setup()
    const { calls } = show()
    await screen.findByRole('list', { name: 'Documents' })
    const when = screen.getByRole('group', { name: 'When' })
    expect(within(when).getByRole('button', { name: 'Any time' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await user.click(within(when).getByRole('button', { name: label }))
    await waitFor(() => expect(names()).toHaveLength(ids.length))
    expect(window.location.search).toContain(param)
    expect(listCalls(calls).at(-1)?.body).toMatchObject({ query: { range } })
    expect(within(when).getByRole('button', { name: label })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  test('Any time takes the range off again', async () => {
    const user = userEvent.setup()
    show('/area/insurance?from=2025-01-01&to=2025-12-31&areas=insurance')
    await screen.findByRole('list', { name: 'Documents' })
    const when = screen.getByRole('group', { name: 'When' })
    expect(within(when).getByRole('button', { name: 'Last year' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await user.click(within(when).getByRole('button', { name: 'Any time' }))
    await waitFor(() => expect(names()).toHaveLength(3))
    expect(window.location.pathname + window.location.search).toBe('/area/insurance')
  })

  test('a range typed by hand leaves every choice off', async () => {
    show('/area/insurance?from=2026-03-03&areas=insurance')
    await screen.findByRole('list', { name: 'Documents' })
    const when = screen.getByRole('group', { name: 'When' })
    for (const button of within(when).getAllByRole('button')) {
      expect(button).toHaveAttribute('aria-pressed', 'false')
    }
  })
})

describe('Sort', () => {
  test('Oldest and Name reorder the rows already loaded, and are in the address', async () => {
    const user = userEvent.setup()
    const { calls } = show()
    await screen.findByRole('list', { name: 'Documents' })
    const sort = screen.getByRole('group', { name: 'Sort' })
    const before = listCalls(calls).length
    await user.click(within(sort).getByRole('button', { name: 'Oldest' }))
    expect(names()).toEqual([
      'Vehicle policy, Zeta General',
      'Life policy, Acme Life',
      'Health policy, Care Health',
    ])
    expect(window.location.pathname + window.location.search).toBe('/area/insurance?sort=oldest')
    await user.click(within(sort).getByRole('button', { name: 'Name' }))
    expect(names()).toEqual([
      'Health policy, Care Health',
      'Life policy, Acme Life',
      'Vehicle policy, Zeta General',
    ])
    expect(window.location.search).toBe('?sort=name')
    // Nothing was asked of the API for a new order.
    expect(listCalls(calls)).toHaveLength(before)
    await user.click(within(sort).getByRole('button', { name: 'Newest' }))
    expect(window.location.pathname + window.location.search).toBe('/area/insurance')
  })

  test('a sort and a filter live in one address, and each keeps the other', async () => {
    const user = userEvent.setup()
    show('/area/insurance?sort=oldest')
    await screen.findByRole('list', { name: 'Documents' })
    expect(
      within(screen.getByRole('group', { name: 'Sort' })).getByRole('button', { name: 'Oldest' }),
    ).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: 'Ravi' }))
    await waitFor(() => expect(names()).toHaveLength(2))
    expect(new URLSearchParams(window.location.search).get('sort')).toBe('oldest')
    expect(new URLSearchParams(window.location.search).get('people')).toBe('p1')
    expect(names()[0]).toBe('Vehicle policy, Zeta General')
  })
})

describe('the view', () => {
  test('Grid shows cards, remembers the choice for this area, and a reload keeps it', async () => {
    const user = userEvent.setup()
    const first = show()
    await screen.findByRole('list', { name: 'Documents' })
    await user.click(screen.getByRole('button', { name: 'Grid view' }))
    expect(screen.getByRole('button', { name: 'Grid view' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByRole('button', { name: 'List view' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    const cards = document.querySelectorAll('.grid .file')
    expect(cards).toHaveLength(3)
    expect(cards[0]).toHaveAttribute('href', '/doc/doc-a')
    expect(cards[0]).toHaveTextContent('Health policy, Care Health')
    expect(window.localStorage.getItem('arca.view.insurance')).toBe('grid')
    first.unmount()
    show()
    await screen.findByRole('button', { name: 'Grid view' })
    await waitFor(() => expect(document.querySelectorAll('.grid .file')).toHaveLength(3))
    expect(screen.getByRole('button', { name: 'Grid view' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  test('another area is not affected, and an unknown stored value means the list', async () => {
    window.localStorage.setItem('arca.view.tax', 'grid')
    window.localStorage.setItem('arca.view.insurance', 'banner')
    show()
    await screen.findByRole('list', { name: 'Documents' })
    expect(screen.getByRole('button', { name: 'List view' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  test('with storage off the choice still works for the visit', async () => {
    const user = userEvent.setup()
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('off')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('off')
    })
    show()
    await screen.findByRole('list', { name: 'Documents' })
    await user.click(screen.getByRole('button', { name: 'Grid view' }))
    expect(document.querySelectorAll('.grid .file')).toHaveLength(3)
  })
})

describe('the details pane on a wide screen', () => {
  test('is labelled and says how to choose until a paper is chosen, with a document glyph', async () => {
    wide()
    show()
    await screen.findByRole('list', { name: 'Documents' })
    const pane = screen.getByRole('complementary', { name: 'Details' })
    expect(pane).toHaveClass('area-pane-empty')
    expect(pane).toHaveTextContent('Choose a paper to see its details.')
    const empty = pane.querySelector('.pane-empty')!
    expect(empty.querySelector('svg.ic')).toHaveAttribute('aria-hidden', 'true')
  })

  test('choosing a row fills it: first page, key fields with their lines, Open, Remind me', async () => {
    wide()
    const user = userEvent.setup()
    const { calls } = show()
    await screen.findByRole('list', { name: 'Documents' })
    const rowLink = screen.getAllByRole('link')[0]!
    await user.click(rowLink)
    // Choosing does not leave the page.
    expect(window.location.pathname).toBe('/area/insurance')
    expect(rowLink).toHaveAttribute('aria-current', 'true')
    const pane = screen.getByRole('complementary', { name: 'Details: Health policy, Care Health' })
    const page = within(pane).getByRole('img', { name: 'Page 1 of Health policy, Care Health' })
    expect(page).toHaveAttribute('src', '/v1/documents/doc-a/pages/0.png?width=700')
    // The key fields: the one with lines opens the viewer at them.
    const field = await within(pane).findByRole('link', {
      name: /^Policy number P\/21\/2138\/5675525, show on page$/,
    })
    expect(field).toHaveAttribute('href', '/doc/doc-a?page=1&lines=4&field=policy_number')
    // A field with no lines is text, not a link.
    expect(within(pane).getByText('Care Health')).not.toHaveAttribute('href')
    expect(
      within(pane).getByRole('link', { name: 'Open Health policy, Care Health' }),
    ).toHaveAttribute('href', '/doc/doc-a?page=1&lines=3')
    await user.click(within(pane).getByRole('button', { name: /^Remind me/ }))
    await waitFor(() =>
      expect(calls.filter((c) => c.method === 'POST' && c.path === '/v1/reminders')).toHaveLength(
        1,
      ),
    )
    expect(await within(pane).findByText('Reminder set for 20 Dec 2026')).toBeInTheDocument()
    // The focus went to Undo, which takes the reminder off again.
    await waitFor(() => expect(within(pane).getByRole('button', { name: /^Undo/ })).toHaveFocus())
  })

  test('choosing with the keyboard fills it too', async () => {
    wide()
    const user = userEvent.setup()
    show()
    await screen.findByRole('list', { name: 'Documents' })
    screen.getAllByRole('link')[1]!.focus()
    await user.keyboard('{Enter}')
    expect(
      screen.getByRole('complementary', { name: 'Details: Life policy, Acme Life' }),
    ).toBeInTheDocument()
    expect(screen.getAllByRole('link')[1]).toHaveFocus()
    expect(window.location.pathname).toBe('/area/insurance')
  })

  test('a paper with no date to come has no Remind me', async () => {
    wide()
    const user = userEvent.setup()
    show()
    await screen.findByRole('list', { name: 'Documents' })
    await user.click(screen.getAllByRole('link')[1]!)
    const pane = screen.getByRole('complementary', { name: /^Details: Life/ })
    expect(within(pane).queryByRole('button', { name: /Remind me/ })).not.toBeInTheDocument()
  })

  test('clears when the chosen paper leaves the list after a filter', async () => {
    wide()
    const user = userEvent.setup()
    show()
    await screen.findByRole('list', { name: 'Documents' })
    await user.click(screen.getAllByRole('link')[0]!)
    expect(screen.getByRole('complementary', { name: /^Details: Health/ })).toBeInTheDocument()
    await user.click(
      within(screen.getByRole('group', { name: 'Who' })).getByRole('button', { name: 'Ravi' }),
    )
    await waitFor(() => expect(names()).toHaveLength(2))
    expect(screen.getByRole('complementary', { name: 'Details' })).toHaveTextContent(
      'Choose a paper to see its details.',
    )
  })

  test('a card shows its note, not its page, and a page that will not load says so', async () => {
    wide()
    const user = userEvent.setup()
    const card = row({
      document_id: 'doc-card',
      doc_type: 'card_front',
      people: ['p1'],
      date: '2025-06-01',
      key_fields: { bank: 'Acme Bank' },
      field_kinds: { bank: 'text' },
      lines: [],
    })
    show('/area/insurance', { rows: [card, HEALTH] })
    await screen.findByRole('list', { name: 'Documents' })
    await user.click(screen.getAllByRole('link')[1]!)
    const pane = screen.getByRole('complementary', { name: /^Details: Card/ })
    expect(pane).toHaveTextContent('Secrets.kdbx')
    expect(within(pane).queryByRole('img')).not.toBeInTheDocument()
    await user.click(screen.getAllByRole('link')[0]!)
    fireEvent.error(screen.getByRole('img', { name: /^Page 1 of Health/ }))
    expect(screen.getByText('The page image is not available.')).toBeInTheDocument()
  })

  test('the grid has no pane: a card opens the paper', async () => {
    wide()
    const user = userEvent.setup()
    show()
    await screen.findByRole('list', { name: 'Documents' })
    await user.click(screen.getByRole('button', { name: 'Grid view' }))
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
    await user.click(document.querySelectorAll('.grid .file')[0]!)
    expect(window.location.pathname).toBe('/doc/doc-a')
  })
})

describe('on a narrow screen', () => {
  test('choosing a row opens the paper in the viewer, as before', async () => {
    const user = userEvent.setup()
    show()
    await screen.findByRole('list', { name: 'Documents' })
    await user.click(screen.getAllByRole('link')[0]!)
    expect(window.location.pathname + window.location.search).toBe('/doc/doc-a?page=1&lines=3')
  })
})

describe('when there is nothing to show', () => {
  test('an empty area says nothing is filed under it, and has nothing to clear', async () => {
    show('/area/rent', { rows: [] })
    expect(await screen.findByText('Nothing filed under Rent yet.')).toBeInTheDocument()
    expect(screen.queryByText(/Nothing matches/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument()
  })

  test('a filter that leaves nothing says so, with a way to clear it, and not the empty copy', async () => {
    const user = userEvent.setup()
    show('/area/insurance', { rows: [HEALTH] })
    await screen.findByRole('list', { name: 'Documents' })
    await user.click(screen.getByRole('button', { name: 'Ravi' }))
    expect(await screen.findByText('Nothing matches these filters.')).toBeInTheDocument()
    expect(screen.queryByText(/Nothing filed under/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(await screen.findByRole('list', { name: 'Documents' })).toBeInTheDocument()
    expect(window.location.pathname + window.location.search).toBe('/area/insurance')
    expect(screen.getByRole('button', { name: 'Ravi' })).toHaveAttribute('aria-pressed', 'false')
  })

  test('Clear filters keeps the sort', async () => {
    const user = userEvent.setup()
    show('/area/insurance?people=p1&areas=insurance&sort=name', { rows: [HEALTH] })
    await user.click(await screen.findByRole('button', { name: 'Clear filters' }))
    expect(window.location.pathname + window.location.search).toBe('/area/insurance?sort=name')
  })

  test('a failed read says why and offers Try again', async () => {
    const user = userEvent.setup()
    let down = true
    show('/area/insurance', {
      extra: (call) =>
        call.path === '/v1/search/list' && down
          ? { status: 500, body: { detail: 'This could not be read.' } }
          : undefined,
    })
    expect(await screen.findByRole('alert')).toHaveTextContent('This could not be read.')
    down = false
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('list', { name: 'Documents' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  test('a link the app cannot read is said in a sentence and is not posted', async () => {
    const { calls } = show('/area/insurance?to=2027-02-30')
    expect(
      await screen.findByText("This link holds a list the app can't read."),
    ).toBeInTheDocument()
    expect(listCalls(calls)).toHaveLength(0)
    expect(screen.getByRole('link', { name: 'Start a new search' })).toHaveAttribute(
      'href',
      '/search',
    )
  })

  test('a link with another area in it still lists this one', async () => {
    const { calls } = show('/area/insurance?people=p2&areas=tax')
    await screen.findByRole('list', { name: 'Documents' })
    expect(listCalls(calls)[0]?.body).toMatchObject({ query: { areas: ['insurance'] } })
  })
})

describe('Remind me on a row, a card and the pane', () => {
  const remindCalls = (calls: Call[]) =>
    calls.filter((c) => c.method === 'POST' && c.path === '/v1/reminders')

  test('a row with a date to come has its own, beside its link and at every width', async () => {
    const user = userEvent.setup()
    const { calls } = show()
    await screen.findByRole('list', { name: 'Documents' })
    const items = screen.getAllByRole('listitem').filter((li) => li.querySelector('.area-row'))
    // Only the paper dated ahead can be reminded.
    expect(screen.getAllByRole('button', { name: /^Remind me/ })).toHaveLength(1)
    const button = within(items[0]!).getByRole('button', { name: /^Remind me/ })
    expect(items[0]!.querySelector('.area-row')!.contains(button)).toBe(false)
    await user.click(button)
    await waitFor(() => expect(remindCalls(calls)).toHaveLength(1))
    expect(await within(items[0]!).findByText('Reminder set for 20 Dec 2026')).toBeInTheDocument()
    const undo = within(items[0]!).getByRole('button', { name: /^Undo/ })
    await waitFor(() => expect(undo).toHaveFocus())
    await user.click(undo)
    expect(await within(items[0]!).findByRole('button', { name: /^Remind me/ })).toBeInTheDocument()
  })

  test('a card has one in its footer, outside the card link', async () => {
    const user = userEvent.setup()
    const { calls } = show()
    await screen.findByRole('list', { name: 'Documents' })
    await user.click(screen.getByRole('button', { name: 'Grid view' }))
    const cards = document.querySelectorAll('.grid .file-item')
    expect(cards).toHaveLength(3)
    expect(screen.getAllByRole('button', { name: /^Remind me/ })).toHaveLength(1)
    const button = within(cards[0] as HTMLElement).getByRole('button', { name: /^Remind me/ })
    expect(cards[0]!.querySelector('.file')!.contains(button)).toBe(false)
    await user.click(button)
    await waitFor(() => expect(remindCalls(calls)).toHaveLength(1))
    expect(await screen.findByText('Reminder set for 20 Dec 2026')).toBeInTheDocument()
    await waitFor(() =>
      expect(within(cards[0] as HTMLElement).getByRole('button', { name: /^Undo/ })).toHaveFocus(),
    )
  })

  test('beside the pane, the focus stays in the place that was clicked', async () => {
    wide()
    const user = userEvent.setup()
    show()
    await screen.findByRole('list', { name: 'Documents' })
    await user.click(screen.getAllByRole('link')[0]!)
    const pane = screen.getByRole('complementary', { name: /^Details: Health/ })
    expect(screen.getAllByRole('button', { name: /^Remind me/ })).toHaveLength(2)
    await user.click(within(pane).getByRole('button', { name: /^Remind me/ }))
    await waitFor(() => expect(within(pane).getByRole('button', { name: /^Undo/ })).toHaveFocus())
  })
})

describe('opening a chosen paper on a wide screen', () => {
  test('Enter chooses, and Enter again on the chosen row opens the paper', async () => {
    wide()
    const user = userEvent.setup()
    show()
    await screen.findByRole('list', { name: 'Documents' })
    screen.getAllByRole('link')[0]!.focus()
    await user.keyboard('{Enter}')
    expect(window.location.pathname).toBe('/area/insurance')
    await user.keyboard('{Enter}')
    expect(window.location.pathname + window.location.search).toBe('/doc/doc-a?page=1&lines=3')
  })

  test('a double-click opens the paper, as in Finder', async () => {
    wide()
    const user = userEvent.setup()
    show()
    await screen.findByRole('list', { name: 'Documents' })
    const push = vi.spyOn(window.history, 'pushState')
    await user.dblClick(screen.getAllByRole('link')[1]!)
    expect(window.location.pathname).toBe('/doc/doc-b')
    // The first click chose the row and the second opened it: one move, with no handler of its own.
    expect(push.mock.calls.filter((c) => String(c[2]).startsWith('/doc/doc-b'))).toHaveLength(1)
  })

  test('a bare double-click event does nothing: only clicks choose and open', async () => {
    wide()
    show()
    await screen.findByRole('list', { name: 'Documents' })
    fireEvent.dblClick(screen.getAllByRole('link')[1]!)
    expect(window.location.pathname).toBe('/area/insurance')
  })
})

describe('a filter on a slow connection', () => {
  const NARROWED = (call: Call): boolean =>
    call.path === '/v1/search/list' && (call.body as { query: QueryIn }).query.people.length > 0

  test('says that the list is on its way, in place of a count that is no longer true', async () => {
    const user = userEvent.setup()
    show('/area/insurance', { extra: (call) => (NARROWED(call) ? 'hang' : undefined) })
    expect(await screen.findByText('3 papers · 3 people')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Ravi' }))
    expect(await screen.findByText('Updating the list')).toBeInTheDocument()
    expect(screen.queryByText('3 papers · 3 people')).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'List' })).toHaveAttribute('aria-busy', 'true')
  })

  test('says nothing when the answer is quick, so the page does not blink', async () => {
    const user = userEvent.setup()
    show()
    await screen.findByText('3 papers · 3 people')
    const said: string[] = []
    const watch = new MutationObserver(() => said.push(document.body.textContent ?? ''))
    watch.observe(document.body, { childList: true, characterData: true, subtree: true })
    await user.click(screen.getByRole('button', { name: 'Kavita' }))
    expect(await screen.findByText('1 paper · 1 person')).toBeInTheDocument()
    watch.disconnect()
    expect(said.join(' ')).not.toContain('Updating the list')
  })
})

describe('a read that fails after a filter change', () => {
  test('shows the error and the filters, not the old rows, and nothing is busy', async () => {
    const user = userEvent.setup()
    show('/area/insurance', {
      extra: (call) =>
        call.path === '/v1/search/list' && (call.body as { query: QueryIn }).query.people.length > 0
          ? { status: 500, body: { detail: 'This could not be read.' } }
          : undefined,
    })
    await screen.findByRole('list', { name: 'Documents' })
    await user.click(screen.getByRole('button', { name: 'Ravi' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('This could not be read.')
    expect(screen.queryByRole('list', { name: 'Documents' })).not.toBeInTheDocument()
    expect(document.querySelector('[aria-busy="true"]')).toBeNull()
    // The filter can still be undone.
    const ravi = screen.getByRole('button', { name: 'Ravi' })
    expect(ravi).toHaveAttribute('aria-pressed', 'true')
    await user.click(ravi)
    expect(await screen.findByRole('list', { name: 'Documents' })).toBeInTheDocument()
  })
})

describe('the people count', () => {
  test('says only the papers until the household is read, then adds the people', async () => {
    const waiting: ((reply: Reply) => void)[] = []
    show('/area/insurance', {
      extra: (call) =>
        call.path === '/v1/people'
          ? new Promise<Reply>((resolve) => waiting.push(resolve))
          : undefined,
    })
    await screen.findByRole('list', { name: 'Documents' })
    expect(screen.getByText('3 papers')).toBeInTheDocument()
    for (const arrive of waiting) arrive({ body: FOUR })
    expect(await screen.findByText('3 papers · 3 people')).toBeInTheDocument()
  })

  test('leaves Home out, and says only the papers when no person owns them', async () => {
    show('/area/insurance', { rows: [NO_DATE] })
    await screen.findByRole('list', { name: 'Documents' })
    expect(screen.getByText('1 paper')).toBeInTheDocument()
    expect(screen.queryByText(/person|people/)).not.toBeInTheDocument()
  })

  test('counts only the household people when Home papers are mixed in', async () => {
    show('/area/insurance', { rows: [NO_DATE, LIFE] })
    expect(await screen.findByText('2 papers · 1 person')).toBeInTheDocument()
  })
})

describe('what else narrows the rows', () => {
  test('an address with a place says so above the rows, and Show all keeps the filters', async () => {
    const user = userEvent.setup()
    show('/area/insurance?types=life_policy&people=p1&from=2025-01-01&place=Pune&sort=name')
    await screen.findByRole('group', { name: 'Kind' })
    const note = screen.getByRole('status')
    expect(note).toHaveTextContent('Only: place Pune')
    await user.click(within(note).getByRole('link', { name: 'Show all' }))
    expect(window.location.pathname).toBe('/area/insurance')
    const params = new URLSearchParams(window.location.search)
    expect(params.get('people')).toBe('p1')
    expect(params.get('from')).toBe('2025-01-01')
    expect(params.get('sort')).toBe('name')
    expect(params.get('types')).toBe('life_policy')
    expect(params.has('place')).toBe(false)
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
  })

  test('a page that nothing else narrows has no note', async () => {
    show('/area/insurance?people=p1')
    await screen.findByRole('list', { name: 'Documents' })
    expect(screen.queryByRole('status')).toBeNull()
  })

  test('has no cap note: the area list is the whole area, not a search', async () => {
    const many = Array.from({ length: 500 }, (_, i) => row({ document_id: `d${i}` }))
    show('/area/insurance', { rows: many })
    await screen.findByRole('list', { name: 'Documents' })
    expect(screen.queryByText(/first 500/)).toBeNull()
  })

  test('a list under the limit has no such line', async () => {
    show()
    await screen.findByRole('list', { name: 'Documents' })
    expect(screen.queryByText(/first 500/)).toBeNull()
  })
})

describe('the kind of paper', () => {
  const group = () => screen.getByRole('group', { name: 'Kind' })
  const kinds = () =>
    within(group())
      .getAllByRole('button')
      .map((button) => button.textContent)

  test('shows the kinds this area holds, in the vault order, with no second read', async () => {
    const { calls } = show('/area/insurance', { rows: [VEHICLE, HEALTH, LIFE, HEALTH] })
    await screen.findByRole('group', { name: 'Kind' })
    expect(kinds()).toEqual(['Life policy', 'Health policy', 'Vehicle policy'])
    expect(listCalls(calls)).toHaveLength(1)
  })

  test('is left out when every paper is of one kind', async () => {
    show('/area/insurance', { rows: [HEALTH] })
    await screen.findByRole('group', { name: 'Who' })
    expect(screen.queryByRole('group', { name: 'Kind' })).toBeNull()
  })

  test('choosing one narrows the list and the address, and Back undoes it', async () => {
    const user = userEvent.setup()
    show()
    await screen.findByRole('group', { name: 'Kind' })
    await user.click(screen.getByRole('button', { name: 'Life policy' }))
    await waitFor(() => expect(names()).toEqual(['Life policy, Acme Life']))
    expect(window.location.search).toBe('?types=life_policy&areas=insurance')
    expect(screen.getByRole('button', { name: 'Life policy' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    // The control says it, so the note above the rows does not say it again.
    expect(screen.queryByText(/^Only:/)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Health policy' }))
    await waitFor(() => expect(names()).toHaveLength(2))
    window.history.back()
    await waitFor(() => expect(names()).toEqual(['Life policy, Acme Life']))
    await user.click(screen.getByRole('button', { name: 'Life policy' }))
    await waitFor(() => expect(names()).toHaveLength(3))
    expect(window.location.search).toBe('')
  })

  test('the kinds stay when another filter leaves only some of them', async () => {
    const user = userEvent.setup()
    show()
    await screen.findByRole('group', { name: 'Kind' })
    await user.click(screen.getByRole('button', { name: 'This year' }))
    await waitFor(() => expect(names()).toHaveLength(1))
    expect(kinds()).toEqual(['Life policy', 'Health policy', 'Vehicle policy'])
  })

  test('a link that is narrowed already still offers every kind', async () => {
    const { calls } = show('/area/insurance?areas=insurance&types=life_policy')
    await screen.findByRole('group', { name: 'Kind' })
    expect(kinds()).toEqual(['Life policy', 'Health policy', 'Vehicle policy'])
    expect(listCalls(calls)).toHaveLength(2)
    expect(screen.queryByText(/^Only:/)).toBeNull()
  })

  test('a kind this area has no paper of is said, and Show all clears only that', async () => {
    const user = userEvent.setup()
    show('/area/insurance?areas=insurance&types=life_policy,home_policy')
    await screen.findByRole('group', { name: 'Kind' })
    expect(await screen.findByText(/^Only: Home policy\./)).toBeInTheDocument()
    expect(names()).toEqual(['Life policy, Acme Life'])
    await user.click(screen.getByRole('link', { name: 'Show all' }))
    await waitFor(() => expect(screen.queryByText(/^Only:/)).toBeNull())
    expect(window.location.search).toBe('?types=life_policy&areas=insurance')
  })

  test('a kind of another area in the address brings no paper of that area here', async () => {
    const PAN = row({ document_id: 'doc-p', doc_type: 'pan', area: 'identity', key_fields: {} })
    const { calls } = show('/area/insurance?areas=insurance&types=pan', { rows: [...ALL, PAN] })
    await waitFor(() => expect(names()).toHaveLength(3))
    expect(listCalls(calls)).toHaveLength(1)
    expect(screen.queryByText(/^Only:/)).toBeNull()
  })

  test('without the whole list the kind in the address is said in words', async () => {
    let reads = 0
    show('/area/insurance?areas=insurance&types=life_policy', {
      extra: (call) => {
        if (call.path !== '/v1/search/list') return undefined
        reads += 1
        const { types } = (call.body as { query: QueryIn }).query
        return types.length === 0 ? { status: 500, body: { detail: 'No.' } } : undefined
      },
    })
    expect(await screen.findByText(/^Only: Life policy\./)).toBeInTheDocument()
    await waitFor(() => expect(reads).toBe(2))
    expect(screen.queryByRole('group', { name: 'Kind' })).toBeNull()
  })
})
