import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { SummaryOut } from '../api/types.ts'
import { useRoute } from '../app/location.ts'
import {
  PAN_MISSING,
  PASSPORT,
  PEOPLE,
  reminder,
  stubApi,
  summary,
  type Call,
} from '../test/api.ts'
import { PersonPage } from './PersonPage.tsx'

// The page as the app mounts it: the address says whose page it is.
function Host({ onChanged }: { onChanged?: () => void }) {
  const route = useRoute()
  return route.name === 'person' ? (
    <PersonPage id={route.id} onChanged={onChanged} />
  ) : (
    <p>Elsewhere</p>
  )
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 10, 20, 10, 0, 0) })
})
afterEach(() => {
  vi.useRealTimers()
  window.history.replaceState(null, '', '/')
})

const FOUR = [...PEOPLE, { id: 'p3', name: 'Kiran Rao' }, { id: 'p4', name: 'Suresh Rao' }]
const HOME_SUMMARY = summary({
  person_id: 'home',
  name: 'Home',
  attention: [],
  groups: [
    {
      area: 'rent',
      rows: [
        {
          ...PASSPORT,
          document_id: 'ra',
          doc_type: 'rent_agreement',
          type_label: 'rent agreement',
          area: 'rent',
          status: 'on file',
          due: '2027-04-30',
        },
      ],
    },
  ],
  pdf_exists: false,
  pdf_path: 'Home/Home - What we have.pdf',
})

function show(
  person: string,
  options: {
    summaries?: Record<string, SummaryOut>
    reminders?: ReturnType<typeof reminder>[]
    extra?: (call: Call) => ReturnType<Parameters<typeof stubApi>[0]>
    onChanged?: () => void
  } = {},
) {
  const empty = (id: string, name: string) =>
    summary({ person_id: id, name, attention: [], groups: [], pdf_exists: false })
  // Everyone's page is read for the board, so every person has one.
  const summaries: Record<string, SummaryOut> = {
    p1: summary(),
    p2: empty('p2', 'Kavita Rao'),
    p3: empty('p3', 'Kiran Rao'),
    p4: empty('p4', 'Suresh Rao'),
    home: HOME_SUMMARY,
    ...options.summaries,
  }
  const api = stubApi((call) => {
    const mine = options.extra?.(call)
    if (mine !== undefined) return mine
    if (call.path === '/v1/people') return { body: FOUR }
    if (call.path === '/v1/needs-a-look') return { body: [] }
    if (call.path === '/v1/coming-up')
      return {
        body: { reminders: options.reminders ?? [], count_due_now: 0, handled_documents: [] },
      }
    const read = /^\/v1\/people\/([^/]+)\/what-we-have$/.exec(call.path)
    if (read !== null && call.method === 'GET') {
      const one = summaries[read[1] ?? '']
      return one === undefined ? { status: 404, body: { detail: 'No.' } } : { body: one }
    }
    return undefined
  })
  window.history.replaceState(null, '', `/people/${person}`)
  render(<Host onChanged={options.onChanged} />)
  return api
}

describe('the header', () => {
  test('a large face, the name, the counts, and the two buttons', async () => {
    show('p1')
    const title = await screen.findByRole('heading', { level: 1, name: 'Ravi Kumar Rao' })
    const head = title.closest('header') as HTMLElement
    expect(within(head).getByRole('img', { name: 'Ravi Kumar Rao' })).toHaveClass('av-page')
    await waitFor(() => expect(head).toHaveTextContent('5 papers · 2 need attention'))
    expect(within(head).getByRole('button', { name: 'Checklist' })).toBeInTheDocument()
    expect(within(head).getByRole('button', { name: 'What we have (PDF)' })).toBeInTheDocument()
  })

  test('a single paper and a single ticket use the singular', async () => {
    const one = summary({
      attention: [PAN_MISSING],
      groups: [{ area: 'identity', rows: [PASSPORT, PAN_MISSING] }],
    })
    show('p1', {
      summaries: {
        p1: {
          ...one,
          groups: [{ area: 'identity', rows: [{ ...PASSPORT, status: 'on file' }, PAN_MISSING] }],
        },
      },
    })
    expect(await screen.findByText('1 paper · 1 needs attention')).toBeInTheDocument()
  })

  test('the tab is named once: "<name> - Arca"', async () => {
    show('p1')
    await screen.findByRole('heading', { level: 1, name: 'Ravi Kumar Rao' })
    await waitFor(() => expect(document.title).toBe('Ravi Kumar Rao - Arca'))
  })

  test('Home papers is a person page too, with a house and no colour', async () => {
    show('home')
    const title = await screen.findByRole('heading', { level: 1, name: 'Home papers' })
    const head = title.closest('header') as HTMLElement
    expect(head.querySelector('.house')).not.toBeNull()
    expect(await screen.findByRole('region', { name: 'Rent' })).toBeInTheDocument()
    await waitFor(() => expect(head).toHaveTextContent('1 paper · 0 need attention'))
  })
})

describe('Needs attention', () => {
  test("lists that person's tickets: the expired paper and the missing one", async () => {
    show('p1')
    const section = await screen.findByRole('region', { name: 'Needs attention' })
    const passport = await within(section).findByRole('link', { name: 'Passport' })
    expect(passport).toHaveAttribute('href', '/doc/doc-pp')
    expect(within(section).getByText('PAN card')).toBeInTheDocument()
    expect(within(section).getAllByRole('listitem')).toHaveLength(2)
  })

  test("another person's reminder is not here, a reminder with this person among its owners is", async () => {
    show('p1', {
      reminders: [
        reminder({
          key: 'k1',
          document_id: 'doc-x',
          title: 'Renew vehicle insurance',
          person_ids: ['p2'],
        }),
        reminder({
          key: 'k2',
          document_id: 'doc-y',
          title: 'Renew health policy',
          person_ids: ['p2', 'p1'],
        }),
      ],
    })
    const section = await screen.findByRole('region', { name: 'Needs attention' })
    expect(await within(section).findByText('Renew health policy')).toBeInTheDocument()
    expect(within(section).queryByText('Renew vehicle insurance')).toBeNull()
    expect(
      within(section).getByRole('button', { name: 'Done: Renew health policy' }),
    ).toBeInTheDocument()
  })

  test("says so in a person's words when nothing needs attention", async () => {
    show('p2')
    expect(await screen.findByText('Nothing needs attention.')).toBeInTheDocument()
  })
})

describe('the papers', () => {
  test('grouped by area, each with a heading and a count, each a card that opens the paper', async () => {
    show('p1')
    const insurance = await screen.findByRole('region', { name: 'Insurance' })
    expect(within(insurance).getByText('3')).toBeInTheDocument()
    expect(within(insurance).getAllByRole('link')).toHaveLength(3)
    const identity = screen.getByRole('region', { name: 'Identity' })
    expect(within(identity).getByText('2')).toBeInTheDocument()
    const card = within(identity).getByRole('link', { name: /^Passport/ })
    expect(card).toHaveAttribute('href', '/doc/doc-pp')
    expect(card).toHaveTextContent('Expired on 1 Oct 2026')
    // A missing paper is not a card: it is a ticket.
    expect(within(identity).queryByText('PAN card')).toBeNull()
  })

  test('says so when there are no papers yet', async () => {
    show('p2')
    expect(await screen.findByText('No papers yet.')).toBeInTheDocument()
  })
})

describe('an unknown person', () => {
  test('says they are not in this household, with a link Home', async () => {
    show('nobody')
    expect(await screen.findByText('That person is not in this household.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/')
  })
})

describe('states', () => {
  test('says so, with Try again, when the papers cannot be read, and the checklist still opens', async () => {
    let fail = true
    show('p1', {
      extra: (call) =>
        fail && call.path === '/v1/people/p1/what-we-have'
          ? { status: 500, body: { detail: 'The page could not be worked out.' } }
          : undefined,
    })
    expect((await screen.findAllByRole('alert'))[0]).toHaveTextContent(
      'The page could not be worked out.',
    )
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Checklist' }))
    expect(
      await screen.findByRole('dialog', { name: 'Expected papers for Ravi Kumar Rao' }),
    ).toBeInTheDocument()
    await user.keyboard('{Escape}')
    fail = false
    await user.click(screen.getAllByRole('button', { name: 'Try again' }).at(-1)!)
    expect(await screen.findByRole('region', { name: 'Insurance' })).toBeInTheDocument()
  })

  test('shows loading first', () => {
    show('p1', {
      extra: (call) => (call.path === '/v1/people/p1/what-we-have' ? 'hang' : undefined),
    })
    expect(screen.getByText('Loading the papers')).toBeInTheDocument()
  })

  test('a failed read of what needs attention leaves the papers on the page', async () => {
    show('p1', {
      extra: (call) =>
        call.path === '/v1/coming-up'
          ? { status: 500, body: { detail: 'Coming up is not answering.' } }
          : undefined,
    })
    expect(await screen.findByRole('region', { name: 'Insurance' })).toBeInTheDocument()
    expect(await screen.findByText(/Coming up is not answering/)).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Try again' }).length).toBeGreaterThan(0)
  })
})

describe('What we have (PDF)', () => {
  test('names the PDF and reveals it', async () => {
    const { calls } = show('p1', {
      extra: (call) => (call.method === 'POST' ? { status: 204 } : undefined),
    })
    await userEvent.setup().click(await screen.findByRole('button', { name: 'What we have (PDF)' }))
    expect(await screen.findByText('Opened the folder.')).toBeInTheDocument()
    expect(
      calls.some((c) => c.method === 'POST' && c.path === '/v1/people/p1/what-we-have/reveal'),
    ).toBe(true)
  })

  test.each([
    [
      409,
      'Show the PDF works only on the Mac that holds the vault. The PDF is at the path shown above.',
    ],
    [404, 'No What we have page yet. It is written after the next filing or tonight.'],
  ])('a %i reads as a line beside the button', async (status, detail) => {
    show('p1', {
      extra: (call) => (call.method === 'POST' ? { status, body: { detail } } : undefined),
    })
    await userEvent.setup().click(await screen.findByRole('button', { name: 'What we have (PDF)' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(detail)
  })

  test('with no PDF yet, one muted line stands in for the button', async () => {
    show('p1', { summaries: { p1: summary({ pdf_exists: false }) } })
    expect(
      await screen.findByText(
        'No What we have page yet. It is written after the next filing or tonight.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'What we have (PDF)' })).toBeNull()
  })

  test('there is no primary button on the page', async () => {
    show('p1')
    await screen.findByRole('region', { name: 'Insurance' })
    expect(document.querySelector('.button-primary')).toBeNull()
  })
})

describe('Checklist', () => {
  test('saving the expected types shows a missing one, from a fresh read', async () => {
    let checklist: string[] = []
    const base = summary({
      attention: [PASSPORT],
      groups: [{ area: 'identity', rows: [PASSPORT] }],
    })
    const withPan = summary({
      attention: [PASSPORT, PAN_MISSING],
      groups: [{ area: 'identity', rows: [PASSPORT, PAN_MISSING] }],
    })
    const { calls } = show('p1', {
      extra: (call) => {
        if (call.path === '/v1/people/p1/what-we-have')
          return { body: checklist.includes('pan') ? withPan : base }
        if (call.path === '/v1/settings/checklist' && call.method === 'GET')
          return { body: { checklist: {} } }
        if (call.path === '/v1/settings/summary' && call.method === 'GET')
          return { body: { window_days: 60 } }
        if (call.path === '/v1/settings/checklist' && call.method === 'PUT') {
          checklist = (call.body as { checklist: Record<string, string[]> }).checklist.p1 ?? []
          return { body: { checklist: { p1: checklist } } }
        }
        if (call.path === '/v1/settings/summary' && call.method === 'PUT')
          return { body: { window_days: 60 } }
        return undefined
      },
    })
    const user = userEvent.setup()
    await screen.findByRole('region', { name: 'Identity' })
    expect(screen.queryByText('Not on file')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Checklist' }))
    const dialog = await screen.findByRole('dialog', { name: 'Expected papers for Ravi Kumar Rao' })
    await user.click(await within(dialog).findByRole('checkbox', { name: 'PAN card' }))
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.getAllByText('Not on file').length).toBeGreaterThan(0))
    expect(calls.filter((c) => c.path === '/v1/people/p1/what-we-have').length).toBeGreaterThan(1)
  })
})
