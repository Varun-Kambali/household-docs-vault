import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { activityDay, activityDays, activityEntry, stubApi } from '../test/api.ts'
import { Activity } from './Activity.tsx'

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.setSystemTime(new Date('2026-12-09T10:00:00+05:30'))
})

afterEach(() => {
  vi.useRealTimers()
  window.history.replaceState(null, '', '/')
})

describe('Activity', () => {
  const heardLine = (over = {}) =>
    activityEntry({
      id: 11,
      time: '2026-12-09T09:05:00+05:30',
      step: 'heard',
      outcome: 'heard',
      detail: 'Listened to Visit recording',
      actions: [],
      document_id: null,
      ...over,
    })

  async function rowsFor(entries: ReturnType<typeof activityEntry>[]) {
    stubApi((call) => {
      if (call.path.startsWith('/v1/activity/days'))
        return { body: activityDays([activityDay({ day: '2026-12-09' })]) }
      if (call.path === '/v1/activity?day=2026-12-09') return { body: entries }
      return undefined
    })
    render(<Activity version={0} onChanged={vi.fn<() => void>()} onShow={vi.fn<() => void>()} />)
    const list = await screen.findByRole('list', { name: /Papers on Today/ })
    return within(list).getAllByRole('listitem')
  }

  test('a hearing is said on the paper row, which keeps its Filed mark and buttons', async () => {
    const rows = await rowsFor([heardLine(), activityEntry({ time: '2026-12-09T09:00:00+05:30' })])
    expect(rows).toHaveLength(1)
    const row = within(rows[0]!)
    expect(row.getByText('Filed')).toBeInTheDocument()
    expect(row.getByText('Listened to Visit recording')).toBeInTheDocument()
    expect(row.getByRole('link', { name: 'Open' })).toBeInTheDocument()
    expect(row.getByRole('button', { name: 'Undo' })).toBeInTheDocument()
    expect(row.getByRole('button', { name: '1 earlier step' })).toBeInTheDocument()
  })

  test.each([
    ['heard', 'Heard'],
    ['no_visit', 'Heard'],
    ['not_heard', 'Not heard'],
  ])('a hearing on a later day (%s) reads %s, with nothing to press', async (outcome, label) => {
    const rows = await rowsFor([heardLine({ outcome })])
    const row = within(rows[0]!)
    expect(row.getByText(label)).toBeInTheDocument()
    expect(row.queryByRole('button')).not.toBeInTheDocument()
  })

  test('renders the day button text, counts, today open and others closed, and point states', async () => {
    const today = activityDay({ day: '2026-12-09', papers: 12, needs_you: 3, problems: 1 })
    const yesterday = activityDay({ day: '2026-12-08', papers: 1, needs_you: 1, problems: 0 })
    const older = activityDay({ day: '2026-12-07', papers: 4, needs_you: 0, problems: 0 })

    const { calls } = stubApi((call) => {
      if (call.path.startsWith('/v1/activity/days'))
        return { body: activityDays([today, yesterday, older], false) }
      if (call.path === '/v1/activity?day=2026-12-09')
        return { body: [activityEntry({ time: '2026-12-09T09:00:00+05:30' })] }
      if (call.path === '/v1/activity?day=2026-12-08')
        return {
          body: [
            activityEntry({
              id: 22,
              item_id: 20,
              step: 'needs_a_look',
              detail: 'Whose document is this?',
              file: 'Needs a look/rx.pdf',
              actions: ['open', 'answer'],
              document_id: null,
              time: '2026-12-08T14:00:00+05:30',
            }),
          ],
        }
      return undefined
    })

    const user = userEvent.setup()
    render(<Activity version={0} onChanged={vi.fn<() => void>()} onShow={vi.fn<() => void>()} />)

    const todayBtn = await screen.findByRole('button', { name: /Today/ })
    const yesterdayBtn = screen.getByRole('button', { name: /Yesterday/ })
    const olderBtn = screen.getByRole('button', { name: /Mon, 7 Dec/ })

    expect(todayBtn).toHaveAttribute('aria-expanded', 'true')
    expect(todayBtn).toHaveTextContent('Today')
    expect(todayBtn).toHaveTextContent('12 papers')
    expect(todayBtn).toHaveTextContent('3 need you')
    expect(todayBtn).toHaveTextContent('1 problem')

    expect(yesterdayBtn).toHaveAttribute('aria-expanded', 'false')
    expect(yesterdayBtn).toHaveTextContent('1 paper')
    expect(yesterdayBtn).toHaveTextContent('1 needs you')
    expect(yesterdayBtn).not.toHaveTextContent(/problem/)

    expect(olderBtn).toHaveAttribute('aria-expanded', 'false')
    expect(olderBtn).toHaveTextContent('4 papers')
    expect(olderBtn).not.toHaveTextContent(/need you/)
    expect(olderBtn).not.toHaveTextContent(/problem/)

    // Point states: problem wins over needs_you on today; answer on yesterday; settled on older.
    expect(document.querySelector('[data-day="2026-12-09"] .timeline-point')).toHaveAttribute(
      'data-state',
      'problem',
    )
    expect(document.querySelector('[data-day="2026-12-08"] .timeline-point')).toHaveAttribute(
      'data-state',
      'answer',
    )
    expect(document.querySelector('[data-day="2026-12-07"] .timeline-point')).toHaveAttribute(
      'data-state',
      'settled',
    )

    // Only today fetched on initial load.
    expect(await screen.findByText('Filed as Prescription')).toBeInTheDocument()
    expect(screen.queryByText('Whose document is this?')).not.toBeInTheDocument()
    expect(calls.filter((c) => c.path.startsWith('/v1/activity?day='))).toHaveLength(1)

    // Opening Yesterday fetches its entries once and keeps focus on the button.
    yesterdayBtn.focus()
    await user.keyboard('{Enter}')
    expect(yesterdayBtn).toHaveFocus()
    expect(yesterdayBtn).toHaveAttribute('aria-expanded', 'true')
    expect(await screen.findByText('Whose document is this?')).toBeInTheDocument()

    // Space toggles closed and open without re-fetching.
    await user.keyboard(' ')
    expect(yesterdayBtn).toHaveAttribute('aria-expanded', 'false')
    await user.keyboard(' ')
    expect(yesterdayBtn).toHaveAttribute('aria-expanded', 'true')
    expect(calls.filter((c) => c.path === '/v1/activity?day=2026-12-08')).toHaveLength(1)
  })

  test('groups one row per paper, keeps standalone events separate, shows needs-you sentence and actions column', async () => {
    const entries = [
      activityEntry({
        id: 5,
        item_id: 7,
        step: 'filed',
        detail: 'Filed as Prescription',
        file: 'Kavita Rao/Health/rx.pdf',
        actions: ['open', 'undo'],
        document_id: 'doc-a',
        time: '2026-12-09T09:10:00+05:30',
      }),
      activityEntry({
        id: 4,
        item_id: 8,
        step: 'needs_a_look',
        detail: 'Whose document is this?',
        file: 'Needs a look/unknown.pdf',
        actions: ['open', 'undo', 'answer'],
        document_id: null,
        time: '2026-12-09T09:05:00+05:30',
      }),
      activityEntry({
        id: 3,
        item_id: 7,
        step: 'read',
        detail: 'Read as Prescription',
        file: 'Inbox/rx.pdf',
        actions: [],
        document_id: null,
        time: '2026-12-09T09:02:00+05:30',
      }),
      activityEntry({
        id: 2,
        item_id: null,
        step: 'waiting',
        detail: 'What we have pages paused while drive is away',
        file: null,
        actions: [],
        document_id: null,
        time: '2026-12-09T09:01:00+05:30',
      }),
      activityEntry({
        id: 1,
        item_id: 9,
        step: 'error',
        detail: 'Held after an error: OSError',
        file: 'Inbox/bad.pdf',
        actions: ['retry'],
        document_id: null,
        time: '2026-12-09T09:00:00+05:30',
      }),
    ]

    const { calls } = stubApi((call) => {
      if (call.path.startsWith('/v1/activity/days'))
        return { body: activityDays([activityDay({ day: '2026-12-09', papers: 3, events: 5 })]) }
      if (call.path === '/v1/activity?day=2026-12-09') return { body: entries }
      if (call.method === 'POST') return { body: { id: 7, state: 'queued' } }
      return undefined
    })

    const onChanged = vi.fn<() => void>()
    const onShow = vi.fn<(id: number) => void>()
    const user = userEvent.setup()
    render(<Activity version={0} onChanged={onChanged} onShow={onShow} />)

    const papersList = await screen.findByRole('list', { name: /Papers on Today/ })
    const rows = within(papersList).getAllByRole('listitem')
    // 3 papers (7, 8, 9) + 1 standalone event (item_id null) = 4 rows; item 7's earlier step is collapsed.
    expect(rows).toHaveLength(4)

    // Row 0: item 7 (Filed, Open b s + Undo b s, 1 earlier step toggle)
    expect(within(rows[0]!).getByText('Filed')).toBeInTheDocument()
    expect(within(rows[0]!).getByText('Filed as Prescription')).toBeInTheDocument()
    expect(within(rows[0]!).getByText('Kavita Rao/Health/rx.pdf')).toBeInTheDocument()
    const openLink = within(rows[0]!).getByRole('link', { name: 'Open' })
    expect(openLink).toHaveClass('b', 's')
    expect(openLink).toHaveAttribute('href', '/doc/doc-a')
    const undoBtn = within(rows[0]!).getByRole('button', { name: 'Undo' })
    expect(undoBtn).toHaveClass('b', 's')
    expect(rows[0]!.querySelector('.activity-actions')).not.toBeNull()

    // Earlier step is closed by default, opens on click, shows time and sentence.
    expect(within(rows[0]!).queryByText('Read as Prescription')).not.toBeInTheDocument()
    const earlierBtn = within(rows[0]!).getByRole('button', { name: '1 earlier step' })
    expect(earlierBtn).toHaveAttribute('aria-expanded', 'false')
    await user.click(earlierBtn)
    expect(earlierBtn).toHaveAttribute('aria-expanded', 'true')
    expect(within(rows[0]!).getByText('Read as Prescription')).toBeInTheDocument()

    // Row 1: item 8 (Needs you, stored question shown, Open b s, Answer b p, no Undo since not filed)
    expect(within(rows[1]!).getByText('Needs you')).toBeInTheDocument()
    expect(within(rows[1]!).getByText('Whose document is this?')).toBeInTheDocument()
    expect(within(rows[1]!).getByRole('button', { name: 'Open' })).toHaveClass('b', 's')
    expect(within(rows[1]!).getByRole('button', { name: 'Answer' })).toHaveClass('b', 'p')
    expect(within(rows[1]!).queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
    await user.click(within(rows[1]!).getByRole('button', { name: 'Answer' }))
    expect(onShow).toHaveBeenCalledWith(8)

    // Row 3: item 9 (Problem, Retry b s)
    expect(within(rows[3]!).getByText('Problem')).toBeInTheDocument()
    const retryBtn = within(rows[3]!).getByRole('button', { name: 'Retry' })
    expect(retryBtn).toHaveClass('b', 's')
    await user.click(retryBtn)
    expect(calls.some((c) => c.method === 'POST' && c.path === '/v1/items/9/retry')).toBe(true)
    expect(onChanged).toHaveBeenCalled()
  })

  test('shows N earlier steps when a paper has multiple earlier steps', async () => {
    const entries = [
      activityEntry({ id: 3, item_id: 7, step: 'filed', detail: 'Filed as Prescription' }),
      activityEntry({
        id: 2,
        item_id: 7,
        step: 'read',
        detail: 'Read as Prescription',
        actions: [],
      }),
      activityEntry({
        id: 1,
        item_id: 7,
        step: 'noticed',
        detail: 'Found rx.pdf in Inbox',
        actions: [],
      }),
    ]
    stubApi((call) => {
      if (call.path.startsWith('/v1/activity/days'))
        return { body: activityDays([activityDay({ day: '2026-12-09' })]) }
      if (call.path === '/v1/activity?day=2026-12-09') return { body: entries }
      return undefined
    })

    const user = userEvent.setup()
    render(<Activity version={0} onChanged={vi.fn<() => void>()} onShow={vi.fn<() => void>()} />)
    const toggle = await screen.findByRole('button', { name: '2 earlier steps' })
    await user.click(toggle)
    expect(screen.getByText('Read as Prescription')).toBeInTheDocument()
    expect(screen.getByText('Found rx.pdf in Inbox')).toBeInTheDocument()
  })

  test('a day on which only a phone said whose it is does not count papers', async () => {
    stubApi((call) => {
      if (call.path.startsWith('/v1/activity/days'))
        return { body: activityDays([activityDay({ day: '2026-12-09', papers: 0, events: 1 })]) }
      if (call.path === '/v1/activity?day=2026-12-09')
        return {
          body: [
            activityEntry({
              item_id: null,
              step: 'phone',
              detail: "Android phone is now Kavita Rao's phone.",
              time: '2026-12-09T09:00:00+05:30',
            }),
          ],
        }
      return undefined
    })
    render(<Activity version={0} onChanged={vi.fn<() => void>()} onShow={vi.fn<() => void>()} />)
    const today = await screen.findByRole('button', { name: /Today/ })
    expect(await screen.findByText("Android phone is now Kavita Rao's phone.")).toBeVisible()
    expect(today).not.toHaveTextContent('0 papers')
  })

  test('Show older days pages older days and hides when more is false', async () => {
    const d1 = activityDay({ day: '2026-12-09' })
    const d2 = activityDay({ day: '2026-12-07' })
    const { calls } = stubApi((call) => {
      if (call.path === '/v1/activity/days?limit=30') return { body: activityDays([d1], true) }
      if (call.path === '/v1/activity/days?before=2026-12-09&limit=30')
        return { body: activityDays([d2], false) }
      if (call.path.startsWith('/v1/activity?day=')) return { body: [activityEntry()] }
      return undefined
    })

    const user = userEvent.setup()
    render(<Activity version={0} onChanged={vi.fn<() => void>()} onShow={vi.fn<() => void>()} />)
    const showOlder = await screen.findByRole('button', { name: 'Show older days' })
    await user.click(showOlder)
    expect(calls.some((c) => c.path === '/v1/activity/days?before=2026-12-09&limit=30')).toBe(true)
    expect(await screen.findByRole('button', { name: /Mon, 7 Dec/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Show older days' })).not.toBeInTheDocument()
  })

  test('shows an API refusal as an alert and handles loading/error inside a day', async () => {
    stubApi((call) => {
      if (call.path.startsWith('/v1/activity/days'))
        return {
          body: activityDays([
            activityDay({ day: '2026-12-09' }),
            activityDay({ day: '2026-12-08' }),
          ]),
        }
      if (call.path === '/v1/activity?day=2026-12-09') return { body: [activityEntry()] }
      if (call.path === '/v1/activity?day=2026-12-08')
        return { status: 500, body: { detail: 'Day entries could not be read.' } }
      return {
        status: 409,
        body: { detail: 'A file with that name is already in Inbox.' },
      }
    })

    const user = userEvent.setup()
    render(<Activity version={0} onChanged={vi.fn<() => void>()} onShow={vi.fn<() => void>()} />)
    await user.click(await screen.findByRole('button', { name: 'Undo' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('already in Inbox')

    await user.click(screen.getByRole('button', { name: /Yesterday/ }))
    expect(await screen.findByText('Day entries could not be read.')).toBeInTheDocument()
  })

  test('says so when nothing has happened yet, and reads again when version changes', async () => {
    const { calls } = stubApi((call) =>
      call.path.startsWith('/v1/activity/days') ? { body: activityDays([], false) } : undefined,
    )
    const { rerender } = render(
      <Activity version={0} onChanged={vi.fn<() => void>()} onShow={vi.fn<() => void>()} />,
    )
    expect(await screen.findByText('Nothing has happened yet.')).toBeInTheDocument()
    rerender(<Activity version={1} onChanged={vi.fn<() => void>()} onShow={vi.fn<() => void>()} />)
    await screen.findByText('Nothing has happened yet.')
    expect(calls.filter((c) => c.path.startsWith('/v1/activity/days'))).toHaveLength(2)
  })

  test('orders paper rows and steps by time newest first even when entry ids disagree', async () => {
    const entries = [
      // Higher id (20) but earlier time (5:48) for paper B.
      activityEntry({
        id: 20,
        item_id: 2,
        step: 'filed',
        detail: 'Older paper at 5:48',
        time: '2026-12-09T05:48:00+05:30',
      }),
      // Higher id (15) but earlier step (5:30) for paper A.
      activityEntry({
        id: 15,
        item_id: 1,
        step: 'read',
        detail: 'Read earlier at 5:30',
        actions: [],
        document_id: null,
        time: '2026-12-09T05:30:00+05:30',
      }),
      // Lower id (10) but newest time (6:41) for paper A.
      activityEntry({
        id: 10,
        item_id: 1,
        step: 'filed',
        detail: 'Newer paper at 6:41',
        time: '2026-12-09T06:41:00+05:30',
      }),
    ]
    stubApi((call) => {
      if (call.path.startsWith('/v1/activity/days'))
        return { body: activityDays([activityDay({ day: '2026-12-09', papers: 2, events: 3 })]) }
      if (call.path === '/v1/activity?day=2026-12-09') return { body: entries }
      return undefined
    })

    const user = userEvent.setup()
    render(<Activity version={0} onChanged={vi.fn<() => void>()} onShow={vi.fn<() => void>()} />)
    const papersList = await screen.findByRole('list', { name: /Papers on Today/ })
    const rows = within(papersList).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(within(rows[0]!).getByText('Newer paper at 6:41')).toBeInTheDocument()
    expect(within(rows[1]!).getByText('Older paper at 5:48')).toBeInTheDocument()

    await user.click(within(rows[0]!).getByRole('button', { name: '1 earlier step' }))
    expect(within(rows[0]!).getByText('Read earlier at 5:30')).toBeInTheDocument()
  })

  test('activity steps are tags and Open, Answer and Undo are buttons of one height', async () => {
    const entries = [
      activityEntry({ id: 2, item_id: 7, step: 'filed', actions: ['open', 'undo'] }),
      activityEntry({
        id: 1,
        item_id: 8,
        step: 'needs_a_look',
        actions: ['open', 'answer'],
        document_id: null,
      }),
    ]
    stubApi((call) => {
      if (call.path.startsWith('/v1/activity/days'))
        return { body: activityDays([activityDay({ day: '2026-12-09' })]) }
      if (call.path === '/v1/activity?day=2026-12-09') return { body: entries }
      return undefined
    })
    render(<Activity version={0} onChanged={vi.fn<() => void>()} onShow={vi.fn<() => void>()} />)
    const filedTag = (await screen.findByText('Filed')).closest('.tag')
    expect(filedTag).toHaveAttribute('data-status', 'done')
    const needsTag = screen.getByText('Needs you').closest('.tag')
    expect(needsTag).toHaveAttribute('data-status', 'answer')
    expect(screen.getByRole('link', { name: 'Open' })).toHaveClass('b', 's')
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveClass('b', 's')
    expect(screen.getByRole('button', { name: 'Answer' })).toHaveClass('b', 'p')
  })

  test('an undone paper can be thrown away after a confirm, and has nothing to answer', async () => {
    const held = activityEntry({
      id: 1,
      item_id: 9,
      step: 'undone',
      detail: 'Moved back to Inbox',
      file: 'Inbox/rx.pdf',
      actions: ['retry', 'discard'],
      document_id: null,
      time: '2026-12-09T09:00:00+05:30',
    })
    const { calls } = stubApi((call) => {
      if (call.path.startsWith('/v1/activity/days'))
        return { body: activityDays([activityDay({ day: '2026-12-09' })]) }
      if (call.path === '/v1/activity?day=2026-12-09') return { body: [held] }
      if (call.method === 'POST') return { body: { id: 9, state: 'discarded' } }
      return undefined
    })
    const onChanged = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<Activity version={0} onChanged={onChanged} onShow={vi.fn<() => void>()} />)
    const discard = await screen.findByRole('button', { name: 'Discard' })
    expect(screen.queryByRole('button', { name: 'Answer' })).not.toBeInTheDocument()

    await user.click(discard)
    expect(screen.getByRole('group', { name: 'Discard this paper?' })).toHaveTextContent(
      /Drive keeps it in its trash for 30 days/,
    )
    await user.click(screen.getByRole('button', { name: 'Keep it' }))
    expect(screen.getByRole('button', { name: 'Discard' })).toHaveFocus()
    expect(calls.some((c) => c.method === 'POST')).toBe(false)

    await user.click(screen.getByRole('button', { name: 'Discard' }))
    await user.click(screen.getByRole('button', { name: 'Yes, discard it' }))
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({
      path: '/v1/needs-a-look/9/answer',
      body: { kind: 'discard', value: 'discard', confirm: true },
    })
    expect(onChanged).toHaveBeenCalled()
    // What was tapped is gone, so the focus stays on the paper it was about.
    expect(screen.getByText('Moved back to Inbox').closest('.activity-detail')).toHaveFocus()
  })

  test('a waiting paper is thrown away from its question, not from its row', async () => {
    const asked = activityEntry({
      id: 1,
      item_id: 9,
      step: 'needs_a_look',
      detail: 'Whose is it?',
      actions: ['open', 'undo', 'answer', 'discard'],
      document_id: null,
      time: '2026-12-09T09:00:00+05:30',
    })
    stubApi((call) => {
      if (call.path.startsWith('/v1/activity/days'))
        return { body: activityDays([activityDay({ day: '2026-12-09' })]) }
      if (call.path === '/v1/activity?day=2026-12-09') return { body: [asked] }
      return undefined
    })
    render(<Activity version={0} onChanged={vi.fn<() => void>()} onShow={vi.fn<() => void>()} />)
    expect(await screen.findByRole('button', { name: 'Answer' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Discard' })).not.toBeInTheDocument()
  })

  test('what came of Undo is said in the row that was tapped (blind-6, blind-7)', async () => {
    const answers = [
      { status: 409, body: { detail: 'Unlock the secrets file first.' } },
      { body: { id: 7, state: 'held' } },
    ]
    const old = activityEntry({ id: 2, item_id: 7, step: 'filed', actions: ['undo'] })
    let actions = ['undo']
    stubApi((call) => {
      if (call.path.startsWith('/v1/activity/days'))
        return {
          body: activityDays([
            activityDay({ day: '2026-12-09' }),
            activityDay({ day: '2026-12-08' }),
          ]),
        }
      if (call.path === '/v1/activity?day=2026-12-09')
        return { body: [activityEntry({ id: 9, item_id: 9, step: 'filed', actions: [] })] }
      if (call.path === '/v1/activity?day=2026-12-08') return { body: [{ ...old, actions }] }
      if (call.method === 'POST') return answers.shift()
      return undefined
    })
    const user = userEvent.setup()
    const shown = (version: number) => (
      <Activity
        version={version}
        onChanged={vi.fn<() => void>()}
        onShow={vi.fn<(id: number) => void>()}
      />
    )
    const { rerender } = render(shown(0))
    await user.click(await screen.findByRole('button', { name: /Yesterday/ }))
    const undo = await screen.findByRole('button', { name: 'Undo' })
    const row = undo.closest<HTMLElement>('li')!
    await user.click(undo)
    expect(await within(row).findByRole('alert')).toHaveTextContent(
      'Unlock the secrets file first.',
    )
    expect(screen.getAllByRole('alert')).toHaveLength(1)

    await user.click(within(row).getByRole('button', { name: 'Undo' }))
    actions = []
    rerender(shown(1))
    expect(
      await within(row).findByText('Undone. It is back in the Inbox: see the newest day above.'),
    ).toBeInTheDocument()
    expect(within(row).queryByRole('alert')).toBeNull()
    expect(within(row).queryByRole('button', { name: 'Undo' })).toBeNull()
  })

  test('a filing that was undone on a later day no longer wears the green Filed', async () => {
    stubApi((call) => {
      if (call.path.startsWith('/v1/activity/days'))
        return { body: activityDays([activityDay({ day: '2026-12-09' })]) }
      if (call.path === '/v1/activity?day=2026-12-09')
        return {
          body: [
            activityEntry({ id: 2, item_id: 7, step: 'filed', actions: [], undone_later: true }),
            activityEntry({ id: 1, item_id: 9, step: 'filed', undone_later: false }),
          ],
        }
      return undefined
    })
    render(<Activity version={0} onChanged={vi.fn<() => void>()} onShow={vi.fn<() => void>()} />)
    const tag = await screen.findByText('Filed, then undone')
    expect(tag).toHaveAttribute('data-status', 'missing')
    expect(screen.getByText('Filed')).toHaveAttribute('data-status', 'done')
  })

  test('an undone paper is filed again with a button that says so, a failed one is tried again', async () => {
    stubApi((call) => {
      if (call.path.startsWith('/v1/activity/days'))
        return { body: activityDays([activityDay({ day: '2026-12-09' })]) }
      if (call.path === '/v1/activity?day=2026-12-09')
        return {
          body: [
            activityEntry({
              id: 2,
              item_id: 7,
              step: 'undone',
              document_id: null,
              actions: ['retry', 'discard'],
            }),
            activityEntry({
              id: 1,
              item_id: 9,
              step: 'error',
              document_id: null,
              actions: ['retry'],
            }),
          ],
        }
      return undefined
    })
    render(<Activity version={0} onChanged={vi.fn<() => void>()} onShow={vi.fn<() => void>()} />)
    const again = await screen.findByRole('button', { name: 'File it again' })
    expect(again.closest('li')).toContainElement(screen.getByRole('button', { name: 'Discard' }))
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })

  test('Undo and Retry ignore a second tap while running and mark aria-disabled', async () => {
    let undoPosts = 0
    let retryPosts = 0
    let releaseUndo!: (reply: { body: unknown }) => void
    let releaseRetry!: (reply: { body: unknown }) => void
    const entries = [
      activityEntry({ id: 2, item_id: 7, step: 'filed', actions: ['undo'] }),
      activityEntry({
        id: 1,
        item_id: 9,
        step: 'error',
        detail: 'Held after an error',
        actions: ['retry'],
        document_id: null,
      }),
    ]
    stubApi((call) => {
      if (call.path.startsWith('/v1/activity/days'))
        return { body: activityDays([activityDay({ day: '2026-12-09' })]) }
      if (call.path === '/v1/activity?day=2026-12-09') return { body: entries }
      if (call.method === 'POST' && call.path.endsWith('/undo')) {
        undoPosts += 1
        return new Promise((resolve) => {
          releaseUndo = resolve
        })
      }
      if (call.method === 'POST' && call.path.endsWith('/retry')) {
        retryPosts += 1
        return new Promise((resolve) => {
          releaseRetry = resolve
        })
      }
      return undefined
    })

    const user = userEvent.setup()
    render(<Activity version={0} onChanged={vi.fn<() => void>()} onShow={vi.fn<() => void>()} />)
    const undoBtn = await screen.findByRole('button', { name: 'Undo' })
    const retryBtn = screen.getByRole('button', { name: 'Retry' })

    await user.dblClick(undoBtn)
    expect(undoBtn).toHaveAttribute('aria-disabled', 'true')
    expect(undoPosts).toBe(1)
    releaseUndo({ body: { id: 7, state: 'queued' } })

    await user.dblClick(retryBtn)
    expect(retryBtn).toHaveAttribute('aria-disabled', 'true')
    expect(retryPosts).toBe(1)
    releaseRetry({ body: { id: 9, state: 'queued' } })
  })
})
