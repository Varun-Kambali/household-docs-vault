import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test } from 'vitest'

import type { SummaryOut } from '../api/types.ts'
import {
  NO_NOMINEE,
  ON_FILE,
  PAN_MISSING,
  PASSPORT,
  PEOPLE,
  stubApi,
  summary,
  summaryRow,
  type Call,
} from '../test/api.ts'
import { useRoute } from '../app/location.ts'
import { loadStyles } from '../test/styles.ts'
import { WhatWeHavePage } from './WhatWeHavePage.tsx'

// The page as the app mounts it: the address says whose page it is.
function Host() {
  const route = useRoute()
  return route.name === 'what' ? <WhatWeHavePage person={route.person} /> : <p>Elsewhere</p>
}

afterEach(() => window.history.replaceState(null, '', '/'))

function show(
  person: string | null,
  options: {
    summaries?: Record<string, SummaryOut>
    extra?: (call: Call) => ReturnType<Parameters<typeof stubApi>[0]>
  } = {},
) {
  const summaries = options.summaries ?? { p1: summary() }
  const api = stubApi((call) => {
    const mine = options.extra?.(call)
    if (mine !== undefined) return mine
    if (call.path === '/v1/people') return { body: [...PEOPLE, { id: 'p3', name: 'Kiran Rao' }] }
    const read = /^\/v1\/people\/([^/]+)\/what-we-have$/.exec(call.path)
    if (read !== null && call.method === 'GET') {
      const one = summaries[read[1] ?? '']
      return one === undefined ? { status: 404, body: { detail: 'No.' } } : { body: one }
    }
    return undefined
  })
  window.history.replaceState(
    null,
    '',
    person === null ? '/what-we-have' : `/what-we-have/${person}`,
  )
  render(<Host />)
  return api
}

describe('Needs attention', () => {
  test('lists expired, running out, missing and no-nominee items with words', async () => {
    show('p1')
    const section = await screen.findByRole('region', { name: 'Needs attention' })
    const list = within(section).getAllByRole('listitem')
    expect(list).toHaveLength(4)
    expect(list[0]).toHaveTextContent('Passport')
    expect(list[0]).toHaveTextContent('Expired on 1 Oct 2026')
    expect(list[1]).toHaveTextContent('Driving licence')
    expect(list[1]).toHaveTextContent('Runs out in 25 days')
    expect(list[2]).toHaveTextContent('PAN card')
    expect(list[2]).toHaveTextContent('Not on file')
    expect(list[3]).toHaveTextContent('Life insurance policy')
    expect(list[3]).toHaveTextContent('No nominee found')
    expect(list[3]?.querySelector('[data-icon="user-round-x"]')).not.toBeNull()
  })

  test('an expired policy with no nominee shows both', async () => {
    const both = {
      ...NO_NOMINEE,
      status: 'expired' as const,
      due: '2026-09-01',
      reason: 'Expired; no nominee found',
    }
    show('p1', { summaries: { p1: summary({ attention: [both] }) } })
    const section = await screen.findByRole('region', { name: 'Needs attention' })
    const item = within(section).getAllByRole('listitem')[0]
    expect(item).toHaveTextContent('Expired on 1 Sep 2026')
    expect(item).toHaveTextContent('No nominee found')
  })

  test('a missing item has no link, and the others open in the viewer', async () => {
    show('p1')
    const section = await screen.findByRole('region', { name: 'Needs attention' })
    expect(within(section).getByRole('link', { name: 'Passport' })).toHaveAttribute(
      'href',
      '/doc/doc-pp',
    )
    expect(within(section).queryByRole('link', { name: 'PAN card' })).toBeNull()
  })

  test('says so when nothing needs attention', async () => {
    show('p1', { summaries: { p1: summary({ attention: [] }) } })
    expect(
      await screen.findByText('Nothing needs attention for Ravi Kumar Rao.'),
    ).toBeInTheDocument()
  })
})

describe('the areas', () => {
  test('each area has a heading and a row for each document, with where the original is', async () => {
    show('p1')
    const insurance = await screen.findByRole('region', { name: 'Insurance' })
    const rows = within(insurance).getAllByRole('listitem')
    expect(rows).toHaveLength(3)
    expect(rows[0]).toHaveTextContent('Health insurance policy')
    expect(rows[0]).toHaveTextContent(
      'Ravi Kumar Rao/Insurance/2026-09-20 Health policy - Care Health.pdf',
    )
    expect(rows[0]).toHaveTextContent('On file')
    const identity = screen.getByRole('region', { name: 'Identity' })
    const passport = within(identity).getByRole('link', { name: 'Passport' }).closest('li')!
    expect(passport).toHaveTextContent('Where the paper is')
    expect(passport).toHaveTextContent('Steel cupboard, top shelf')
    expect(passport).toHaveTextContent('Where the login is')
    expect(passport).toHaveTextContent('Use the mobile number')
  })

  test('identifiers show as the API sends them, with no Show button', async () => {
    show('p1')
    expect((await screen.findAllByText('•••• 4567')).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: /^Show (?!the PDF)/ })).toBeNull()
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  test('identifiers are set in mono from the API flag, not from the dots', async () => {
    const odd = {
      ...PASSPORT,
      key_details: [
        { label: 'number', value: 'P1234567', identifier: true },
        { label: 'holder', value: '\u2022\u2022\u2022\u2022 not one', identifier: false },
      ],
    }
    show('p1', {
      summaries: { p1: summary({ attention: [], groups: [{ area: 'identity', rows: [odd] }] }) },
    })
    expect(await screen.findByText('P1234567')).toHaveClass('identifier')
    expect(screen.getByText('\u2022\u2022\u2022\u2022 not one')).not.toHaveClass('identifier')
  })

  test('a renewed row says Renewed with a muted refresh icon', async () => {
    loadStyles()
    const old = { ...PASSPORT, status: 'renewed' as const, reason: null }
    show('p1', {
      summaries: { p1: summary({ attention: [], groups: [{ area: 'identity', rows: [old] }] }) },
    })
    const row = (await screen.findByRole('link', { name: 'Passport' })).closest('li')!
    expect(row).toHaveTextContent('Renewed')
    const line = row.querySelector('.status-renewed') as Element
    expect(line.querySelector('[data-icon="refresh-ccw"]')).not.toBeNull()
    expect(getComputedStyle(line).color).toBe('var(--color-text-muted)')
  })

  test('a row with no notes has no dash, and says "No note yet" once', async () => {
    show('p1')
    const identity = await screen.findByRole('region', { name: 'Identity' })
    const licence = within(identity).getByRole('link', { name: 'Driving licence' }).closest('li')!
    expect(within(licence).queryByText('-')).toBeNull()
    expect(licence).not.toHaveTextContent('Where the paper is')
    expect(licence).not.toHaveTextContent('Where the login is')
    expect(within(licence).getAllByText('No note yet')).toHaveLength(1)
  })

  test('a row with one note shows only that one, and no "No note yet"', async () => {
    const half = { ...PASSPORT, paper: 'Steel cupboard', login: '' }
    show('p1', {
      summaries: { p1: summary({ attention: [], groups: [{ area: 'identity', rows: [half] }] }) },
    })
    const row = (await screen.findByRole('link', { name: 'Passport' })).closest('li')!
    expect(row).toHaveTextContent('Where the paper is')
    expect(row).not.toHaveTextContent('Where the login is')
    expect(row).not.toHaveTextContent('No note yet')
  })

  test('the dates and numbers in a row use tabular figures, and On file is muted, not green', async () => {
    loadStyles()
    show('p1')
    const identity = await screen.findByRole('region', { name: 'Identity' })
    const passport = within(identity).getByRole('link', { name: 'Passport' }).closest('li')!
    const value = passport.querySelector('.have-pair dd') as Element
    expect(getComputedStyle(value).fontVariantNumeric).toBe('tabular-nums')
    expect(
      getComputedStyle(passport.querySelector('.have-status') as Element).fontVariantNumeric,
    ).toBe('tabular-nums')
    const onFile = document.querySelector('.status-on-file') as Element
    expect(getComputedStyle(onFile).color).toBe('var(--color-text-muted)')
    expect(onFile.querySelector('[data-icon="circle-check"]')).not.toBeNull()
  })

  test('an on file row with a due date and no date among its details shows Due <date>', async () => {
    const bill = summaryRow({
      document_id: 'doc-bill',
      doc_type: 'utility_bill',
      type_label: 'utility bill',
      area: 'home',
      status: 'on file',
      due: '2026-11-15',
      key_details: [{ label: 'provider', value: 'BESCOM', identifier: false }],
    })
    const dated = summaryRow({
      document_id: 'doc-dated',
      status: 'on file',
      due: '2027-01-10',
      key_details: [{ label: 'end date', value: '10 Jan 2027', identifier: false }],
    })
    show('p1', {
      summaries: {
        p1: summary({
          attention: [],
          groups: [{ area: 'identity', rows: [bill, dated, PASSPORT] }],
        }),
      },
    })
    const row = (await screen.findByRole('link', { name: 'Utility bill' })).closest('li')!
    expect(within(row).getByText('Due 15 Nov 2026')).toHaveClass('have-muted')
    const other = (await screen.findAllByRole('link', { name: /health insurance policy/i }))[0]!
    expect(other.closest('li')).not.toHaveTextContent('Due ')
    const passport = screen.getByRole('link', { name: 'Passport' }).closest('li')!
    expect(passport).not.toHaveTextContent('Due 1 Oct 2026')
  })

  test('a row without a date says Date not found', async () => {
    show('p1')
    const insurance = await screen.findByRole('region', { name: 'Insurance' })
    const row = within(insurance)
      .getByRole('link', { name: 'Vehicle insurance policy' })
      .closest('li')!
    expect(row).toHaveTextContent('Date not found')
    const healthy = within(insurance)
      .getByRole('link', { name: 'Health insurance policy' })
      .closest('li')!
    expect(healthy).not.toHaveTextContent('Date not found')
  })

  test('a missing row has no link and no details', async () => {
    show('p1')
    const identity = await screen.findByRole('region', { name: 'Identity' })
    const missing = within(identity).getByText('PAN card').closest('li')!
    expect(within(missing).queryByRole('link')).toBeNull()
    expect(missing).toHaveTextContent('Not on file')
    expect(missing).not.toHaveTextContent('Where the paper is')
  })

  test('a person with nothing on file and no checklist has one sentence', async () => {
    show('p1', {
      summaries: { p1: summary({ attention: [], groups: [], name: 'Kiran Rao', person_id: 'p1' }) },
    })
    expect(await screen.findByText('Nothing on file for Kiran Rao yet.')).toBeInTheDocument()
    expect(screen.queryByText(/Nothing needs attention/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Edit checklist' })).toBeInTheDocument()
  })
})

describe('choosing whose page', () => {
  test('a row of names with Home, the current one marked', async () => {
    show('p1')
    const nav = await screen.findByRole('navigation', { name: 'Whose papers' })
    const links = within(nav).getAllByRole('link')
    expect(links.map((l) => l.textContent)).toEqual([
      'Ravi Kumar Rao',
      'Kavita Rao',
      'Kiran Rao',
      'Home',
    ])
    expect(links.map((l) => l.getAttribute('href'))).toEqual([
      '/what-we-have/p1',
      '/what-we-have/p2',
      '/what-we-have/p3',
      '/what-we-have/home',
    ])
    expect(links[0]).toHaveAttribute('aria-current', 'page')
    expect(links[1]).not.toHaveAttribute('aria-current')
  })

  test('the bare address opens the first person', async () => {
    const { calls } = show(null)
    await waitFor(() => expect(window.location.pathname).toBe('/what-we-have/p1'))
    await screen.findByRole('region', { name: 'Needs attention' })
    expect(calls.some((c) => c.path === '/v1/people/p1/what-we-have')).toBe(true)
  })

  test('Home has its own page', async () => {
    const home = summary({
      person_id: 'home',
      name: 'Home',
      attention: [],
      groups: [{ area: 'rent', rows: [summary().groups[0]!.rows[0]!] }],
    })
    show('home', { summaries: { home } })
    expect(await screen.findByText('Nothing needs attention for Home.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page')
  })

  test('[ and ] move to the previous and next person, but not while typing', async () => {
    const summaries = {
      p1: summary(),
      p2: summary({ person_id: 'p2', name: 'Kavita Rao', attention: [] }),
    }
    show('p2', { summaries })
    const user = userEvent.setup()
    await screen.findByText('Nothing needs attention for Kavita Rao.')
    await user.keyboard('[[')
    await waitFor(() => expect(window.location.pathname).toBe('/what-we-have/p1'))
    await user.keyboard(']')
    await waitFor(() => expect(window.location.pathname).toBe('/what-we-have/p2'))
    // At either end, nothing moves.
    await user.keyboard('[[')
    await user.keyboard('[[')
    expect(window.location.pathname).toBe('/what-we-have/p1')
  })

  test('] on the last person goes to Home, and [ on Home goes back', async () => {
    const home = summary({ person_id: 'home', name: 'Home', attention: [], groups: [] })
    show('p3', { summaries: { p3: summary({ person_id: 'p3', name: 'Kiran Rao' }), home } })
    const user = userEvent.setup()
    await screen.findByRole('region', { name: 'Needs attention' })
    await user.keyboard(']')
    await waitFor(() => expect(window.location.pathname).toBe('/what-we-have/home'))
    await user.keyboard('[[')
    await waitFor(() => expect(window.location.pathname).toBe('/what-we-have/p3'))
  })

  test('the keys are left alone in a text field', async () => {
    show('p1')
    const user = userEvent.setup()
    await screen.findByRole('region', { name: 'Needs attention' })
    const field = document.createElement('input')
    document.body.append(field)
    field.focus()
    await user.keyboard(']')
    expect(window.location.pathname).toBe('/what-we-have/p1')
    field.remove()
  })
})

describe('moving between people', () => {
  const two = {
    p1: summary(),
    p2: summary({ person_id: 'p2', name: 'Kavita Rao', attention: [] }),
  }

  test('] moves focus to the title, which names the new person', async () => {
    show('p1', { summaries: two })
    await screen.findByRole('region', { name: 'Needs attention' })
    await userEvent.setup().keyboard(']')
    const title = await screen.findByRole('heading', { level: 1, name: 'What we have: Kavita Rao' })
    await waitFor(() => expect(title).toHaveFocus())
    expect(title).toHaveAttribute('tabindex', '-1')
  })

  test('a click on a name does the same', async () => {
    show('p1', { summaries: two })
    await screen.findByRole('region', { name: 'Needs attention' })
    await userEvent.setup().click(screen.getByRole('link', { name: 'Kavita Rao' }))
    const title = await screen.findByRole('heading', { level: 1, name: 'What we have: Kavita Rao' })
    await waitFor(() => expect(title).toHaveFocus())
  })

  test('opening the page does not take focus', async () => {
    show('p1', { summaries: two })
    await screen.findByRole('heading', { level: 1, name: 'What we have: Ravi Kumar Rao' })
    expect(document.body).toHaveFocus()
  })
})

describe('states', () => {
  test('says so, with Try again, when the page cannot be read', async () => {
    let fail = true
    show('p1', {
      extra: (call) =>
        fail && call.path === '/v1/people/p1/what-we-have'
          ? { status: 500, body: { detail: 'The page could not be worked out.' } }
          : undefined,
    })
    expect(await screen.findByRole('alert')).toHaveTextContent('The page could not be worked out.')
    // The checklist can still be edited for the person, whose name is known from the list of people.
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Edit checklist' }))
    expect(
      await screen.findByRole('dialog', { name: 'Expected papers for Ravi Kumar Rao' }),
    ).toBeInTheDocument()
    await userEvent.setup().keyboard('{Escape}')
    fail = false
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('region', { name: 'Needs attention' })).toBeInTheDocument()
  })

  test('shows loading first', () => {
    show('p1', {
      extra: (call) => (call.path === '/v1/people/p1/what-we-have' ? 'hang' : undefined),
    })
    expect(screen.getByText('Loading the page')).toBeInTheDocument()
  })
})

describe('Show the PDF', () => {
  test('is on the title line beside Edit checklist, not at the bottom of the page', async () => {
    show('p1')
    const button = await screen.findByRole('button', { name: 'Show the PDF' })
    const title = screen.getByRole('heading', { level: 1 }).parentElement as HTMLElement
    expect(title).toContainElement(button)
    expect(title).toContainElement(screen.getByRole('button', { name: 'Edit checklist' }))
  })

  test('names the PDF and reveals it', async () => {
    const { calls } = show('p1', {
      extra: (call) => (call.method === 'POST' ? { status: 204 } : undefined),
    })
    expect(
      await screen.findByText('Ravi Kumar Rao/Ravi Kumar Rao - What we have.pdf'),
    ).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Show the PDF' }))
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
    [409, 'The folder did not open. The PDF is at the path shown above.'],
    [404, 'No What we have page yet. It is written after the next filing or tonight.'],
  ])('a %i reads as a line beside the button', async (status, detail) => {
    show('p1', {
      extra: (call) => (call.method === 'POST' ? { status, body: { detail } } : undefined),
    })
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Show the PDF' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(detail)
  })

  test('with no PDF yet, one muted line stands in for the button', async () => {
    show('p1', { summaries: { p1: summary({ pdf_exists: false }) } })
    expect(
      await screen.findByText(
        'No What we have page yet. It is written after the next filing or tonight.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Show the PDF' })).toBeNull()
    expect(screen.queryByText(/What we have\.pdf/)).toBeNull()
  })

  test('with a PDF, the button shows and the no-page line does not', async () => {
    show('p1')
    expect(await screen.findByRole('button', { name: 'Show the PDF' })).toBeInTheDocument()
    expect(screen.queryByText(/No What we have page yet/)).toBeNull()
  })

  test('there is no primary button on the page', async () => {
    show('p1')
    await screen.findByRole('region', { name: 'Needs attention' })
    expect(document.querySelector('.button-primary')).toBeNull()
  })
})

describe('Edit checklist', () => {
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
    await screen.findByRole('region', { name: 'Needs attention' })
    expect(screen.queryByText('Not on file')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Edit checklist' }))
    const dialog = await screen.findByRole('dialog', { name: 'Expected papers for Ravi Kumar Rao' })
    await user.click(await within(dialog).findByRole('checkbox', { name: 'PAN card' }))
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.getAllByText('Not on file').length).toBeGreaterThan(0))
    expect(calls.filter((c) => c.path === '/v1/people/p1/what-we-have').length).toBeGreaterThan(1)
  })
})

describe('edges', () => {
  test('the bare address says so when the people cannot be read, and Try again reads them again', async () => {
    let fail = true
    show(null, {
      extra: (call) =>
        fail && call.path === '/v1/people'
          ? { status: 500, body: { detail: 'The household could not be read.' } }
          : undefined,
    })
    expect(await screen.findByRole('alert')).toHaveTextContent('The household could not be read.')
    fail = false
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(window.location.pathname).toBe('/what-we-have/p1'))
  })

  test('a status without its date still reads in words', async () => {
    const odd = [
      { ...PASSPORT, due: null },
      { ...PASSPORT, document_id: 'doc-x', status: 'running out' as const, due: null },
    ]
    show('p1', { summaries: { p1: summary({ attention: odd, groups: [] }) } })
    const section = await screen.findByRole('region', { name: 'Needs attention' })
    expect(within(section).getByText('Expired')).toBeInTheDocument()
    expect(within(section).getByText('Runs out soon')).toBeInTheDocument()
  })

  test('a plain click opens the viewer, a modified click is left to the browser', async () => {
    show('p1')
    const user = userEvent.setup()
    const section = await screen.findByRole('region', { name: 'Needs attention' })
    const link = within(section).getByRole('link', { name: 'Passport' })
    fireEvent.click(link, { metaKey: true })
    expect(window.location.pathname).toBe('/what-we-have/p1')
    await user.click(link)
    expect(window.location.pathname).toBe('/doc/doc-pp')
  })

  test("arrow keys move between the rows' links", async () => {
    show('p1')
    const user = userEvent.setup()
    const section = await screen.findByRole('region', { name: 'Needs attention' })
    const links = within(section).getAllByRole('link')
    links[0]?.focus()
    await user.keyboard('{ArrowDown}')
    expect(links[1]).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(links[0]).toHaveFocus()
  })

  test('a document shown twice is visited once: the arrows skip its second place', async () => {
    show('p1', {
      summaries: {
        p1: summary({
          attention: [PASSPORT],
          groups: [{ area: 'identity', rows: [PASSPORT, ON_FILE] }],
        }),
      },
    })
    const user = userEvent.setup()
    const section = await screen.findByRole('region', { name: 'Needs attention' })
    within(section).getByRole('link', { name: 'Passport' }).focus()
    await user.keyboard('{ArrowDown}')
    const next = document.activeElement as HTMLAnchorElement
    expect(next).toHaveAttribute('href', '/doc/doc-a')
    await user.keyboard('{ArrowUp}')
    expect(document.activeElement).toHaveAttribute('href', '/doc/doc-pp')
  })

  test('the names row follows a click without leaving the page', async () => {
    show('p1', {
      summaries: {
        p1: summary(),
        p2: summary({ person_id: 'p2', name: 'Kavita Rao', attention: [] }),
      },
    })
    await userEvent.setup().click(await screen.findByRole('link', { name: 'Kavita Rao' }))
    await waitFor(() => expect(window.location.pathname).toBe('/what-we-have/p2'))
    expect(await screen.findByText('Nothing needs attention for Kavita Rao.')).toBeInTheDocument()
  })
})
