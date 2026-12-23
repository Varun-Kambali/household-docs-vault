// Someone else's paper on this phone, screen by screen: it opens and reads as before, and nothing
// that would change it is offered. The Mac says why in the paper's `locked`; it refuses the change
// as well (tests/unit/api/test_own_papers.py).
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'

import type { ActivityOut, ReminderOut } from '../api/types.ts'
import { ReminderRow } from '../coming/ReminderRow.tsx'
import { ReminderSheet } from '../coming/ReminderSheet.tsx'
import { buildBoard } from '../home/board.ts'
import { Ticket } from '../home/Ticket.tsx'
import { Activity } from '../inbox/Activity.tsx'
import { FilingNotice } from '../inbox/FilingNotice.tsx'
import { NeedsALook } from '../inbox/NeedsALook.tsx'
import { byWords, stepStatus } from '../inbox/steps.ts'
import {
  LINES,
  PEOPLE,
  activityDay,
  activityDays,
  activityEntry,
  document,
  reminder,
  stubApi,
  waitingItem,
  type Call,
} from '../test/api.ts'
import { App } from './App.tsx'

const WHY = "This is Kavita Rao's paper. Only Kavita Rao or the Mac can change it."
const nothing = () => undefined
const buttons = () => screen.queryAllByRole('button').map((b) => b.textContent)

beforeEach(() => window.history.replaceState(null, '', '/'))

describe('the paper’s own page', () => {
  function open(
    locked: string | null,
    removed = { status: 200, body: { id: 1, state: 'discarded' } },
  ) {
    window.history.replaceState(null, '', '/doc/doc-a')
    const api = stubApi((call: Call) => {
      if (call.path === '/v1/needs-a-look') return { body: [] }
      if (call.path === '/v1/people') return { body: PEOPLE }
      if (call.path.endsWith('/lines')) return { body: LINES }
      if (call.path === '/v1/documents/doc-a/notes')
        return { body: { paper: 'Steel cupboard', login: '' } }
      if (call.path === '/v1/documents/doc-a/remove') return removed
      if (call.path === '/v1/documents/doc-a') return { body: { ...document(), locked } }
      return undefined
    })
    render(<App />)
    return api
  }

  test('someone else’s: it says whose, the notes are text, and Download stays', async () => {
    open(WHY)
    expect(await screen.findByText(WHY)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remove this paper' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Change kind or person' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Download original' })).toBeInTheDocument()
    expect(await screen.findByText('Steel cupboard')).toBeInTheDocument()
    expect(screen.getByText('No note yet')).toBeInTheDocument()
    expect(screen.queryByLabelText('Where the paper is')).toBeNull()
  })

  test('their own: Remove asks, then the page says it is gone and where to go', async () => {
    const { calls } = open(null)
    await userEvent.click(await screen.findByRole('button', { name: 'Remove this paper' }))
    expect(screen.queryByText(WHY)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Yes, remove it' }))
    const title = await screen.findByRole('heading', { level: 1, name: 'Paper removed' })
    await waitFor(() => expect(title).toHaveFocus())
    expect(screen.getByText(/stays in Drive's trash for 30 days/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'See it in Activity' })).toHaveAttribute(
      'href',
      '/inbox',
    )
    expect(calls.filter((c) => c.path.endsWith('/remove'))).toHaveLength(1)
  })
})

describe('the Inbox', () => {
  const show = (items: Parameters<typeof NeedsALook>[0]['items']) => {
    stubApi(() => ({ body: {} }))
    render(<NeedsALook items={items} focus={null} onChanged={nothing} onAnswered={nothing} />)
  }

  test('someone else’s question can be read and passed over, not answered', async () => {
    show([waitingItem({ locked: WHY }), waitingItem({ id: 8, name: 'mine.pdf' })])
    expect(screen.getByRole('heading', { name: /Whose is it\?$/ })).toBeInTheDocument()
    expect(screen.getByText(WHY)).toBeInTheDocument()
    expect(screen.queryByRole('radio')).toBeNull()
    expect(buttons()).toEqual(['Next paper'])
    await userEvent.keyboard('{Enter}1')
    await userEvent.keyboard('s')
    expect(await screen.findByRole('radiogroup')).toBeInTheDocument()
  })

  test('one answer for several leaves out the ones that are not theirs', () => {
    show([waitingItem(), waitingItem({ id: 8, name: 'hers.pdf', locked: WHY })])
    expect(screen.queryByLabelText('hers.pdf')).toBeNull()
  })

  test('a paper filed as someone else’s has no Undo in the notice', async () => {
    const now = Date.now()
    const entry = activityEntry({ time: new Date(now + 1000).toISOString(), actions: ['open'] })
    stubApi(() => ({ body: [entry] }))
    render(
      <FilingNotice
        pending={[{ id: 7, name: 'x.pdf', at: now }]}
        version={0}
        onChanged={nothing}
        onDone={nothing}
      />,
    )
    expect(await screen.findByText(/^Filed in/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })
})

describe('Activity says who', () => {
  test('on the newest step and the earlier ones, and calls a removal Removed', async () => {
    const day = '2026-12-23'
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${day}T10:00:00+05:30`) })
    try {
      const at = (clock: string, over: Partial<ActivityOut>) =>
        activityEntry({ time: `${day}T${clock}:00+05:30`, ...over })
      stubApi((call) => {
        if (call.path.startsWith('/v1/activity/days'))
          return { body: activityDays([activityDay({ day })], false) }
        return {
          body: [
            at('09:30', {
              id: 3,
              step: 'discarded',
              outcome: 'removed',
              detail: "Removed the motor policy. Its file is in Drive's trash.",
              actions: [],
              by_name: 'Ravi Kumar Rao',
              by_device: 'Android phone',
            }),
            at('09:10', { id: 2, step: 'answered', detail: 'It is for Ravi', by_name: 'the Mac' }),
            at('09:00', { id: 1, step: 'read', detail: 'Read as a motor policy' }),
          ],
        }
      })
      render(<Activity version={0} onChanged={nothing} onShow={nothing} />)
      const row = (await screen.findByText(/^Removed the motor policy/)).closest('li')!
      expect(within(row).getByText('Removed')).toBeInTheDocument()
      expect(within(row).getByText('By Ravi Kumar Rao, Android phone')).toBeInTheDocument()
      await userEvent.click(within(row).getByRole('button', { name: '2 earlier steps' }))
      expect(within(row).getByText('By the Mac')).toBeInTheDocument()
      expect(within(row).getAllByText(/^By /)).toHaveLength(2) // Arca's own reading has no name
    } finally {
      vi.useRealTimers()
    }
  })

  test('the words, and the marks', () => {
    expect(byWords({ by_name: null, by_device: 'iPhone' })).toBe('From iPhone')
    expect(byWords({})).toBeNull()
    expect(stepStatus('discarded', false, 'removed').label).toBe('Removed')
    expect(stepStatus('discarded', false, 'ok').label).toBe('Discarded')
    expect(stepStatus('phone').label).toBe('Phone')
  })
})

describe('reminders', () => {
  const R: ReminderOut = reminder({ title: 'Renew motor policy', locked: WHY })

  test('Coming up offers the calendar and says whose it is, on any width', async () => {
    const onActions = vi.fn<(r: ReminderOut) => void>()
    const { unmount } = render(
      <ul>
        <ReminderRow
          r={R}
          today="2026-11-29"
          owners={[]}
          busy={false}
          onAct={nothing}
          onActions={onActions}
        />
      </ul>,
    )
    expect(buttons()).toEqual([''])
    await userEvent.click(screen.getByRole('button', { name: 'Actions: Renew motor policy' }))
    expect(onActions).toHaveBeenCalledWith(R)
    unmount()
    render(
      <ReminderSheet r={R} today="2026-11-29" busy={false} onAct={nothing} onClose={nothing} />,
    )
    expect(screen.getByText(WHY)).toBeInTheDocument()
    expect(buttons()).toEqual(['Close'])
    expect(screen.getByRole('link', { name: /Add to calendar/ })).toBeInTheDocument()
  })

  test('a ticket on Home says whose it is where Done and Snooze would be', () => {
    const board = buildBoard({
      needs: [waitingItem({ locked: WHY })],
      coming: { reminders: [{ ...R, due: '2026-12-02' }], count_due_now: 0, handled_documents: [] },
      summaries: new Map(),
      today: '2026-11-29',
    })
    for (const ticket of [board.due[0]!, board.answer[0]!]) {
      const { unmount, container } = render(
        <ul>
          <Ticket
            ticket={ticket}
            owners={[]}
            dim={false}
            line={undefined}
            busy={false}
            problem={undefined}
            flung={undefined}
            onAct={nothing}
            onLanded={nothing}
            onUndo={nothing}
          />
        </ul>,
      )
      container.querySelector('details')!.open = true
      expect(screen.getByText(WHY)).toBeInTheDocument()
      expect(buttons()).toEqual([])
      expect(container.querySelector('.under')).toBeNull() // and it does not swipe
      unmount()
    }
  })
})
