import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

// Whether the page is the Mac's own; a test below turns it into a phone.
const host = vi.hoisted(() => ({ mac: true }))
vi.mock('../app/macHost.ts', () => ({ isMacHost: () => host.mac }))

import type { SummaryOut } from '../api/types.ts'
import { useRoute } from '../app/location.ts'
import {
  ON_FILE,
  PAN_MISSING,
  PASSPORT,
  PEOPLE,
  reminder,
  summaryRow,
  stubApi,
  summary,
  type Call,
  type Reply,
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
    await waitFor(() => expect(head).toHaveTextContent('5 papers · 3 need attention'))
    expect(within(head).getByRole('button', { name: 'Checklist' })).toBeInTheDocument()
    expect(within(head).getByRole('button', { name: 'What we have, as a PDF' })).toBeInTheDocument()
  })

  test('the PDF line says what the path is', async () => {
    show('p1')
    const line = await waitFor(() => {
      const found = document.querySelector('.pp-pdf .pp-path')
      expect(found).not.toBeNull()
      return found!
    })
    expect(line).toHaveTextContent(/^The PDF is in Drive at .+\/.+ - What we have\.pdf\.$/)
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
    // The house takes no person's colour: it is drawn in the muted text colour.
    expect(head.querySelector<HTMLElement>('.av')!.style.getPropertyValue('--c')).toBe(
      'var(--color-text-muted)',
    )
    expect(await screen.findByRole('region', { name: 'Rent' })).toBeInTheDocument()
    await waitFor(() => expect(head).toHaveTextContent('1 paper · 0 need attention'))
    // Home is the household's own folder: it has no name to change.
    expect(screen.queryByRole('link', { name: 'Change name' })).toBeNull()
  })
})

describe('Needs attention', () => {
  test("lists that person's tickets: the expired paper, the missing one and the policy with no nominee", async () => {
    const user = userEvent.setup()
    show('p1')
    const section = await screen.findByRole('region', { name: 'Needs attention' })
    const passportSummary = (await within(section).findByText('Passport')).closest('summary')!
    await user.click(passportSummary)
    const passport = within(section).getByRole('link', { name: 'Open: Passport' })
    expect(passport).toHaveAttribute('href', '/doc/doc-pp')
    expect(within(section).getByText('PAN card')).toBeInTheDocument()
    expect(within(section).getAllByRole('listitem')).toHaveLength(3)
  })

  test("another person's reminder is not here, a reminder with this person among its owners is", async () => {
    const user = userEvent.setup()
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
    const sum = (await within(section).findByText('Renew health policy')).closest('summary')!
    expect(within(section).queryByText('Renew vehicle insurance')).toBeNull()
    await user.click(sum)
    expect(
      within(section).getByRole('button', { name: 'Done: Renew health policy' }),
    ).toBeInTheDocument()
  })

  test("says so in a person's words when nothing needs attention", async () => {
    show('p2')
    expect(await screen.findByText('Nothing needs attention.')).toBeInTheDocument()
    const section = screen.getByRole('region', { name: 'Needs attention' })
    expect(section).toHaveAttribute('data-status', 'done')
  })

  test('does not look done while it is still being read', async () => {
    let answer!: (reply: { body: unknown }) => void
    const held = new Promise<{ body: unknown }>((done) => {
      answer = done
    })
    show('p2', { extra: (call) => (call.path === '/v1/needs-a-look' ? held : undefined) })
    await screen.findByText('Loading what needs attention.')
    const section = screen.getByRole('region', { name: 'Needs attention' })
    expect(section).not.toHaveAttribute('data-status')
    answer({ body: [] })
    await waitFor(() => expect(section).toHaveAttribute('data-status', 'done'))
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

  test('names the tab for the not-found page, not the screen before it', async () => {
    document.title = 'Coming up - Arca'
    show('nobody')
    await screen.findByText('That person is not in this household.')
    // The title is set just after the words are drawn.
    await waitFor(() => expect(document.title).toBe('Not in this household - Arca'))
  })

  test("does not show the read's 404 detail while the people list is still on its way", async () => {
    const waiting: ((reply: Reply) => void)[] = []
    show('nobody', {
      extra: (call) =>
        call.path === '/v1/people'
          ? new Promise<Reply>((resolve) => waiting.push(resolve))
          : undefined,
    })
    // The page's own read is refused with "No." at once; the household is not known yet.
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.queryByText('No.')).toBeNull()
    for (const arrive of waiting) arrive({ body: FOUR })
    expect(await screen.findByText('That person is not in this household.')).toBeInTheDocument()
    expect(screen.queryByText('No.')).toBeNull()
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
    // The papers' Try again is the button right after their own error line.
    const failed = screen.getAllByRole('alert').find((el) => el.classList.contains('region-error'))!
    const retry = failed.nextElementSibling as HTMLElement
    expect(retry).toHaveAccessibleName('Try again')
    await user.click(retry)
    expect(await screen.findByRole('region', { name: 'Insurance' })).toBeInTheDocument()
    // The button was under the keyboard and is gone: the keyboard goes to the page's title.
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus())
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

describe('Try again in Needs attention', () => {
  test('is marked busy while it reads, and the keyboard goes to the section once it reads', async () => {
    let mode: 'fail' | 'wait' | 'ok' = 'fail'
    const waiting: ((reply: Reply) => void)[] = []
    show('p1', {
      extra: (call) => {
        if (call.path !== '/v1/coming-up') return undefined
        if (mode === 'fail') return { status: 500, body: { detail: 'Coming up is not answering.' } }
        if (mode === 'wait') return new Promise<Reply>((resolve) => waiting.push(resolve))
        return undefined
      },
    })
    const user = userEvent.setup()
    const section = within(
      (await screen.findByRole('heading', { name: 'Needs attention' })).closest('section')!,
    )
    const retry = await section.findByRole('button', { name: 'Try again' })
    retry.focus()
    mode = 'wait'
    await user.keyboard('{Enter}')
    await waitFor(() => expect(retry).toHaveAttribute('aria-disabled', 'true'))
    await user.keyboard('{Enter}')
    expect(waiting).toHaveLength(1) // a press while busy asks for nothing more
    for (const arrive of waiting)
      arrive({ body: { reminders: [], count_due_now: 0, handled_documents: [] } })
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Needs attention' })).toHaveFocus(),
    )
  })
})

describe('a paper card', () => {
  test('a paper with no file path has no path line, and a paper with no notes says "No note yet"', async () => {
    const bare = { ...PASSPORT, rel_path: null, paper: '', login: '' }
    show('p1', {
      summaries: {
        p1: summary({ attention: [], groups: [{ area: 'identity', rows: [bare] }] }),
      },
    })
    const identity = await screen.findByRole('region', { name: 'Identity' })
    const card = within(identity).getByRole('link', { name: /^Passport/ })
    const details = card.closest('li')!.querySelector('details')!
    expect(details.querySelector('.pp-path')).toBeNull()
    expect(details).toHaveTextContent('No note yet')
  })
})

describe('What we have (PDF)', () => {
  test('names the PDF and reveals it', async () => {
    const { calls } = show('p1', {
      extra: (call) => (call.method === 'POST' ? { status: 204 } : undefined),
    })
    await userEvent
      .setup()
      .click(await screen.findByRole('button', { name: 'What we have, as a PDF' }))
    expect(await screen.findByText('Opened the folder.')).toBeInTheDocument()
    expect(document.querySelector('.pp-nopdf')).toBeNull()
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
    await userEvent
      .setup()
      .click(await screen.findByRole('button', { name: 'What we have, as a PDF' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(detail)
  })

  test('on a phone, the Mac-only PDF button is not offered; the path is (ctx-5)', async () => {
    host.mac = false
    try {
      show('p1', { summaries: { p1: summary({ pdf_exists: true }) } })
      await waitFor(() => expect(document.querySelector('.pp-pdf .pp-path')).not.toBeNull())
      expect(screen.queryByRole('button', { name: 'What we have, as a PDF' })).toBeNull()
    } finally {
      host.mac = true
    }
  })

  test('with no PDF yet, one muted line stands in for the button', async () => {
    show('p1', { summaries: { p1: summary({ pdf_exists: false }) } })
    const line = await waitFor(() => {
      const found = document.querySelector('.pp-nopdf')
      expect(found).not.toBeNull()
      return found!
    })
    expect(line).toHaveTextContent(
      'No What we have page yet. It is written after the next filing or tonight.',
    )
    expect(document.querySelector('.pp-pdf .pp-path')).toBeNull()
    expect(screen.queryByRole('button', { name: 'What we have, as a PDF' })).toBeNull()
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

  test('with no saved checklist, kinds on file are ticked with On file, saved, and can be unticked', async () => {
    const saved: Record<string, string[]> = {}
    const { calls } = show('p1', {
      summaries: {
        p1: summary({
          attention: [],
          groups: [
            { area: 'insurance', rows: [ON_FILE] },
            { area: 'identity', rows: [{ ...PASSPORT, status: 'on file' }] },
          ],
        }),
      },
      extra: (call) => {
        if (call.path === '/v1/settings/checklist' && call.method === 'GET')
          return { body: { checklist: saved } }
        if (call.path === '/v1/settings/summary' && call.method === 'GET')
          return { body: { window_days: 60 } }
        if (call.path === '/v1/settings/checklist' && call.method === 'PUT')
          return { body: call.body }
        if (call.path === '/v1/settings/summary' && call.method === 'PUT')
          return { body: { window_days: 60 } }
        return undefined
      },
    })
    const user = userEvent.setup()
    await screen.findByRole('region', { name: 'Insurance' })
    await user.click(screen.getByRole('button', { name: 'Checklist' }))
    const dialog = await screen.findByRole('dialog', { name: 'Expected papers for Ravi Kumar Rao' })
    const health = await within(dialog).findByRole('checkbox', { name: 'Health policy' })
    const passport = within(dialog).getByRole('checkbox', { name: 'Passport' })
    expect(health).toBeChecked()
    expect(passport).toBeChecked()
    expect(within(health.closest('label')!).getByText('On file')).toBeInTheDocument()
    expect(within(passport.closest('label')!).getByText('On file')).toBeInTheDocument()
    await user.click(health)
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'PUT' && c.path === '/v1/settings/checklist')).toBe(
        true,
      ),
    )
    const put = calls.find((c) => c.method === 'PUT' && c.path === '/v1/settings/checklist')
    expect(put?.body).toEqual({ checklist: { p1: ['passport'] } })
  })
})

describe('the household itself', () => {
  test('its own expired paper is a ticket, and the header counts it', async () => {
    const rent = summaryRow({
      document_id: 'ra',
      doc_type: 'rent_agreement',
      type_label: 'rent agreement',
      area: 'rent',
      status: 'expired',
      due: '2026-10-01',
    })
    show('home', {
      summaries: {
        home: summary({
          person_id: 'home',
          name: 'Home',
          attention: [rent],
          groups: [{ area: 'rent', rows: [rent] }],
        }),
      },
    })
    const user = userEvent.setup()
    const section = await screen.findByRole('region', { name: 'Needs attention' })
    const rentSum = (await within(section).findByText('Rent agreement')).closest('summary')!
    await user.click(rentSum)
    expect(within(section).getByText('Expired on 1 Oct 2026')).toBeInTheDocument()
    const head = screen.getByRole('heading', { level: 1 }).closest('header') as HTMLElement
    await waitFor(() => expect(head).toHaveTextContent('1 paper · 1 needs attention'))
    expect(head.querySelector('.av')?.getAttribute('style') ?? '').not.toContain('person-')
  })
})

describe('no nominee found', () => {
  test('is a ticket with one action, Open, and no Done or swipe', async () => {
    const user = userEvent.setup()
    show('p1')
    const section = await screen.findByRole('region', { name: 'Needs attention' })
    const tickets = await within(section).findAllByText('No nominee found')
    expect(tickets).toHaveLength(1)
    const ticket = tickets[0]!.closest('li') as HTMLElement
    expect(ticket).toHaveTextContent('Life insurance policy')
    await user.click(ticket.querySelector('summary')!)
    expect(
      within(ticket).getByRole('link', { name: 'Open: Life insurance policy' }),
    ).toHaveAttribute('href', '/doc/doc-lp')
    expect(within(ticket).queryByRole('button')).toBeNull()
  })

  test('is not styled as a due reminder', async () => {
    show('p1')
    const section = await screen.findByRole('region', { name: 'Needs attention' })
    const ticket = (await within(section).findByText('No nominee found')).closest('li')!
    expect(ticket).toHaveClass('tk-open')
    expect(ticket).not.toHaveClass('tk-due')
  })

  test('the card says it too', async () => {
    show('p1')
    const insurance = await screen.findByRole('region', { name: 'Insurance' })
    const card = within(insurance).getByRole('link', { name: /^Life insurance policy/ })
    expect(card).toHaveAccessibleName(expect.stringContaining('No nominee found'))
  })
})

describe("a paper's details", () => {
  test('key details, where the paper and the login are kept, and the path', async () => {
    show('p1')
    const identity = await screen.findByRole('region', { name: 'Identity' })
    const passport = within(identity)
      .getByRole('link', { name: /^Passport/ })
      .closest('li')!
    expect(within(passport).getByText('Details')).toBeInTheDocument()
    expect(passport).toHaveTextContent('Where the paper is')
    expect(passport).toHaveTextContent('Steel cupboard, top shelf')
    expect(passport).toHaveTextContent('Where the login is')
    expect(passport).toHaveTextContent('Use the mobile number')
    expect(passport).toHaveTextContent('Ravi Kumar Rao/Identity/Passport.pdf')
    expect(passport).toHaveTextContent('•••• 4567')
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

  test('a paper with no notes says "No note yet" once; one note shows only that one', async () => {
    const half = { ...PASSPORT, paper: 'Steel cupboard', login: '' }
    show('p1', {
      summaries: {
        p1: summary({
          attention: [],
          groups: [
            { area: 'identity', rows: [half, ON_FILE].map((r) => ({ ...r, area: 'identity' })) },
          ],
        }),
      },
    })
    const identity = await screen.findByRole('region', { name: 'Identity' })
    const one = within(identity)
      .getByRole('link', { name: /^Passport/ })
      .closest('li')!
    expect(one).toHaveTextContent('Where the paper is')
    expect(one).not.toHaveTextContent('Where the login is')
    expect(one).not.toHaveTextContent('No note yet')
    const none = within(identity)
      .getByRole('link', { name: /^Health insurance policy/ })
      .closest('li')!
    expect(within(none).getAllByText('No note yet')).toHaveLength(1)
  })

  test('a bill with a due date and none among its details says Due <date>', async () => {
    const bill = summaryRow({
      document_id: 'doc-bill',
      doc_type: 'utility_bill',
      type_label: 'utility bill',
      area: 'utilities',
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
          groups: [
            { area: 'utilities', rows: [bill] },
            { area: 'insurance', rows: [dated] },
          ],
        }),
      },
    })
    const card = (await screen.findByRole('link', { name: /^Utility bill/ })).closest('li')!
    expect(card).toHaveTextContent('Due 15 Nov 2026')
    const other = screen.getByRole('link', { name: /^Health insurance policy/ }).closest('li')!
    expect(other).not.toHaveTextContent('Due ')
  })

  test('a paper without a date says Date not found', async () => {
    show('p1')
    const insurance = await screen.findByRole('region', { name: 'Insurance' })
    const card = within(insurance).getByRole('link', { name: /^Vehicle insurance policy/ })
    expect(card).toHaveTextContent('Date not found')
    expect(
      within(insurance).getByRole('link', { name: /^Health insurance policy/ }),
    ).not.toHaveTextContent('Date not found')
  })
})

describe('acting on a ticket here', () => {
  test('Done leaves a stamp and Undo, the count drops, the sidebar is told, and the keyboard lands on the heading', async () => {
    const changed = vi.fn<() => void>()
    show('p2', {
      onChanged: changed,
      reminders: [
        reminder({ key: 'k9', document_id: 'doc-z', title: 'Renew rent deal', person_ids: ['p2'] }),
      ],
      extra: (call) =>
        call.method === 'POST' && call.path.endsWith('/done') ? { status: 204 } : undefined,
    })
    const user = userEvent.setup()
    const head = (await screen.findByRole('heading', { level: 1, name: 'Kavita Rao' })).closest(
      'header',
    )!
    await waitFor(() => expect(head).toHaveTextContent('1 needs attention'))
    await user.click((await screen.findByText('Renew rent deal')).closest('summary')!)
    const done = await screen.findByRole('button', { name: 'Done: Renew rent deal' })
    done.focus()
    await user.click(done)
    expect(await screen.findByText('Marked done today.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Undo: Renew rent deal' })).toBeInTheDocument()
    expect(head).toHaveTextContent('0 need attention')
    expect(changed).toHaveBeenCalled()
    await waitFor(
      () => expect(screen.getByRole('heading', { name: 'Needs attention' })).toHaveFocus(),
      {
        timeout: 7000,
      },
    )
  }, 12000)
})

describe('the people could not be read', () => {
  test('the header says so with Try again, and the rest of the page stays', async () => {
    let fail = true
    show('p1', {
      extra: (call) =>
        fail && call.path === '/v1/people'
          ? { status: 500, body: { detail: 'The household could not be read.' } }
          : undefined,
    })
    const head = (await screen.findByRole('heading', { level: 1, name: 'Ravi Kumar Rao' })).closest(
      'header',
    )!
    expect(await within(head).findByRole('alert')).toHaveTextContent(
      'The people could not be read.',
    )
    expect(await screen.findByRole('region', { name: 'Insurance' })).toBeInTheDocument()
    fail = false
    await userEvent.setup().click(within(head).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(within(head).queryByRole('alert')).toBeNull())
    expect(within(head).getByRole('img', { name: 'Ravi Kumar Rao' })).toBeInTheDocument()
  })

  test('Home papers does not need the list of people to show', async () => {
    show('home', {
      extra: (call) =>
        call.path === '/v1/people' ? { status: 500, body: { detail: 'No.' } } : undefined,
    })
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Home papers' }),
    ).toBeInTheDocument()
    expect(await screen.findByRole('region', { name: 'Rent' })).toBeInTheDocument()
  })
})

describe('moving between people', () => {
  test('[ and ] move to the previous and next person, Home papers last, and stop at the ends', async () => {
    show('p3')
    const user = userEvent.setup()
    await screen.findByRole('heading', { level: 1, name: 'Kiran Rao' })
    await user.keyboard('[[')
    await waitFor(() => expect(window.location.pathname).toBe('/people/p2'))
    await user.keyboard(']]]')
    await waitFor(() => expect(window.location.pathname).toBe('/people/home'))
    await user.keyboard(']')
    expect(window.location.pathname).toBe('/people/home')
  })

  test('the keys are left alone in a text field', async () => {
    show('p1')
    await screen.findByRole('heading', { level: 1, name: 'Ravi Kumar Rao' })
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Checklist' })).toBeInTheDocument(),
    )
    const field = document.createElement('input')
    document.body.append(field)
    field.focus()
    await userEvent.setup().keyboard(']')
    expect(window.location.pathname).toBe('/people/p1')
    field.remove()
  })
})

describe('a paper card', () => {
  test('the owner is on one line and the status under it, its parts split by a middle dot', async () => {
    show('p1')
    const insurance = await screen.findByRole('region', { name: 'Insurance' })
    const card = within(insurance).getByRole('link', { name: /^Life insurance policy/ })
    const sub = card.querySelector('.sub') as HTMLElement
    expect(sub.children).toHaveLength(2)
    expect(sub.children[0]).toHaveTextContent('Ravi')
    expect(sub.children[1]).toHaveTextContent('On file · Due 1 Mar 2030 · No nominee found')
    expect(sub.children[1]!.textContent!.startsWith('·')).toBe(false)
    expect(card).toHaveAccessibleName(
      'Life insurance policy, Ravi, On file · Due 1 Mar 2030 · No nominee found',
    )
  })

  test('Details is a keyboard-reachable control that opens and closes under the card', async () => {
    show('p1')
    const identity = await screen.findByRole('region', { name: 'Identity' })
    const card = within(identity)
      .getByRole('link', { name: /^Passport/ })
      .closest('li')!
    const details = card.querySelector('details') as HTMLDetailsElement
    // Outside the link, so nothing interactive is nested.
    expect(card.querySelector('a')!.contains(details)).toBe(false)
    const toggle = within(card).getByText('Details').closest('summary') as HTMLElement
    expect(toggle.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    expect(details.open).toBe(false)
    const user = userEvent.setup()
    toggle.focus()
    expect(toggle).toHaveFocus()
    await user.click(toggle)
    expect(details.open).toBe(true)
    await user.click(toggle)
    expect(details.open).toBe(false)
  })

  test('each group is a sheet with its heading', async () => {
    show('p1')
    for (const [heading, count] of [
      ['Needs attention', '3'],
      ['Insurance', '3'],
      ['Identity', '2'],
    ] as const) {
      const section = await screen.findByRole('region', { name: heading })
      expect(section).toHaveClass('group')
      const head = section.querySelector('.group-head') as HTMLElement
      expect(head).not.toBeNull()
      expect(head.querySelector('.group-tile svg.ic')).not.toBeNull()
      expect(within(head).getByRole('heading', { name: heading })).toBeInTheDocument()
      expect(within(head).getByText(count)).toHaveClass('group-count')
      expect(section.querySelector('.group-rows')).not.toBeNull()
    }
  })

  test('What we have (PDF) is a button with its icon', async () => {
    show('p1')
    const button = await screen.findByRole('button', { name: 'What we have, as a PDF' })
    expect(button).toHaveClass('b', 's')
    expect(button).toHaveTextContent('What we have')
    expect(button.querySelector('svg.ic')).not.toBeNull()
  })
})
