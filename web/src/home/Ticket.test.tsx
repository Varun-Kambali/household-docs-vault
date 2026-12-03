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

// Home runs on 2026-11-29. Once the board has drawn, the timers are faked too, so four seconds
// can pass in a test without waiting.
const NOW = new Date(2026, 10, 29, 10, 0, 0)

beforeEach(() => {
  // Testing Library only lets a fake clock tick when it finds a `jest` global.
  vi.stubGlobal('jest', { advanceTimersByTime: vi.advanceTimersByTime })
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  Element.prototype.scrollIntoView = vi.fn<(arg?: boolean | ScrollIntoViewOptions) => void>()
})
afterEach(() => {
  vi.useRealTimers()
  window.history.replaceState(null, '', '/')
})

const FOUR = [...PEOPLE, { id: 'p3', name: 'Kiran Rao' }, { id: 'p4', name: 'Suresh Rao' }]
const CHECKLIST = { p1: ['passport', 'pan'], p2: ['aadhaar'] }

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
  const summaries: Record<string, SummaryOut> = {
    p1: summary({ person_id: 'p1', attention: [PAN_MISSING], groups: [] }),
  }
  return stubApi((call) => {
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
    if (path === '/v1/settings/checklist')
      return {
        body: {
          checklist: call.method === 'PUT' ? (call.body as never) : (world.checklist ?? CHECKLIST),
        },
      }
    if (/^\/v1\/reminders\/[^/]+\/(done|snooze|state)$/.test(path)) return { status: 204 }
    return undefined
  })
}

// Draw Home, then let time be moved by hand.
async function open(world: World = {}) {
  const api = serve(world)
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
  render(<HomePage spot={null} />)
  await screen.findByText('Renew passport')
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOW })
  return { api, user }
}

// Let time pass, and every answer that was waiting arrive.
const pass = (ms = 20) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })

const KEYS: Record<string, string> = {
  'Renew passport': 'reminder:k2',
  'Renew vehicle insurance': 'reminder:k1',
  'Renew licence': 'reminder:k3',
  'PAN card': 'missing:p1:pan',
}

// A ticket's slot, whether it shows the ticket or the line it left behind.
const ticket = (title: string): HTMLElement =>
  document.querySelector<HTMLElement>(`[data-ticket="${KEYS[title]}"]`)!

// What was sent to change something: the list read is a POST, but it changes nothing.
const writes = (api: { calls: Call[] }) =>
  api.calls.filter((c) => c.method !== 'GET' && c.path !== '/v1/search/list')

const posts = (api: { calls: Call[] }, suffix: string) =>
  api.calls.filter((c) => c.method !== 'GET' && c.path.endsWith(suffix))

describe('Done and Snooze', () => {
  test("Done marks the reminder done, shows the DONE stamp with today's date and an Undo that has focus", async () => {
    const { api, user } = await open()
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
      (await screen.findByRole('region', { name: 'Due soon' })).querySelector('.c'),
    ).toHaveTextContent('1')
  })

  test('Snooze snoozes for a week and stamps SNOOZED with the new date', async () => {
    const { api, user } = await open()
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
    await user.click(screen.getByRole('button', { name: 'Snooze: Renew licence' }))
    await pass()
    expect(posts(api, '/k3/snooze')).toHaveLength(1)
    expect(ticket('Renew licence').querySelector('.stamp')).toHaveTextContent('SNOOZED')
  })
})

describe('Undo and the closing of the space', () => {
  test('Undo within four seconds restores the reminder and the ticket', async () => {
    const { api, user } = await open()
    const due = screen.getByRole('region', { name: 'Due soon' })
    await user.click(screen.getByRole('button', { name: 'Done: Renew passport' }))
    await pass(3000)
    await user.click(screen.getByRole('button', { name: 'Undo: Renew passport' }))
    await pass()
    expect(posts(api, '/k2/state').map((c) => c.method)).toEqual(['DELETE'])
    const back = within(due).getByRole('button', { name: 'Done: Renew passport' })
    expect(back).toBeVisible()
    expect(back).toHaveFocus() // the ticket's first button
    expect(due.querySelector('.c')).toHaveTextContent('2')
    await pass(6000) // the old timer was cancelled: nothing closes
    expect(within(due).getByRole('button', { name: 'Done: Renew passport' })).toBeVisible()
  })

  test('after four seconds the space closes and the column count drops', async () => {
    await open()
    const due = screen.getByRole('region', { name: 'Due soon' })
    await userEvent
      .setup({ advanceTimers: vi.advanceTimersByTime })
      .click(screen.getByRole('button', { name: 'Done: Renew passport' }))
    await pass()
    expect(due.querySelector('.c')).toHaveTextContent('1')
    await pass(3900)
    const li = ticket('Renew passport')
    expect(li).not.toHaveAttribute('data-closing')
    await pass(100)
    expect(li).toHaveAttribute('data-closing')
    // The keyboard goes on to the next ticket in the column.
    expect(within(due).getByRole('button', { name: 'Done: Renew vehicle insurance' })).toHaveFocus()
    await pass(300)
    expect(li).not.toBeInTheDocument()
    expect(due.querySelector('.c')).toHaveTextContent('1')
    expect(within(due).getAllByRole('listitem')).toHaveLength(1)
  })

  test('when the last ticket of a column closes, the keyboard goes to the column heading', async () => {
    const { user } = await open()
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
    await user.click(screen.getByRole('button', { name: 'Done: Renew passport' }))
    const elsewhere = screen.getByRole('link', { name: 'Unlock' })
    await pass()
    elsewhere.focus()
    await pass(4500)
    expect(elsewhere).toHaveFocus()
  })
})

describe('Needs your answer does not swipe', () => {
  test('a needs-your-answer ticket does not swipe; Answer opens that item in Inbox', async () => {
    const { api, user } = await open()
    const li = screen.getByRole('link', { name: 'Unlock' }).closest('li')!
    const card = li.querySelector('.tk')!
    fireEvent.pointerDown(card, { pointerId: 1, button: 0, clientX: 100 })
    fireEvent.pointerMove(card, { pointerId: 1, clientX: 320 })
    fireEvent.pointerUp(card, { pointerId: 1, clientX: 320 })
    await pass()
    expect(card).not.toHaveAttribute('data-drag')
    expect(li.querySelector('.left')).toBeNull()
    expect(writes(api)).toEqual([])
    expect(li.querySelector('.under')).toBeNull()
    await user.click(screen.getByRole('link', { name: 'Unlock' }))
    expect(window.location.pathname).toBe('/inbox')
  })
})

describe('Not needed', () => {
  test("Not needed takes the paper off that person's checklist, with Undo", async () => {
    const { api, user } = await open()
    await user.click(screen.getByRole('button', { name: 'Not needed: PAN card' }))
    await pass()
    const put = writes(api).filter((c) => c.method === 'PUT')
    expect(put).toHaveLength(1)
    expect(put[0]?.body).toEqual({ checklist: { p1: ['passport'], p2: ['aadhaar'] } })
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
    const card = screen.getByRole('button', { name: 'Not needed: PAN card' }).closest('.tk')!
    fireEvent.pointerDown(card, { pointerId: 1, button: 0, clientX: 300 })
    fireEvent.pointerMove(card, { pointerId: 1, clientX: 100 })
    fireEvent.pointerUp(card, { pointerId: 1, clientX: 100 })
    await pass()
    expect(writes(api)).toEqual([])
  })
})

describe('swipe', () => {
  const drag = (card: Element, from: number, to: number) => {
    fireEvent.pointerDown(card, { pointerId: 1, button: 0, clientX: from })
    fireEvent.pointerMove(card, { pointerId: 1, clientX: to })
    fireEvent.pointerUp(card, { pointerId: 1, clientX: to })
  }
  const cardOf = (name: string) => screen.getByRole('button', { name }).closest('.tk')!

  test('a swipe past 110 px acts; a shorter one springs back', async () => {
    const { api } = await open()
    const card = cardOf('Done: Renew passport')
    drag(card, 100, 190) // 90 px to the right
    await pass()
    expect(writes(api)).toEqual([])
    expect(card).not.toHaveAttribute('data-fling')
    expect(card).not.toHaveAttribute('data-drag')
    expect((card as HTMLElement).style.getPropertyValue('--dx')).toBe('')
    drag(card, 100, 230) // 130 px to the right: Done
    await pass()
    expect(posts(api, '/k2/done')).toHaveLength(1)
    expect(ticket('Renew passport').querySelector('.stamp')).toHaveTextContent('DONE')
    // To the left is Snooze.
    drag(cardOf('Snooze: Renew vehicle insurance'), 300, 150)
    await pass()
    expect(posts(api, '/k1/snooze')).toHaveLength(1)
  })

  test('an expired reminder swipes left to snooze and not right, so the keyboard has all it has', async () => {
    const { api } = await open()
    const card = cardOf('Snooze: Renew licence')
    drag(card, 100, 260)
    await pass()
    expect(writes(api)).toEqual([])
    drag(card, 300, 150)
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
    const card = cardOf('Done: Renew passport')
    drag(card, 100, 260)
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

describe('when it goes wrong', () => {
  test('a failed action puts the ticket back and says what went wrong next to that ticket, not above the board', async () => {
    const { user } = await open({
      extra: (call) =>
        call.path === '/v1/reminders/k2/done'
          ? { status: 500, body: { detail: 'The reminder could not be saved.' } }
          : undefined,
    })
    const done = screen.getByRole('button', { name: 'Done: Renew passport' })
    await user.click(done)
    await pass()
    const li = ticket('Renew passport')
    expect(within(li).getByRole('alert')).toHaveTextContent('The reminder could not be saved.')
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(li.querySelector('.left')).toBeNull()
    expect(done).toBeVisible()
    expect(done).not.toHaveAttribute('aria-disabled')
    expect(screen.getByRole('region', { name: 'Due soon' }).querySelector('.c')).toHaveTextContent(
      '2',
    )
    // Trying again clears it.
    await user.click(done)
    await pass()
    expect(within(li).getAllByRole('alert')).toHaveLength(1)
  })

  test('a failed Undo keeps the line, says why beside it, and gives time to try again', async () => {
    let fail = true
    const { user } = await open({
      extra: (call) =>
        call.method === 'DELETE' && fail
          ? { status: 500, body: { detail: 'Undo did not go through.' } }
          : undefined,
    })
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
