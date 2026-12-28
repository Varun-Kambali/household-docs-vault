import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { SummaryOut } from '../api/types.ts'
import {
  PAN_MISSING,
  PEOPLE,
  lockedItem,
  reminder,
  stubApi,
  summary,
  type Call,
  type Reply,
} from '../test/api.ts'
import { HomePage } from './HomePage.tsx'
import { flightMs } from './useTicketActions.ts'

// Home runs on 2026-11-29. Once the board has drawn, the timers are faked too, so four seconds
// can pass in a test without waiting.
const NOW = new Date(2026, 10, 29, 10, 0, 0)

let detailsSheetStyle: HTMLStyleElement | null = null

beforeEach(() => {
  // Testing Library only lets a fake clock tick when it finds a `jest` global.
  vi.stubGlobal('jest', { advanceTimersByTime: vi.advanceTimersByTime })
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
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
const CHECKLIST = { p1: ['passport', 'pan', 'aadhaar'], p2: ['aadhaar'] }

type World = {
  extra?: (call: Call) => Reply | undefined
  checklist?: Record<string, string[]>
}

const PASSPORT_DUE = reminder({
  key: 'k2',
  title: 'Renew passport',
  document_id: 'doc-x',
  due: '2026-12-01',
  person_ids: ['p1'],
})
const INSURANCE_DUE = reminder({
  key: 'k1',
  title: 'Renew vehicle insurance',
  document_id: 'doc-a',
  due: '2026-12-20',
  person_ids: ['p3'],
})
const LICENCE_EXPIRED = reminder({
  key: 'k3',
  title: 'Renew licence',
  document_id: 'doc-l',
  due: '2026-11-10',
  person_ids: ['p1'],
})

function serve(world: World = {}) {
  // The checklist is kept as it was last saved, as the server keeps it.
  let saved: Record<string, string[]> = structuredClone(world.checklist ?? CHECKLIST)
  const summaries: Record<string, SummaryOut> = {
    p1: summary({
      person_id: 'p1',
      attention: [PAN_MISSING, { ...PAN_MISSING, doc_type: 'aadhaar', type_label: 'Aadhaar card' }],
      groups: [],
    }),
  }
  const api = stubApi((call) => {
    const mine = world.extra?.(call)
    if (mine !== undefined) return mine
    const path = call.path.split('?')[0]!
    if (path === '/v1/people') return { body: FOUR }
    if (path === '/v1/needs-a-look') return { body: [lockedItem()] }
    if (path === '/v1/coming-up')
      return {
        body: {
          reminders: [LICENCE_EXPIRED, PASSPORT_DUE, INSURANCE_DUE],
          count_due_now: 0,
          handled_documents: [],
        },
      }
    if (path === '/v1/activity') return { body: [] }
    if (path === '/v1/search/list') return { body: { rows: [], total: 0, query: {} } }
    const read = /^\/v1\/people\/([^/]+)\/what-we-have$/.exec(path)
    if (read !== null)
      return {
        body: summaries[read[1]!] ?? summary({ person_id: read[1]!, attention: [], groups: [] }),
      }
    if (path === '/v1/settings/checklist') {
      if (call.method === 'PUT')
        saved = structuredClone((call.body as { checklist: Record<string, string[]> }).checklist)
      return { body: { checklist: saved } }
    }
    if (/^\/v1\/reminders\/[^/]+\/(done|snooze|state)$/.test(path)) return { status: 204 }
    return undefined
  })
  return {
    ...api,
    saved: () => saved,
    // Someone else changed the checklist in the meantime.
    change: (next: Record<string, string[]>) => (saved = next),
  }
}

// Draw Home, then let time be moved by hand.
async function open(world: World = {}) {
  const api = serve(world)
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
  render(<HomePage spot={null} />)
  await screen.findByText('Renew passport')
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOW })
  // findByText resolves when the DOM changes, outside act, so the cards' effects (useSwipe's
  // listeners) can still be waiting on the scheduler. Flush them before a test drags a card.
  await act(async () => {})
  return { api, user }
}

// Let time pass, and every answer that was waiting arrive.
const pass = (ms = 20) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })

const KEYS: Record<string, string> = {
  'policy-locked.pdf': 'answer:3',
  'Renew passport': 'reminder:k2',
  'Renew vehicle insurance': 'reminder:k1',
  'Renew licence': 'reminder:k3',
  'PAN card': 'missing:p1:pan',
  'Aadhaar card': 'missing:p1:aadhaar',
}

// A ticket's slot, whether it shows the ticket or the line it left behind.
const ticket = (title: string): HTMLElement =>
  document.querySelector<HTMLElement>(`[data-ticket="${KEYS[title]}"]`)!

async function expand(user: ReturnType<typeof userEvent.setup>, ...titles: string[]) {
  for (const title of titles) {
    const details = ticket(title).querySelector('details')!
    if (!details.open) await user.click(details.querySelector('summary')!)
  }
}

// What was sent to change something: the list read is a POST, but it changes nothing.
const writes = (api: { calls: Call[] }) =>
  api.calls.filter((c) => c.method !== 'GET' && c.path !== '/v1/search/list')

const posts = (api: { calls: Call[] }, suffix: string) =>
  api.calls.filter((c) => c.method !== 'GET' && c.path.endsWith(suffix))

describe('Done and Snooze', () => {
  test("Done marks the reminder done, shows the DONE stamp with today's date and an Undo that has focus", async () => {
    const { api, user } = await open()
    await expand(user, 'Renew passport')
    await user.click(screen.getByRole('button', { name: 'Done: Renew passport' }))
    await pass()
    expect(posts(api, '/k2/done')).toHaveLength(1)
    const line = ticket('Renew passport')
    expect(line.querySelector('.stamp')).toHaveTextContent('DONE29 Nov 2026')
    expect(within(line).getByText('Marked done today.')).toBeInTheDocument()
    expect(within(line).getByRole('button', { name: 'Undo: Renew passport' })).toHaveFocus()
    // The ticket itself is out of the way, and the count has dropped.
    expect(line.querySelector('.tk')).toHaveAttribute('hidden')
    expect(
      (await screen.findByRole('region', { name: 'Due soon' })).querySelector('.group-count'),
    ).toHaveTextContent('1')
  })

  test('only a Done line is struck through; Snooze and Not needed lines are not', async () => {
    const { user } = await open()
    await expand(user, 'Renew passport', 'PAN card', 'Renew vehicle insurance')
    await user.click(screen.getByRole('button', { name: 'Done: Renew passport' }))
    await user.click(screen.getByRole('button', { name: 'Not needed: PAN card' }))
    await user.click(screen.getByRole('button', { name: 'Snooze: Renew vehicle insurance' }))
    await pass()
    expect(ticket('Renew passport').querySelector('.left s')).not.toBeNull()
    expect(ticket('Renew vehicle insurance').querySelector('.left')).not.toBeNull()
    expect(ticket('Renew vehicle insurance').querySelector('.left s')).toBeNull()
    expect(ticket('PAN card').querySelector('.left s')).toBeNull()
    expect(ticket('PAN card').querySelector('.left .what')).toHaveTextContent('PAN card')
  })

  test('Snooze snoozes for a week and stamps SNOOZED with the new date', async () => {
    const { api, user } = await open()
    await expand(user, 'Renew vehicle insurance')
    await user.click(screen.getByRole('button', { name: 'Snooze: Renew vehicle insurance' }))
    await pass()
    const [call] = posts(api, '/k1/snooze')
    expect(call?.body).toEqual({ until: '2026-12-06' })
    const line = ticket('Renew vehicle insurance')
    expect(line.querySelector('.stamp')).toHaveTextContent('SNOOZEDuntil 6 Dec 2026')
    expect(within(line).getByText('Back on 6 Dec 2026.')).toBeInTheDocument()
  })

  test('Snooze on an expired reminder works the same way', async () => {
    const { api, user } = await open()
    await expand(user, 'Renew licence')
    await user.click(screen.getByRole('button', { name: 'Snooze: Renew licence' }))
    await pass()
    expect(posts(api, '/k3/snooze')).toHaveLength(1)
    expect(ticket('Renew licence').querySelector('.stamp')).toHaveTextContent('SNOOZED')
  })
})

describe('Undo and the closing of the space', () => {
  test('Undo within four seconds restores the reminder and the ticket', async () => {
    const { api, user } = await open()
    await expand(user, 'Renew passport')
    const due = screen.getByRole('region', { name: 'Due soon' })
    await user.click(screen.getByRole('button', { name: 'Done: Renew passport' }))
    await pass(3000)
    await user.click(screen.getByRole('button', { name: 'Undo: Renew passport' }))
    await pass()
    expect(posts(api, '/k2/state').map((c) => c.method)).toEqual(['DELETE'])
    const back = within(due).getByRole('button', { name: 'Done: Renew passport' })
    expect(back).toBeVisible()
    expect(back).toHaveFocus() // the ticket's first button
    expect(due.querySelector('.group-count')).toHaveTextContent('2')
    await pass(6000) // the old timer was cancelled: nothing closes
    expect(within(due).getByRole('button', { name: 'Done: Renew passport' })).toBeVisible()
  })

  test('after four seconds the space closes and the column count drops', async () => {
    const { user } = await open()
    await expand(user, 'Renew passport')
    const due = screen.getByRole('region', { name: 'Due soon' })
    await user.click(screen.getByRole('button', { name: 'Done: Renew passport' }))
    await pass()
    expect(due.querySelector('.group-count')).toHaveTextContent('1')
    await pass(3900)
    const li = ticket('Renew passport')
    expect(li).not.toHaveAttribute('data-closing')
    await pass(100)
    expect(li).toHaveAttribute('data-closing')
    // The keyboard goes on to the next ticket in the column (its summary when closed).
    expect(ticket('Renew vehicle insurance').querySelector('summary')).toHaveFocus()
    await pass(300)
    expect(li).not.toBeInTheDocument()
    expect(due.querySelector('.group-count')).toHaveTextContent('1')
    expect(within(due).getAllByRole('listitem')).toHaveLength(1)
  })

  test('when the last ticket of a column closes, the keyboard goes to the column heading', async () => {
    const { user } = await open()
    await expand(user, 'Renew vehicle insurance')
    const due = screen.getByRole('region', { name: 'Due soon' })
    // Renew vehicle insurance is the last ticket in Due soon.
    await user.click(screen.getByRole('button', { name: 'Snooze: Renew vehicle insurance' }))
    await pass()
    expect(screen.getByRole('button', { name: 'Undo: Renew vehicle insurance' })).toHaveFocus()
    await pass(4100)
    expect(within(due).getByRole('heading', { name: 'Due soon' })).toHaveFocus()
    await pass(300)
    expect(ticket('Renew vehicle insurance')).toBeNull()
  })

  test('the keyboard is left where it is when it was not on the closing ticket', async () => {
    const { user } = await open()
    await expand(user, 'Renew passport', 'policy-locked.pdf')
    await user.click(screen.getByRole('button', { name: 'Done: Renew passport' }))
    const elsewhere = screen.getByRole('link', { name: 'Unlock' })
    await pass()
    elsewhere.focus()
    await pass(4500)
    expect(elsewhere).toHaveFocus()
  })
})

describe('Needs your answer does not swipe', () => {
  test('a needs-your-answer ticket does not swipe; Answer opens the Inbox', async () => {
    const { api, user } = await open()
    const li = ticket('policy-locked.pdf')
    const card = li.querySelector('.tk')!
    const sum = li.querySelector('summary')!
    fireEvent.pointerDown(sum, { pointerId: 1, button: 0, clientX: 100 })
    fireEvent.pointerMove(sum, { pointerId: 1, clientX: 320 })
    fireEvent.pointerUp(sum, { pointerId: 1, clientX: 320 })
    await pass()
    expect(card).not.toHaveAttribute('data-drag')
    expect(li.querySelector('.left')).toBeNull()
    expect(writes(api)).toEqual([])
    expect(li.querySelector('.under')).toBeNull()
    await expand(user, 'policy-locked.pdf')
    await user.click(screen.getByRole('link', { name: 'Unlock' }))
    expect(window.location.pathname).toBe('/inbox')
  })
})

describe('Not needed', () => {
  test("Not needed takes the paper off that person's checklist, with Undo", async () => {
    const { api, user } = await open()
    await expand(user, 'PAN card')
    await user.click(screen.getByRole('button', { name: 'Not needed: PAN card' }))
    await pass()
    const put = writes(api).filter((c) => c.method === 'PUT')
    expect(put).toHaveLength(1)
    expect(put[0]?.body).toEqual({
      checklist: { p1: ['passport', 'aadhaar'], p2: ['aadhaar'] },
    })
    const line = ticket('PAN card')
    expect(within(line).getByText("Taken off Ravi's checklist.")).toBeInTheDocument()
    expect(line.querySelector('.stamp')).toBeNull() // only DONE and SNOOZED are stamped
    expect(within(line).getByRole('button', { name: 'Undo: PAN card' })).toHaveFocus()
    await user.click(within(line).getByRole('button', { name: 'Undo: PAN card' }))
    await pass()
    // The checklist that was there before goes back as it was.
    const [, undone] = writes(api).filter((c) => c.method === 'PUT')
    expect(undone?.body).toEqual({ checklist: CHECKLIST })
    // Focus returns to the ticket's first button, which here is Add it.
    expect(screen.getByRole('link', { name: 'Add it: PAN card' })).toHaveFocus()
  })

  test('a missing ticket has no swipe', async () => {
    const { api } = await open()
    const sum = ticket('PAN card').querySelector('summary')!
    fireEvent.pointerDown(sum, { pointerId: 1, button: 0, clientX: 300 })
    fireEvent.pointerMove(sum, { pointerId: 1, clientX: 100 })
    fireEvent.pointerUp(sum, { pointerId: 1, clientX: 100 })
    await pass()
    expect(writes(api)).toEqual([])
  })
})

describe('swipe', () => {
  const drag = (sum: Element, from: number, to: number) => {
    fireEvent.pointerDown(sum, { pointerId: 1, button: 0, clientX: from })
    fireEvent.pointerMove(sum, { pointerId: 1, clientX: to })
    fireEvent.pointerUp(sum, { pointerId: 1, clientX: to })
  }
  const cardOf = (title: string) => ticket(title).querySelector('.tk')!
  const sumOf = (title: string) => ticket(title).querySelector('summary')!

  test('a swipe past 110 px acts; a shorter one springs back', async () => {
    const { api } = await open()
    const card = cardOf('Renew passport')
    const sum = sumOf('Renew passport')
    drag(sum, 100, 190) // 90 px to the right
    await pass()
    expect(writes(api)).toEqual([])
    expect(card).not.toHaveAttribute('data-fling')
    expect(card).not.toHaveAttribute('data-drag')
    expect((card as HTMLElement).style.getPropertyValue('--dx')).toBe('')
    drag(sum, 100, 230) // 130 px to the right: Done
    await pass()
    expect(posts(api, '/k2/done')).toHaveLength(1)
    expect(ticket('Renew passport').querySelector('.stamp')).toHaveTextContent('DONE')
    // To the left is Snooze.
    drag(sumOf('Renew vehicle insurance'), 300, 150)
    await pass()
    expect(posts(api, '/k1/snooze')).toHaveLength(1)
  })

  test('an expired reminder swipes left to snooze and not right, so the keyboard has all it has', async () => {
    const { api } = await open()
    const sum = sumOf('Renew licence')
    drag(sum, 100, 260)
    await pass()
    expect(writes(api)).toEqual([])
    drag(sum, 300, 150)
    await pass()
    expect(posts(api, '/k3/snooze')).toHaveLength(1)
  })

  test('the card flings while its answer is on its way, and comes back if it fails', async () => {
    let answer: (reply: Reply) => void = () => undefined
    await open({
      extra: (call) =>
        call.path === '/v1/reminders/k2/done'
          ? new Promise<Reply>((resolve) => {
              answer = resolve
            })
          : undefined,
    })
    const card = cardOf('Renew passport')
    drag(sumOf('Renew passport'), 100, 260)
    await pass()
    expect(card).toHaveAttribute('data-fling', 'right')
    answer({ status: 500, body: { detail: 'The reminder could not be saved.' } })
    await pass()
    expect(card).not.toHaveAttribute('data-fling')
    expect(within(ticket('Renew passport')).getByRole('alert')).toHaveTextContent(
      'The reminder could not be saved.',
    )
  })
})

describe('a ticket leaves when its answer has arrived', () => {
  // jsdom loads no stylesheet, so the card is given the transition the real one has.
  let sheet: HTMLStyleElement
  beforeEach(() => {
    sheet = document.createElement('style')
    sheet.textContent = '.home .tk { transition-duration: 240ms; }'
    document.head.append(sheet)
  })
  afterEach(() => {
    sheet.remove()
    vi.unstubAllGlobals()
  })

  // The answer to the action is held until the test lets it go.
  async function held(match: (call: Call) => boolean) {
    let answer: (reply: Reply) => void = () => undefined
    const opened = await open({
      extra: (call) =>
        match(call)
          ? new Promise<Reply>((resolve) => {
              answer = resolve
            })
          : undefined,
    })
    return { ...opened, answer: (reply: Reply) => answer(reply) }
  }
  const cardOf = (name: string) => screen.getByRole('button', { name }).closest('.tk')!
  const landed = (card: Element) => {
    const event = new Event('transitionend', { bubbles: true })
    Object.assign(event, { propertyName: 'transform' })
    act(() => {
      card.dispatchEvent(event)
    })
  }

  test('while the answer is on its way the card stays put and the focused button stays visible', async () => {
    const pending = await held((call) => call.path === '/v1/reminders/k2/done')
    await expand(pending.user, 'Renew passport')
    const button = screen.getByRole('button', { name: 'Done: Renew passport' })
    const card = cardOf('Done: Renew passport')
    button.focus()
    await pending.user.keyboard('{Enter}')
    await pass()
    expect(card).not.toHaveAttribute('data-fling')
    expect(card).not.toHaveAttribute('hidden')
    expect(button).toBeVisible()
    expect(button).toHaveFocus()
  })

  test.each([
    ['Done: Renew passport', 'right'],
    ['Snooze: Renew vehicle insurance', 'left'],
  ])(
    '%s flings when the answer arrives, and shows its line once the fling has ended',
    async (name, side) => {
      const { user } = await open()
      const title = name.split(': ')[1]!
      await expand(user, title)
      const card = cardOf(name)
      await user.click(screen.getByRole('button', { name }))
      await pass()
      expect(card).toHaveAttribute('data-fling', side)
      expect(card).not.toHaveAttribute('hidden')
      expect(ticket(title).querySelector('.stamp')).toBeNull()
      landed(card)
      await pass()
      expect(card).toHaveAttribute('hidden')
      expect(ticket(title).querySelector('.stamp')).not.toBeNull()
    },
  )

  test('Not needed flings left when the checklist is saved, then shows its line', async () => {
    const { user } = await open()
    await expand(user, 'PAN card')
    const card = cardOf('Not needed: PAN card')
    await user.click(screen.getByRole('button', { name: 'Not needed: PAN card' }))
    await pass()
    expect(card).toHaveAttribute('data-fling', 'left')
    expect(card).not.toHaveAttribute('hidden')
    landed(card)
    await pass()
    expect(card).toHaveAttribute('hidden')
    expect(screen.getByRole('button', { name: 'Undo: PAN card' })).toBeVisible()
  })

  test('with reduced motion there is no fling and the line shows as soon as the answer arrives', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn<(query: string) => Pick<MediaQueryList, 'matches'>>(() => ({ matches: true })),
    )
    const { user } = await open()
    await expand(user, 'Renew passport')
    const card = cardOf('Done: Renew passport')
    await user.click(screen.getByRole('button', { name: 'Done: Renew passport' }))
    await pass()
    expect(card).not.toHaveAttribute('data-fling')
    expect(card).toHaveAttribute('hidden')
    expect(ticket('Renew passport').querySelector('.stamp')).toHaveTextContent('DONE')
  })

  test('a swipe flings on release and its line shows once the answer is in and the fling has ended', async () => {
    const pending = await held((call) => call.path === '/v1/reminders/k2/done')
    const card = ticket('Renew passport').querySelector('.tk')!
    const sum = card.querySelector('summary')!
    fireEvent.pointerDown(sum, { pointerId: 1, button: 0, clientX: 100 })
    fireEvent.pointerMove(sum, { pointerId: 1, clientX: 260 })
    fireEvent.pointerUp(sum, { pointerId: 1, clientX: 260 })
    await pass()
    expect(card).toHaveAttribute('data-fling', 'right') // on release, before any answer
    landed(card) // the fling ended first
    await pass()
    expect(card).not.toHaveAttribute('hidden') // the answer is still on its way
    pending.answer({ status: 204 })
    await pass()
    expect(card).toHaveAttribute('hidden')
    expect(ticket('Renew passport').querySelector('.stamp')).toHaveTextContent('DONE')
  })

  test('a fling whose end event never comes does not hold the line back for ever', async () => {
    const { user } = await open()
    await expand(user, 'Renew passport')
    const card = cardOf('Done: Renew passport')
    await user.click(screen.getByRole('button', { name: 'Done: Renew passport' }))
    await pass()
    expect(card).not.toHaveAttribute('hidden')
    await pass(flightMs())
    expect(card).toHaveAttribute('hidden')
    expect(ticket('Renew passport').querySelector('.stamp')).toHaveTextContent('DONE')
  })

  test('a failed request leaves the card where it was, with its error', async () => {
    const pending = await held((call) => call.path === '/v1/reminders/k2/done')
    await expand(pending.user, 'Renew passport')
    const card = cardOf('Done: Renew passport')
    await pending.user.click(screen.getByRole('button', { name: 'Done: Renew passport' }))
    pending.answer({ status: 500, body: { detail: 'The reminder could not be saved.' } })
    await pass()
    expect(card).not.toHaveAttribute('data-fling')
    expect(card).not.toHaveAttribute('hidden')
    expect(within(ticket('Renew passport')).getByRole('alert')).toHaveTextContent(
      'The reminder could not be saved.',
    )
  })
})

describe('when it goes wrong', () => {
  test('a failed action puts the ticket back and says what went wrong next to that ticket, not above the board', async () => {
    let tries = 0
    let hold: (reply: Reply) => void = () => undefined
    const { user } = await open({
      extra: (call) => {
        if (call.path !== '/v1/reminders/k2/done') return undefined
        tries += 1
        return tries === 1
          ? { status: 500, body: { detail: 'The reminder could not be saved.' } }
          : new Promise<Reply>((resolve) => {
              hold = resolve
            })
      },
    })
    await expand(user, 'Renew passport')
    const done = screen.getByRole('button', { name: 'Done: Renew passport' })
    await user.click(done)
    await pass()
    const li = ticket('Renew passport')
    expect(within(li).getByRole('alert')).toHaveTextContent('The reminder could not be saved.')
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(li.querySelector('.left')).toBeNull()
    expect(done).toBeVisible()
    expect(done).not.toHaveAttribute('aria-disabled')
    expect(
      screen.getByRole('region', { name: 'Due soon' }).querySelector('.group-count'),
    ).toHaveTextContent('2')
    // Trying again clears the message while the new try is on its way.
    await user.click(done)
    await pass()
    expect(within(li).queryByRole('alert')).not.toBeInTheDocument()
    hold({ status: 204 })
    await pass()
    expect(li.querySelector('.left')).not.toBeNull()
  })

  test('a failed Undo keeps the line, says why beside it, and gives time to try again', async () => {
    let fail = true
    const { user } = await open({
      extra: (call) =>
        call.method === 'DELETE' && fail
          ? { status: 500, body: { detail: 'Undo did not go through.' } }
          : undefined,
    })
    await expand(user, 'Renew passport')
    await user.click(screen.getByRole('button', { name: 'Done: Renew passport' }))
    await pass(3000)
    await user.click(screen.getByRole('button', { name: 'Undo: Renew passport' }))
    await pass()
    const li = ticket('Renew passport')
    expect(within(li).getByRole('alert')).toHaveTextContent('Undo did not go through.')
    await pass(3500) // a new four seconds from the failure
    expect(li.querySelector('.left')).not.toBeNull()
    fail = false
    await user.click(screen.getByRole('button', { name: 'Undo: Renew passport' }))
    await pass()
    expect(screen.getByRole('button', { name: 'Done: Renew passport' })).toBeVisible()
  })

  test('several tickets can be in flight, and a second one finishing does not free the first', async () => {
    const waiting = new Map<string, (reply: Reply) => void>()
    const { api, user } = await open({
      extra: (call) =>
        call.method === 'POST'
          ? new Promise<Reply>((resolve) => {
              waiting.set(call.path, resolve)
            })
          : undefined,
    })
    await expand(user, 'Renew passport', 'Renew vehicle insurance')
    const first = screen.getByRole('button', { name: 'Done: Renew passport' })
    const second = screen.getByRole('button', { name: 'Done: Renew vehicle insurance' })
    await user.click(first)
    await user.click(second)
    await pass()
    expect(first).toHaveAttribute('aria-disabled', 'true')
    expect(second).toHaveAttribute('aria-disabled', 'true')
    waiting.get('/v1/reminders/k1/done')!({ status: 204 })
    await pass()
    expect(ticket('Renew vehicle insurance').querySelector('.left')).not.toBeNull()
    // The first is still on its way: its buttons are still held, and a click does nothing.
    expect(first).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('button', { name: 'Snooze: Renew passport' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    await user.click(first)
    await pass()
    expect(posts(api, '/k2/done')).toHaveLength(1)
    waiting.get('/v1/reminders/k2/done')!({ status: 204 })
    await pass()
    expect(ticket('Renew passport').querySelector('.left')).not.toBeNull()
  })
})

describe('the checklist is changed one paper at a time', () => {
  test('with two Not needed lines open, Undo of the first leaves the second removed', async () => {
    const { api, user } = await open()
    await expand(user, 'PAN card', 'Aadhaar card')
    await user.click(screen.getByRole('button', { name: 'Not needed: PAN card' }))
    await pass()
    await user.click(screen.getByRole('button', { name: 'Not needed: Aadhaar card' }))
    await pass()
    expect(api.saved().p1).toEqual(['passport'])
    await user.click(screen.getByRole('button', { name: 'Undo: PAN card' }))
    await pass()
    // PAN is back, in its old place, and the Aadhaar card stays off Ravi's list.
    expect(api.saved()).toEqual({ p1: ['passport', 'pan'], p2: ['aadhaar'] })
    await user.click(screen.getByRole('button', { name: 'Undo: Aadhaar card' }))
    await pass()
    // Both papers are back (the order follows where each was when it was taken off).
    expect(api.saved().p1).toHaveLength(3)
    expect(api.saved().p1).toEqual(expect.arrayContaining(CHECKLIST.p1))
    expect(api.saved().p2).toEqual(['aadhaar'])
  })

  test('two removals in flight at once both land', async () => {
    const { api, user } = await open()
    await expand(user, 'PAN card', 'Aadhaar card')
    await user.click(screen.getByRole('button', { name: 'Not needed: PAN card' }))
    await user.click(screen.getByRole('button', { name: 'Not needed: Aadhaar card' }))
    await pass()
    expect(api.saved()).toEqual({ p1: ['passport'], p2: ['aadhaar'] })
    expect(ticket('PAN card').querySelector('.left')).not.toBeNull()
    expect(ticket('Aadhaar card').querySelector('.left')).not.toBeNull()
  })
})

describe('where the keyboard is when a line arrives', () => {
  test('an answer that arrives after the keyboard moved on does not pull it back', async () => {
    let answer: (reply: Reply) => void = () => undefined
    const { user } = await open({
      extra: (call) =>
        call.path === '/v1/reminders/k2/done'
          ? new Promise<Reply>((resolve) => {
              answer = resolve
            })
          : undefined,
    })
    await expand(user, 'Renew passport', 'Renew vehicle insurance')
    await user.click(screen.getByRole('button', { name: 'Done: Renew passport' }))
    const elsewhere = screen.getByRole('button', { name: 'Snooze: Renew vehicle insurance' })
    elsewhere.focus()
    answer({ status: 204 })
    await pass()
    expect(ticket('Renew passport').querySelector('.left')).not.toBeNull()
    expect(elsewhere).toHaveFocus()
  })

  test('a ticket that comes back with its line open does not take the keyboard from the face', async () => {
    const { user } = await open()
    await expand(user, 'Renew passport')
    await user.click(screen.getByRole('button', { name: 'Done: Renew passport' }))
    await pass()
    await user.click(screen.getByRole('button', { name: "Only Kiran's papers" }))
    expect(ticket('Renew passport')).toBeNull() // Ravi's paper is not on the page
    await user.click(screen.getByRole('button', { name: 'Show everyone' }))
    const face = screen.getByRole('button', { name: "Only Kiran's papers" })
    expect(face).toHaveFocus()
    expect(ticket('Renew passport').querySelector('.left')).not.toBeNull()
    expect(face).toHaveFocus()
  })
})

describe('what a screen reader is told', () => {
  test('Undo is described by what was done', async () => {
    const { user } = await open()
    await expand(user, 'Renew passport', 'Renew vehicle insurance')
    await user.click(screen.getByRole('button', { name: 'Done: Renew passport' }))
    await pass()
    expect(
      screen.getByRole('button', { name: 'Undo: Renew passport' }),
    ).toHaveAccessibleDescription('Marked done today.')
    await user.click(screen.getByRole('button', { name: 'Snooze: Renew vehicle insurance' }))
    await pass()
    expect(
      screen.getByRole('button', { name: 'Undo: Renew vehicle insurance' }),
    ).toHaveAccessibleDescription('Back on 6 Dec 2026.')
  })
})

describe('the space closes by transform alone', () => {
  const rect = (top: number) => ({ top }) as DOMRect

  test('the tickets below start where they were and slide up; with reduced motion they just move', async () => {
    const { user } = await open()
    await expand(user, 'Renew passport')
    const paper = ticket('Renew passport')
    const below = ticket('Renew vehicle insurance')
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      return rect(this === below ? 200 : this === paper ? 80 : 0)
    })
    await user.click(screen.getByRole('button', { name: 'Done: Renew passport' }))
    await pass() // the answer is in and the card has landed
    await pass(4100)
    expect(below.style.transition).toBe('')
    await pass(300)
    // It was moved down by the height that closed, then released to slide.
    expect(below.style.transition).toContain('transform')
    expect(below.style.transform).toBe('')
    expect(paper).not.toBeInTheDocument()
    vi.restoreAllMocks()
  })

  test('with reduced motion the tickets below are not animated', async () => {
    const { user } = await open()
    await expand(user, 'Renew passport')
    const paper = ticket('Renew passport')
    const below = ticket('Renew vehicle insurance')
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      return rect(this === below ? 200 : this === paper ? 80 : 0)
    })
    vi.stubGlobal(
      'matchMedia',
      vi.fn<(query: string) => Pick<MediaQueryList, 'matches'>>(() => ({ matches: true })),
    )
    await user.click(screen.getByRole('button', { name: 'Done: Renew passport' }))
    await pass(4500)
    expect(below.style.transition).toBe('')
    expect(paper).not.toBeInTheDocument()
    vi.restoreAllMocks()
  })
})

describe('reduced motion closes the space at once', () => {
  test('the line goes with the end of its four seconds, without the 240 ms close', async () => {
    const { user } = await open()
    await expand(user, 'Renew passport')
    vi.stubGlobal(
      'matchMedia',
      vi.fn<(query: string) => Pick<MediaQueryList, 'matches'>>(() => ({ matches: true })),
    )
    const paper = ticket('Renew passport')
    await user.click(screen.getByRole('button', { name: 'Done: Renew passport' }))
    await pass(4001)
    expect(paper).not.toBeInTheDocument()
    vi.unstubAllGlobals()
  })
})

describe('edges of the actions', () => {
  test('two clicks before the screen has drawn the first send one request', async () => {
    const { api, user } = await open()
    await expand(user, 'Renew passport')
    const done = screen.getByRole('button', { name: 'Done: Renew passport' })
    act(() => {
      fireEvent.click(done)
      fireEvent.click(done)
    })
    await pass()
    expect(posts(api, '/k2/done')).toHaveLength(1)
  })

  test('an Undo still on its way when the four seconds end keeps the line open until it answers', async () => {
    let answer: (reply: Reply) => void = () => undefined
    const { user } = await open({
      extra: (call) =>
        call.method === 'DELETE'
          ? new Promise<Reply>((resolve) => {
              answer = resolve
            })
          : undefined,
    })
    await expand(user, 'Renew passport')
    await user.click(screen.getByRole('button', { name: 'Done: Renew passport' }))
    await pass(3900)
    await user.click(screen.getByRole('button', { name: 'Undo: Renew passport' }))
    await pass(500) // the four seconds are over, and the answer has not come
    expect(ticket('Renew passport')).not.toHaveAttribute('data-closing')
    answer({ status: 204 })
    await pass()
    expect(screen.getByRole('button', { name: 'Done: Renew passport' })).toBeVisible()
    await pass(5000)
    expect(ticket('Renew passport').querySelector('.left')).toBeNull()
  })

  test('Undo does nothing once the line has started to close', async () => {
    const { api, user } = await open()
    await expand(user, 'Renew passport')
    fireEvent.click(screen.getByRole('button', { name: 'Done: Renew passport' }))
    await pass() // the answer is in and the card has landed
    await pass(4100)
    expect(ticket('Renew passport')).toHaveAttribute('data-closing')
    fireEvent.click(screen.getByRole('button', { name: 'Undo: Renew passport' }))
    await pass()
    expect(api.calls.filter((c) => c.method === 'DELETE')).toEqual([])
  })

  test('Undo of Not needed leaves the checklist alone when the paper is already back on it', async () => {
    const { api, user } = await open()
    await expand(user, 'PAN card')
    await user.click(screen.getByRole('button', { name: 'Not needed: PAN card' }))
    await pass()
    api.change({ p1: ['passport', 'pan'], p2: ['aadhaar'] }) // put back by someone else
    const puts = writes(api).filter((c) => c.method === 'PUT').length
    await user.click(screen.getByRole('button', { name: 'Undo: PAN card' }))
    await pass()
    expect(writes(api).filter((c) => c.method === 'PUT')).toHaveLength(puts)
    expect(screen.getByRole('button', { name: 'Not needed: PAN card' })).toBeVisible()
  })

  test('Not needed writes nothing when the paper is not on the list', async () => {
    const { api, user } = await open({ checklist: { p2: ['aadhaar'] } })
    await expand(user, 'PAN card')
    await user.click(screen.getByRole('button', { name: 'Not needed: PAN card' }))
    await pass()
    expect(writes(api).filter((c) => c.method === 'PUT')).toEqual([])
    expect(api.saved()).toEqual({ p2: ['aadhaar'] })
  })

  test('a paper that was not on the list has nothing to put back', async () => {
    const { api, user } = await open({ checklist: { p2: ['aadhaar'] } })
    await expand(user, 'PAN card')
    await user.click(screen.getByRole('button', { name: 'Not needed: PAN card' }))
    await pass()
    const puts = () => writes(api).filter((c) => c.method === 'PUT').length
    const before = puts()
    await user.click(screen.getByRole('button', { name: 'Undo: PAN card' }))
    await pass()
    expect(puts()).toBe(before) // it was never there, so Undo writes nothing
    expect(api.saved()).toEqual({ p2: ['aadhaar'] })
  })

  test("Undo makes the person's list again when it has gone since", async () => {
    const { api, user } = await open()
    await expand(user, 'Aadhaar card')
    await user.click(screen.getByRole('button', { name: 'Not needed: Aadhaar card' }))
    await pass()
    api.change({ p2: ['aadhaar'] })
    await user.click(screen.getByRole('button', { name: 'Undo: Aadhaar card' }))
    await pass()
    expect(api.saved()).toEqual({ p1: ['aadhaar'], p2: ['aadhaar'] })
  })

  test('a checklist change that fails does not hold up the ones queued behind it', async () => {
    let first = true
    const { api, user } = await open({
      extra: (call) => {
        if (call.path !== '/v1/settings/checklist' || call.method !== 'GET' || !first)
          return undefined
        first = false
        return { status: 500, body: { detail: 'The checklist could not be read.' } }
      },
    })
    await expand(user, 'PAN card', 'Aadhaar card')
    await user.click(screen.getByRole('button', { name: 'Not needed: PAN card' }))
    await user.click(screen.getByRole('button', { name: 'Not needed: Aadhaar card' }))
    await pass()
    expect(within(ticket('PAN card')).getByRole('alert')).toHaveTextContent(
      'The checklist could not be read.',
    )
    expect(ticket('Aadhaar card').querySelector('.left')).not.toBeNull()
    expect(api.saved().p1).toEqual(['passport', 'pan'])
  })
})

describe('a paper card grows into the viewer', () => {
  function canMorph(source: () => HTMLElement | undefined) {
    const seen: (string | undefined)[] = []
    const start = vi.fn<(change: () => void) => unknown>((change) => {
      seen.push(source()?.style.viewTransitionName)
      void Promise.resolve().then(change)
      return {
        finished: Promise.resolve(),
        ready: Promise.resolve(),
        updateCallbackDone: Promise.resolve(),
        skipTransition: () => undefined,
      }
    })
    Object.defineProperty(document, 'startViewTransition', { configurable: true, value: start })
    return { start, seen }
  }
  afterEach(() => Reflect.deleteProperty(document, 'startViewTransition'))

  test("clicking a paper's link morphs from its card's page", async () => {
    const { user } = await open()
    await expand(user, 'Renew passport')
    const card = ticket('Renew passport')
    const { start, seen } = canMorph(
      () => card.querySelector<HTMLElement>('.pv .page') ?? undefined,
    )
    await user.click(within(card).getByRole('link', { name: 'Open: Renew passport' }))
    expect(start).toHaveBeenCalledTimes(1)
    expect(seen).toEqual(['arca-paper'])
  })

  test("a modifier click on a paper's link leaves it to the browser", async () => {
    const { user } = await open()
    await expand(user, 'Renew passport')
    const { start } = canMorph(() => undefined)
    const link = within(ticket('Renew passport')).getByRole('link', {
      name: 'Open: Renew passport',
    })
    // The browser would follow the link now; the test only reads whether the app got in its way.
    let prevented: boolean | null = null
    const watch = (event: Event): void => {
      prevented = event.defaultPrevented
      event.preventDefault()
    }
    document.addEventListener('click', watch)
    fireEvent.click(link, { ctrlKey: true })
    document.removeEventListener('click', watch)
    expect(prevented).toBe(false)
    expect(start).not.toHaveBeenCalled()
  })
})

describe('one-line sheet tickets', () => {
  test('a ticket is a closed details whose summary names the paper, the need and the people', async () => {
    await open({
      extra: (call) =>
        call.path === '/v1/needs-a-look'
          ? {
              body: [
                {
                  id: 7,
                  name: 'prescription-1.pdf',
                  paper: 'Prescription',
                  file: 'Needs a look/prescription-1.pdf',
                  reasons: ['person_unknown'],
                  question: {
                    reason: 'person_unknown',
                    text: 'Prescription with no name I know on it. Whose is it?',
                    short: 'Whose is it?',
                    answer_kind: 'person',
                    options: [
                      { value: 'p1', label: 'Ravi Kumar Rao' },
                      { value: 'p2', label: 'Kavita Rao' },
                      { value: 'home', label: 'Home' },
                    ],
                    field: null,
                  },
                  since: '2026-11-26T08:53:07+05:30',
                },
              ],
            }
          : undefined,
    })
    const slot = document.querySelector<HTMLElement>('[data-ticket="answer:7"]')!
    const details = slot.querySelector('details')!
    expect(details.open).toBe(false)
    const sum = details.querySelector('summary')!
    expect(sum).toHaveTextContent('Prescription')
    expect(sum).toHaveTextContent('Whose is it?')
    expect(sum).toHaveTextContent('Ravi')
    expect(sum).toHaveTextContent('Kavita')
    expect(sum).not.toHaveTextContent('Names on it:')
  })

  test('Enter on the summary opens it; the open content shows the full sentence and never repeats the title', async () => {
    const { user } = await open()
    const slot = ticket('Renew passport')
    const details = slot.querySelector('details')!
    const sum = details.querySelector('summary')!
    sum.focus()
    expect(sum).toHaveFocus()
    // jsdom does not synthesize click from Enter on native <summary>; browser Enter triggers click.
    await user.click(sum)
    expect(details.open).toBe(true)
    const body = details.querySelector('.tk-body')!
    expect(body).toHaveTextContent('Runs out in 2 days · 1 Dec 2026')
    expect(body).not.toHaveTextContent('Renew passport')
    expect(
      within(body as HTMLElement).getByRole('link', { name: 'Open: Renew passport' }),
    ).toHaveAttribute('href', '/doc/doc-x')
  })

  test('a closed ticket shows no button', async () => {
    await open()
    const slot = ticket('Renew passport')
    expect(within(slot).queryByRole('button')).toBeNull()
    // The markup, not only the closed style: every action lives in the open part, never the line.
    const sum = slot.querySelector('summary')!
    expect(sum.querySelector('a, button')).toBeNull()
    for (const control of slot.querySelectorAll('.act button, .act a'))
      expect(control.closest('details')).not.toBeNull()
  })

  test('Done and Snooze still swipe on a due ticket', async () => {
    const { api } = await open()
    const slot = ticket('Renew passport')
    const sum = slot.querySelector('summary')!
    fireEvent.pointerDown(sum, { pointerId: 1, button: 0, clientX: 100 })
    fireEvent.pointerMove(sum, { pointerId: 1, clientX: 240 })
    fireEvent.pointerUp(sum, { pointerId: 1, clientX: 240 })
    fireEvent.click(sum)
    await pass()
    expect(posts(api, '/k2/done')).toHaveLength(1)
    expect(slot.querySelector('details')!.open).toBe(false)
  })

  test('Names on it shows no stray character', async () => {
    const { user } = await open({
      extra: (call) =>
        call.path === '/v1/needs-a-look'
          ? {
              body: [
                {
                  id: 7,
                  name: 'prescription-1.pdf',
                  paper: 'Prescription',
                  file: 'Needs a look/prescription-1.pdf',
                  reasons: ['person_unknown'],
                  question: {
                    reason: 'person_unknown',
                    text: 'Prescription with no name I know on it. Whose is it?',
                    short: 'Whose is it?',
                    answer_kind: 'person',
                    options: [
                      { value: 'p1', label: 'Ravi Kumar Rao' },
                      { value: 'p2', label: 'Kavita Rao' },
                      { value: 'home', label: 'Home' },
                    ],
                    field: null,
                  },
                  since: '2026-11-26T08:53:07+05:30',
                },
              ],
            }
          : undefined,
    })
    const slot = document.querySelector<HTMLElement>('[data-ticket="answer:7"]')!
    await user.click(slot.querySelector('summary')!)
    const names = slot.querySelector('.tk-names')!
    expect(names.textContent).toBe('Names on it: Ravi, Kavita')
  })

  test('the summary holds no link or button', async () => {
    await open()
    for (const sum of document.querySelectorAll('.tk summary')) {
      expect(sum.querySelectorAll('a, button')).toHaveLength(0)
    }
  })
})

test('the ticket of a visit that could not be heard offers to open it, not to check it', async () => {
  const failed = {
    id: 'doc-visit',
    person: 'p1',
    person_name: 'Ravi Kumar Rao',
    day: '2026-11-28',
    state: 'failed',
    trouble: 'crashed',
    locked: null,
  }
  const { user } = await open({
    extra: (call) => (call.path === '/v1/visits' ? { body: [failed] } : undefined),
  })
  const slot = document.querySelector<HTMLElement>('[data-ticket="visit:doc-visit"]')!
  await user.click(slot.querySelector('summary')!)
  expect(within(slot).getByRole('link', { name: 'Open the visit' })).toBeInTheDocument()
  expect(within(slot).queryByRole('link', { name: 'Check the visit' })).toBeNull()
})
