import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { ReminderOut } from '../api/types.ts'
import { loadStyles } from '../test/styles.ts'
import { PEOPLE, reminder, reminderSettings, stubApi, type Call } from '../test/api.ts'
import { ComingUpPage } from './ComingUpPage.tsx'

// Every test runs on Sunday 29 November 2026.
beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(2026, 10, 29, 10) }))
afterEach(() => {
  vi.useRealTimers()
  window.history.replaceState(null, '', '/')
})

const OVERDUE = reminder({
  key: 'doc-o:policy_renewal::2026-11-20',
  document_id: 'doc-o',
  due: '2026-11-20',
  title: 'Renew health policy, Care Health',
})
const NOW = reminder({
  key: 'doc-a:policy_renewal::2026-12-02',
  due: '2026-12-02',
  title: 'Renew vehicle insurance policy, Tata AIG',
})
const DEC = reminder({
  key: 'doc-p:passport_expiry::2026-12-20',
  document_id: 'doc-p',
  due: '2026-12-20',
  title: 'Renew passport',
  calendar_link: null,
})
const CUSTOM = reminder({
  key: 'doc-c:custom::2027-01-10:c3',
  rule: 'custom',
  document_id: 'doc-c',
  due: '2027-01-10',
  title: 'Check lease deed',
  custom: true,
  calendar_link: null,
})
const ALL = [CUSTOM, DEC, NOW, OVERDUE]

function show(
  reminders: ReminderOut[] = ALL,
  extra: (call: Call) => ReturnType<Parameters<typeof stubApi>[0]> = () => undefined,
  due = 1,
) {
  const onChanged = vi.fn<() => void>()
  const api = stubApi((call) => {
    const mine = extra(call)
    if (mine !== undefined) return mine
    if (call.path === '/v1/coming-up' && call.method === 'GET')
      return { body: { reminders, count_due_now: due } }
    if (call.path === '/v1/settings/reminders' && call.method === 'GET')
      return { body: reminderSettings() }
    if (call.path === '/v1/people') return { body: PEOPLE }
    if (call.method === 'POST' && call.path === '/v1/reminders') return { body: CUSTOM }
    if (call.method !== 'GET') return { status: 204 }
    return undefined
  })
  render(<ComingUpPage onChanged={onChanged} />)
  return { onChanged, ...api }
}

function rowOf(title: string): HTMLElement {
  const row = screen.getByRole('link', { name: title }).closest('li')
  if (row === null) throw new Error('no row')
  return row
}

const writes = (calls: Call[]) => calls.filter((c) => c.method !== 'GET')

describe('the list', () => {
  test('is grouped Overdue, This week, then a heading for each month, soonest first', async () => {
    show()
    await screen.findByRole('heading', { name: 'Overdue' })
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Overdue',
      'This week',
      'December',
      'January 2027',
    ])
    expect(
      screen.getAllByRole('link', { name: /^(Renew|Check)/ }).map((a) => a.textContent),
    ).toEqual([
      'Renew health policy, Care Health',
      'Renew vehicle insurance policy, Tata AIG',
      'Renew passport',
      'Check lease deed',
    ])
  })

  test('draws each status with the shared status line: an icon and its words', async () => {
    show()
    await screen.findByRole('heading', { name: 'Overdue' })
    const past = rowOf('Renew health policy, Care Health')
    expect(past.querySelector('.tag[data-status="expired"] [data-icon="circle-x"]')).not.toBeNull()
    expect(past).toHaveTextContent('Expired 9 days ago')
    const coming = rowOf('Renew passport')
    expect(coming.querySelector('.tag[data-status="due"] [data-icon="clock"]')).not.toBeNull()
    expect(coming).toHaveTextContent('Runs out in 21 days')
    // The ticket's stub is tinted by the same status the line says in words.
    expect(past).toHaveAttribute('data-status', 'expired')
    expect(coming).toHaveAttribute('data-status', 'running')
  })

  test('says what it covers, with a Change link', async () => {
    show()
    expect(await screen.findByText('4 in the next 60 days')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Change' })).toBeInTheDocument()
  })

  test('says both counts when only some of the reminders need you now', async () => {
    const later = (r: ReminderOut) => ({ ...r, fire: '2026-12-10' })
    show([OVERDUE, NOW, later(DEC), later(CUSTOM)])
    expect(await screen.findByText('4 in the next 60 days, 2 need you now')).toBeInTheDocument()
  })

  test('says "needs" for one, and leaves the second count out when it is nothing', async () => {
    const later = (r: ReminderOut) => ({ ...r, fire: '2026-12-10' })
    show([OVERDUE, later(DEC)])
    expect(await screen.findByText('2 in the next 60 days, 1 needs you now')).toBeInTheDocument()
    cleanup()
    show([later(DEC), later(CUSTOM)])
    expect(await screen.findByText('2 in the next 60 days')).toBeInTheDocument()
  })

  test('says it the same way for one', async () => {
    show([DEC])
    expect(await screen.findByText('1 in the next 60 days')).toBeInTheDocument()
  })

  test('groups with no rows are not shown', async () => {
    show([DEC])
    await screen.findByRole('heading', { name: 'December' })
    expect(screen.queryByRole('heading', { name: 'Overdue' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'This week' })).not.toBeInTheDocument()
  })

  test('a row has the date, the title as a link to the document, the people and the status', async () => {
    show()
    await screen.findByRole('link', { name: 'Renew passport' })
    const row = within(rowOf('Renew vehicle insurance policy, Tata AIG'))
    expect(row.getByText('2 Dec 2026')).toBeInTheDocument()
    expect(row.getByRole('link', { name: /Tata AIG/ })).toHaveAttribute('href', '/doc/doc-a')
    expect(await row.findByText('Kavita')).toBeInTheDocument()
    expect(row.getByText('Runs out in 3 days')).toBeInTheDocument()
    expect(
      within(rowOf('Renew health policy, Care Health')).getByText('Expired 9 days ago'),
    ).toBeInTheDocument()
    expect(within(rowOf('Check lease deed')).getByText('Due in 42 days')).toBeInTheDocument()
  })

  test('is empty with one sentence', async () => {
    show([])
    expect(
      await screen.findByText(
        'Nothing to deal with in the next 60 days. Add your own from the Remind me link on a list.',
      ),
    ).toBeInTheDocument()
  })

  test('marks a reminder you added, and only that one', async () => {
    show()
    await screen.findByRole('link', { name: 'Check lease deed' })
    expect(within(rowOf('Check lease deed')).getByText('Added by you')).toBeInTheDocument()
    expect(within(rowOf('Renew passport')).queryByText('Added by you')).not.toBeInTheDocument()
  })

  test('the actions are all outlined buttons and wrap', async () => {
    loadStyles()
    show()
    await screen.findByRole('link', { name: 'Check lease deed' })
    const row = rowOf('Renew passport')
    const actions = row.querySelector('.reminder-actions') as Element
    expect(getComputedStyle(actions).flexWrap).toBe('wrap')
    expect(within(row).getByRole('button', { name: /^Done:/ })).toHaveClass('b', 's')
    expect(within(row).getByRole('button', { name: /^Snooze:/ })).toHaveClass('b', 's')
  })

  test('the actions sit in fixed slots on a wide screen, so Done is under Done on every row', async () => {
    show()
    await screen.findByRole('link', { name: 'Check lease deed' })
    // Snooze is always the second slot's child, and Add to calendar the third, when present.
    for (const title of ['Renew passport', 'Check lease deed']) {
      const kids = [...rowOf(title).querySelector('.reminder-actions')!.children]
      expect(kids[0]!.textContent).toMatch(/^(Done|Remove)$/)
      expect(kids[1]).toHaveClass('snooze')
    }
  })

  test('each group is a sheet with its count', async () => {
    show()
    await screen.findByRole('heading', { name: 'Overdue' })
    const sheets = [...document.querySelectorAll('section.group.coming-group')]
    expect(sheets).toHaveLength(4)
    const overdue = sheets[0] as HTMLElement
    expect(overdue.querySelector('.group-head > .group-tile[data-status="expired"]')).not.toBeNull()
    expect(overdue.querySelector('.group-head > .group-count')).toHaveTextContent('1')
    expect(overdue.querySelector('.group-rows > ul.reminder-rows')).not.toBeNull()
    const month = sheets[2] as HTMLElement
    expect(month.querySelector('.group-tile[data-status="due"]')).not.toBeNull()
    expect(within(month).getByRole('heading', { name: 'December' })).toBeInTheDocument()
  })

  test('on the Mac no action in Coming up is a filled button', async () => {
    show()
    await screen.findByRole('link', { name: 'Check lease deed' })
    expect(document.querySelectorAll('.b.p')).toHaveLength(0)
  })

  test('Remove, on a reminder you added, is outlined: a row with no Done has no filled button', async () => {
    show()
    await screen.findByRole('link', { name: 'Check lease deed' })
    const remove = within(rowOf('Check lease deed')).getByRole('button', { name: /^Remove:/ })
    expect(remove).toHaveClass('b', 's')
    expect(remove).not.toHaveClass('p')
  })

  test('says what failed and offers Try again', async () => {
    let fail = true
    show(ALL, (call) =>
      fail && call.path === '/v1/coming-up'
        ? { status: 500, body: { detail: 'The reminders could not be read.' } }
        : undefined,
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('The reminders could not be read.')
    // The reminder times can still be changed while the list cannot be read.
    expect(screen.getByRole('button', { name: 'Change' })).toBeInTheDocument()
    fail = false
    await userEvent
      .setup({ advanceTimers: vi.advanceTimersByTime })
      .click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'Overdue' })).toBeInTheDocument()
  })

  test('says it is loading before the list comes', () => {
    show([], () => undefined)
    expect(screen.getByText('Loading reminders')).toBeInTheDocument()
  })
})

describe('on a phone', () => {
  test('Done from the phone sheet removes the reminder and offers Undo', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }))
    const { calls } = show()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: VEHICLE })
    await user.click(within(rowOf(VEHICLE)).getByRole('button', { name: `Actions: ${VEHICLE}` }))
    const sheet = await screen.findByRole('dialog', { name: VEHICLE })
    await user.click(within(sheet).getByRole('button', { name: 'Done' }))
    expect(writes(calls)[0]).toMatchObject({
      method: 'POST',
      path: `/v1/reminders/${encodeURIComponent(NOW.key)}/done`,
    })
    expect(await screen.findByText(`Marked done: ${VEHICLE}`)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: VEHICLE })).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument()
    vi.unstubAllGlobals()
  })
})

describe('on a phone, the one sheet', () => {
  const phone = () =>
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }))
  afterEach(() => vi.unstubAllGlobals())

  test('the Coming up page holds one sheet however many reminders it lists', async () => {
    phone()
    show()
    await screen.findByRole('link', { name: VEHICLE })
    expect(screen.getAllByRole('button', { name: /^Actions:/ })).toHaveLength(4)
    expect(document.querySelectorAll('dialog.sheet')).toHaveLength(1)
  })

  test('S on a row opens its actions sheet', async () => {
    phone()
    show()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: VEHICLE })
    screen.getByRole('link', { name: VEHICLE }).focus()
    await user.keyboard('s')
    expect(await screen.findByRole('dialog', { name: VEHICLE })).toBeInTheDocument()
  })

  test('a reminder that leaves the list while its sheet is open closes the sheet without an error', async () => {
    phone()
    const { calls } = show()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: VEHICLE })
    await user.click(screen.getByRole('button', { name: `Actions: ${VEHICLE}` }))
    await screen.findByRole('dialog', { name: VEHICLE })
    // The row is done from the keyboard (the sheet is not modal to jsdom), so it leaves the list.
    screen.getByRole('link', { name: VEHICLE }).focus()
    await user.keyboard('d')
    expect(await screen.findByText(`Marked done: ${VEHICLE}`)).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(writes(calls)).toHaveLength(1)
  })

  test('S on the Mac opens the Snooze menu, not a sheet', async () => {
    show()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: VEHICLE })
    screen.getByRole('link', { name: VEHICLE }).focus()
    await user.keyboard('s')
    expect(document.querySelector('.snooze-menu')).not.toBeNull()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('closing the actions sheet without a focused opener returns focus to the row Actions button', async () => {
    phone()
    show()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: VEHICLE })
    const actions = screen.getByRole('button', { name: `Actions: ${VEHICLE}` })
    fireEvent.click(actions)
    expect(actions).not.toHaveFocus()
    const dialog = await screen.findByRole('dialog', { name: VEHICLE })
    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(actions).toHaveFocus()
  })

  test('pressing S on a row title opens the actions sheet and closing returns focus to the title', async () => {
    phone()
    show()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const title = await screen.findByRole('link', { name: VEHICLE })
    title.focus()
    await user.keyboard('s')
    const dialog = await screen.findByRole('dialog', { name: VEHICLE })
    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(title).toHaveFocus()
  })
})

describe('a failed re-read', () => {
  test('keeps the list on screen and says what failed', async () => {
    let fail = false
    show(ALL, (call) =>
      fail && call.path === '/v1/coming-up'
        ? { status: 500, body: { detail: 'The reminders could not be read.' } }
        : undefined,
    )
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('heading', { name: 'Overdue' })
    fail = true
    await user.click(screen.getByRole('button', { name: 'Change' }))
    const dialog = await screen.findByRole('dialog', { name: 'Reminder times' })
    await within(dialog).findByLabelText('Passport, reminder 1: number')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The reminders could not be read.')
    expect(screen.getByRole('heading', { name: 'Overdue' })).toBeInTheDocument()
  })

  test('offers Try again beside the list that is still there', async () => {
    let fail = false
    const { calls } = show(ALL, (call) =>
      fail && call.path === '/v1/coming-up'
        ? { status: 500, body: { detail: 'The reminders could not be read.' } }
        : undefined,
    )
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('heading', { name: 'Overdue' })
    fail = true
    await user.click(screen.getByRole('button', { name: 'Change' }))
    const dialog = await screen.findByRole('dialog', { name: 'Reminder times' })
    await within(dialog).findByLabelText('Passport, reminder 1: number')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await screen.findByRole('alert')
    fail = false
    const before = calls.filter((c) => c.path === '/v1/coming-up').length
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    expect(calls.filter((c) => c.path === '/v1/coming-up').length).toBe(before + 1)
  })
})

const VEHICLE = 'Renew vehicle insurance policy, Tata AIG'

describe('Done', () => {
  test('takes the row off at once, says so in the one line under the count, and Undo brings it back', async () => {
    let reads = 0
    const { calls, onChanged } = show(ALL, (call) => {
      if (call.path === '/v1/coming-up' && call.method === 'GET') reads += 1
      return undefined
    })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: VEHICLE })
    await user.click(within(rowOf(VEHICLE)).getByRole('button', { name: /^Done/ }))
    expect(writes(calls)[0]).toMatchObject({
      method: 'POST',
      path: `/v1/reminders/${encodeURIComponent(NOW.key)}/done`,
    })
    expect(onChanged).toHaveBeenCalled()
    expect(await screen.findByText(`Marked done: ${VEHICLE}`)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: VEHICLE })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(writes(calls)[1]).toMatchObject({
      method: 'DELETE',
      path: `/v1/reminders/${encodeURIComponent(NOW.key)}/state`,
    })
    expect(await screen.findByRole('link', { name: VEHICLE })).toBeInTheDocument()
    expect(reads).toBe(2)
    expect(screen.queryByText(`Marked done: ${VEHICLE}`)).not.toBeInTheDocument()
  })

  test('the line is in one reserved slot under the count, in a live region, not in the row', async () => {
    show()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: VEHICLE })
    const slot = document.querySelector('.coming-slot')
    expect(slot).not.toBeNull()
    const status = within(slot as HTMLElement).getByRole('status')
    expect(status).toBeEmptyDOMElement()
    await user.click(within(rowOf(VEHICLE)).getByRole('button', { name: /^Done/ }))
    await screen.findByText(`Marked done: ${VEHICLE}`)
    expect(screen.getByRole('status')).toBe(status)
    expect(status).toHaveTextContent(`Marked done: ${VEHICLE}`)
    expect(screen.getByText('3 in the next 60 days').nextElementSibling).toBe(slot)
    expect(document.querySelectorAll('.reminder output')).toHaveLength(0)
  })

  test('the line stays for ten seconds and then goes, and Cmd+Z does nothing after it', async () => {
    const { calls } = show()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: VEHICLE })
    await user.click(within(rowOf(VEHICLE)).getByRole('button', { name: /^Done/ }))
    await screen.findByText(`Marked done: ${VEHICLE}`)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9000)
    })
    expect(screen.getByText(`Marked done: ${VEHICLE}`)).toBeInTheDocument()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500)
    })
    expect(screen.queryByText(`Marked done: ${VEHICLE}`)).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: VEHICLE })).not.toBeInTheDocument()
    await user.keyboard('{Meta>}z{/Meta}')
    expect(writes(calls)).toHaveLength(1)
  })

  test('a refusal is said in the slot, and the row stays', async () => {
    show(ALL, (call) =>
      call.path.endsWith('/done')
        ? { status: 404, body: { detail: 'That reminder is not there.' } }
        : undefined,
    )
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: 'Renew passport' })
    await user.click(within(rowOf('Renew passport')).getByRole('button', { name: /^Done/ }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('That reminder is not there.')
    expect(alert.closest('.coming-slot')).not.toBeNull()
    expect(screen.getByRole('link', { name: 'Renew passport' })).toBeInTheDocument()
  })

  test('a second action replaces the line, and each Undo still works, latest first', async () => {
    const { calls } = show()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: VEHICLE })
    await user.click(within(rowOf(VEHICLE)).getByRole('button', { name: /^Done/ }))
    await screen.findByText(`Marked done: ${VEHICLE}`)
    await user.click(within(rowOf('Renew passport')).getByRole('button', { name: /^Snooze/ }))
    await user.click(screen.getByRole('button', { name: '1 week' }))
    expect(await screen.findByText('Snoozed to 6 Dec 2026: Renew passport')).toBeInTheDocument()
    expect(screen.queryByText(`Marked done: ${VEHICLE}`)).not.toBeInTheDocument()
    await user.keyboard('{Meta>}z{/Meta}')
    await waitFor(() => expect(writes(calls)).toHaveLength(3))
    expect(writes(calls)[2]?.path).toBe(`/v1/reminders/${encodeURIComponent(DEC.key)}/state`)
    expect(await screen.findByText(`Marked done: ${VEHICLE}`)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(writes(calls)).toHaveLength(4))
    expect(writes(calls)[3]?.path).toBe(`/v1/reminders/${encodeURIComponent(NOW.key)}/state`)
  })

  test('a line stays when the settings are saved and the server list no longer holds the row', async () => {
    let done = false
    show(ALL, (call) => {
      if (call.method === 'PUT') return { body: reminderSettings() }
      if (call.path.endsWith('/done')) done = true
      if (call.path === '/v1/coming-up' && call.method === 'GET')
        return {
          body: { reminders: done ? ALL.filter((r) => r.key !== NOW.key) : ALL, count_due_now: 1 },
        }
      return undefined
    })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: VEHICLE })
    await user.click(within(rowOf(VEHICLE)).getByRole('button', { name: /^Done/ }))
    await screen.findByText(`Marked done: ${VEHICLE}`)
    await user.click(screen.getByRole('button', { name: 'Change' }))
    const dialog = await screen.findByRole('dialog', { name: 'Reminder times' })
    await within(dialog).findByLabelText('Passport, reminder 1: number')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByText(`Marked done: ${VEHICLE}`)).toBeInTheDocument()
  })

  test('the timer is not restarted by a re-read', async () => {
    show(ALL, (call) => (call.method === 'PUT' ? { body: reminderSettings() } : undefined))
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: VEHICLE })
    await user.click(within(rowOf(VEHICLE)).getByRole('button', { name: /^Done/ }))
    await screen.findByText(`Marked done: ${VEHICLE}`)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000)
    })
    await user.click(screen.getByRole('button', { name: 'Change' }))
    const dialog = await screen.findByRole('dialog', { name: 'Reminder times' })
    await within(dialog).findByLabelText('Passport, reminder 1: number')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000)
    })
    expect(screen.queryByText(`Marked done: ${VEHICLE}`)).not.toBeInTheDocument()
  })
})

describe('one request for one action', () => {
  // A request that has not come back yet, as when a second click arrives on a slow answer.
  function held() {
    let release: (value: { status: number }) => void = () => undefined
    const reply = new Promise<{ status: number }>((resolve) => {
      release = resolve
    })
    return { reply, release: () => release({ status: 204 }) }
  }

  test('a double click sends one request', async () => {
    const wait = held()
    const { calls } = show(ALL, (call) => (call.path.endsWith('/done') ? wait.reply : undefined))
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: 'Renew passport' })
    const button = within(rowOf('Renew passport')).getByRole('button', { name: /^Done/ })
    await user.dblClick(button)
    wait.release()
    await screen.findByText('Marked done: Renew passport')
    expect(writes(calls)).toHaveLength(1)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  test('D twice sends one request', async () => {
    const wait = held()
    const { calls } = show(ALL, (call) => (call.method === 'POST' ? wait.reply : undefined))
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: 'Check lease deed' })
    screen.getByRole('link', { name: 'Check lease deed' }).focus()
    await user.keyboard('dd')
    wait.release()
    await screen.findByText('Removed: Check lease deed')
    expect(writes(calls)).toHaveLength(1)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  test('Cmd+Z twice before the first Undo returns sends one request', async () => {
    const wait = held()
    const { calls } = show(ALL, (call) => (call.method === 'DELETE' ? wait.reply : undefined))
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: 'Renew passport' })
    await user.click(within(rowOf('Renew passport')).getByRole('button', { name: /^Done/ }))
    await screen.findByText('Marked done: Renew passport')
    await user.keyboard('{Meta>}z{/Meta}{Meta>}z{/Meta}')
    wait.release()
    await screen.findByRole('link', { name: 'Renew passport' })
    expect(writes(calls).filter((c) => c.method === 'DELETE')).toHaveLength(1)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('where the focus goes', () => {
  test('after Done it moves to the next row, and to the previous one from the last row', async () => {
    show()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: 'Renew passport' })
    await user.click(within(rowOf(VEHICLE)).getByRole('button', { name: /^Done/ }))
    await screen.findByText(`Marked done: ${VEHICLE}`)
    expect(screen.getByRole('link', { name: 'Renew passport' })).toHaveFocus()
    await user.click(within(rowOf('Check lease deed')).getByRole('button', { name: /^Remove/ }))
    await screen.findByText('Removed: Check lease deed')
    expect(screen.getByRole('link', { name: 'Renew passport' })).toHaveFocus()
  })

  test('after Snooze it moves to the next row', async () => {
    show()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: 'Renew passport' })
    await user.click(within(rowOf(VEHICLE)).getByRole('button', { name: /^Snooze/ }))
    await user.click(screen.getByRole('button', { name: '1 week' }))
    await screen.findByText(/^Snoozed to/)
    expect(screen.getByRole('link', { name: 'Renew passport' })).toHaveFocus()
  })

  test('with no rows left it moves to the page heading', async () => {
    show([DEC])
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: 'Renew passport' })
    await user.click(within(rowOf('Renew passport')).getByRole('button', { name: /^Done/ }))
    await screen.findByText('Marked done: Renew passport')
    expect(screen.getByRole('heading', { level: 1, name: 'Coming up' })).toHaveFocus()
  })

  test('after Undo it returns to the restored row', async () => {
    show()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: VEHICLE })
    await user.click(within(rowOf(VEHICLE)).getByRole('button', { name: /^Done/ }))
    await screen.findByText(`Marked done: ${VEHICLE}`)
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(screen.getByRole('link', { name: VEHICLE })).toHaveFocus())
  })

  test('when the line runs out under focus, the focus goes to the first row', async () => {
    show()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: VEHICLE })
    await user.click(within(rowOf(VEHICLE)).getByRole('button', { name: /^Done/ }))
    await screen.findByText(`Marked done: ${VEHICLE}`)
    screen.getByRole('button', { name: 'Undo' }).focus()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10500)
    })
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Renew health policy, Care Health' })).toHaveFocus()
  })
})

describe('Snooze', () => {
  async function open(title: string) {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: title })
    await user.click(within(rowOf(title)).getByRole('button', { name: /^Snooze/ }))
    return user
  }

  test('1 week snoozes to a week from today, with a line and Undo', async () => {
    const { calls } = show()
    const user = await open('Renew passport')
    await user.click(screen.getByRole('button', { name: '1 week' }))
    expect(writes(calls)[0]).toMatchObject({
      path: `/v1/reminders/${encodeURIComponent(DEC.key)}/snooze`,
      body: { until: '2026-12-06' },
    })
    expect(await screen.findByText('Snoozed to 6 Dec 2026: Renew passport')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(writes(calls)[1]?.method).toBe('DELETE')
  })

  test('a date outside tomorrow to a year ahead cannot be sent', async () => {
    const { calls } = show()
    const user = await open('Renew passport')
    await user.click(screen.getByRole('button', { name: 'Choose a date' }))
    const input = screen.getByLabelText('Snooze until')
    const send = screen.getByRole('button', { name: 'Snooze to this date' })
    await user.type(input, '2026-11-29')
    expect(send).toBeDisabled()
    await user.clear(input)
    await user.type(input, '2028-01-01')
    expect(send).toBeDisabled()
    await user.clear(input)
    await user.type(input, '2026-11-30')
    expect(send).toBeEnabled()
    expect(writes(calls)).toHaveLength(0)
  })

  test('says which dates are allowed, and says so when the chosen one is not', async () => {
    show()
    const user = await open('Renew passport')
    await user.click(screen.getByRole('button', { name: 'Choose a date' }))
    const input = screen.getByLabelText('Snooze until')
    expect(screen.getByText('Tomorrow to 29 Nov 2027')).toBeInTheDocument()
    expect(screen.queryByText('Choose a date in that range.')).not.toBeInTheDocument()
    await user.type(input, '2028-01-01')
    expect(screen.getByText('Choose a date in that range.')).toBeInTheDocument()
    expect(input).toHaveAccessibleDescription(
      /Tomorrow to 29 Nov 2027.*Choose a date in that range/,
    )
    await user.clear(input)
    await user.type(input, '2026-12-05')
    expect(screen.queryByText('Choose a date in that range.')).not.toBeInTheDocument()
  })

  test('1 month snoozes by the calendar', async () => {
    const { calls } = show()
    const user = await open('Renew passport')
    await user.click(screen.getByRole('button', { name: '1 month' }))
    expect(writes(calls)[0]?.body).toEqual({ until: '2026-12-29' })
  })

  test('Choose a date offers tomorrow to a year ahead', async () => {
    const { calls } = show()
    const user = await open('Renew passport')
    await user.click(screen.getByRole('button', { name: 'Choose a date' }))
    const input = screen.getByLabelText('Snooze until')
    expect(input).toHaveAttribute('min', '2026-11-30')
    expect(input).toHaveAttribute('max', '2027-11-29')
    await user.type(input, '2027-02-03')
    await user.click(screen.getByRole('button', { name: 'Snooze to this date' }))
    expect(writes(calls)[0]?.body).toEqual({ until: '2027-02-03' })
  })

  test('Escape closes the menu and keeps the focus on Snooze', async () => {
    show()
    const user = await open('Renew passport')
    expect(screen.getByRole('button', { name: '1 week' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('button', { name: '1 week' })).not.toBeInTheDocument()
    expect(within(rowOf('Renew passport')).getByRole('button', { name: /^Snooze/ })).toHaveFocus()
  })
})

describe('Remove', () => {
  test('a reminder you added has Remove, not Done; Remove is a done mark and Undo clears it, on the same key', async () => {
    let reads = 0
    const { calls } = show(ALL, (call) => {
      if (call.path === '/v1/coming-up' && call.method === 'GET') {
        reads += 1
        return { body: { reminders: ALL, count_due_now: 1 } }
      }
      return undefined
    })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: 'Check lease deed' })
    const row = within(rowOf('Check lease deed'))
    expect(row.queryByRole('button', { name: /^Done/ })).not.toBeInTheDocument()
    await user.click(row.getByRole('button', { name: /^Remove/ }))
    expect(writes(calls)[0]).toMatchObject({
      method: 'POST',
      path: `/v1/reminders/${encodeURIComponent(CUSTOM.key)}/done`,
    })
    expect(await screen.findByText('Removed: Check lease deed')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Check lease deed' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    // No new reminder is made, so a past date is no obstacle: the same key is let out again.
    expect(writes(calls)[1]).toMatchObject({
      method: 'DELETE',
      path: `/v1/reminders/${encodeURIComponent(CUSTOM.key)}/state`,
    })
    expect(writes(calls).some((c) => c.path === '/v1/reminders')).toBe(false)
    const back = await screen.findByRole('link', { name: 'Check lease deed' })
    expect(reads).toBe(2)
    expect(back.closest('li')).toHaveAttribute('data-reminder-row', CUSTOM.key)
    expect(screen.queryByText('Removed: Check lease deed')).not.toBeInTheDocument()
    await waitFor(() => expect(back).toHaveFocus())
  })
})

describe('Add to calendar', () => {
  test('opens the API link as it is, in a new tab, and says so', async () => {
    show()
    await screen.findByRole('link', { name: 'Renew vehicle insurance policy, Tata AIG' })
    const link = within(rowOf('Renew vehicle insurance policy, Tata AIG')).getByRole('link', {
      name: 'Add to calendar (opens in a new tab)',
    })
    expect(link).toHaveAttribute('href', NOW.calendar_link)
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    const url = new URL(link.getAttribute('href') ?? '')
    expect([...url.searchParams.keys()].sort()).toEqual(['action', 'dates', 'text'])
    expect(url.searchParams.get('text')).toBe('Renew vehicle insurance policy, Tata AIG')
  })

  test('no link, no action', async () => {
    show()
    await screen.findByRole('link', { name: 'Renew passport' })
    expect(
      within(rowOf('Renew passport')).queryByRole('link', { name: /Add to calendar/ }),
    ).not.toBeInTheDocument()
  })
})

describe('the keyboard', () => {
  test('arrows move through the rows and Enter opens the document', async () => {
    show()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: 'Renew passport' })
    screen.getByRole('link', { name: 'Renew health policy, Care Health' }).focus()
    await user.keyboard('{ArrowDown}')
    expect(
      screen.getByRole('link', { name: 'Renew vehicle insurance policy, Tata AIG' }),
    ).toHaveFocus()
    await user.keyboard('{ArrowDown}{ArrowUp}')
    expect(
      screen.getByRole('link', { name: 'Renew vehicle insurance policy, Tata AIG' }),
    ).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(window.location.pathname).toBe('/doc/doc-a')
  })

  test('D marks the row done, and removes a reminder you added', async () => {
    const { calls } = show()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: 'Renew passport' })
    screen.getByRole('link', { name: 'Renew passport' }).focus()
    await user.keyboard('d')
    expect(writes(calls)[0]?.path).toBe(`/v1/reminders/${encodeURIComponent(DEC.key)}/done`)
    await screen.findByText('Marked done: Renew passport')
    screen.getByRole('link', { name: 'Check lease deed' }).focus()
    await user.keyboard('d')
    expect(writes(calls)[1]).toMatchObject({
      method: 'POST',
      path: `/v1/reminders/${encodeURIComponent(CUSTOM.key)}/done`,
    })
  })

  test('D works with Caps Lock on', async () => {
    const { calls } = show()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: 'Renew passport' })
    screen.getByRole('link', { name: 'Renew passport' }).focus()
    await user.keyboard('D')
    expect(writes(calls)[0]?.path).toBe(`/v1/reminders/${encodeURIComponent(DEC.key)}/done`)
  })

  test('S opens Snooze, and Cmd+Z undoes the last action while its line shows', async () => {
    const { calls } = show()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: 'Renew passport' })
    screen.getByRole('link', { name: 'Renew passport' }).focus()
    await user.keyboard('s')
    await user.click(screen.getByRole('button', { name: '1 week' }))
    await screen.findByText(/^Snoozed to/)
    await user.keyboard('{Meta>}z{/Meta}')
    await waitFor(() => expect(writes(calls)[1]?.method).toBe('DELETE'))
    expect(screen.queryByText(/^Snoozed to/)).not.toBeInTheDocument()
  })
})

describe('the reminder times', () => {
  test("opens a dialog with the horizon and each rule's leads in words", async () => {
    show()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.click(await screen.findByRole('button', { name: 'Change' }))
    const dialog = await screen.findByRole('dialog', { name: 'Reminder times' })
    expect(await within(dialog).findByLabelText('Show reminders for the next')).toHaveValue(60)
    expect(within(dialog).getByText('Insurance policy renewal')).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Passport, reminder 1: number')).toHaveValue(9)
    expect(within(dialog).getByLabelText('Passport, reminder 1: unit')).toHaveValue('months')
  })

  test('changing a lead saves every rule and refreshes the list', async () => {
    let reads = 0
    const { calls } = show(ALL, (call) => {
      if (call.path === '/v1/coming-up') reads += 1
      if (call.method === 'PUT') return { body: reminderSettings() }
      return undefined
    })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.click(await screen.findByRole('button', { name: 'Change' }))
    const dialog = await screen.findByRole('dialog', { name: 'Reminder times' })
    const number = await within(dialog).findByLabelText('Passport, reminder 1: number')
    await user.clear(number)
    await user.type(number, '6')
    await user.click(
      within(dialog).getByRole('button', { name: 'Add a reminder to Rent agreement ending' }),
    )
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    const put = calls.find((c) => c.method === 'PUT')
    expect(put?.path).toBe('/v1/settings/reminders')
    expect(put?.body).toMatchObject({
      horizon_days: 60,
      leads: {
        passport_expiry: [{ months: 6 }],
        rent_end: [{ days: 60 }, { days: 30 }],
        policy_renewal: [{ days: 60 }, { days: 30 }, { days: 7 }],
      },
    })
    await waitFor(() => expect(reads).toBe(2))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('a rule keeps at least one lead, and a bad number is said', async () => {
    const { calls } = show()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.click(await screen.findByRole('button', { name: 'Change' }))
    const dialog = await screen.findByRole('dialog', { name: 'Reminder times' })
    await within(dialog).findByLabelText('Passport, reminder 1: number')
    expect(
      within(dialog).getByRole('button', { name: 'Remove reminder 1 of Passport' }),
    ).toBeDisabled()
    const horizon = within(dialog).getByLabelText('Show reminders for the next')
    await user.clear(horizon)
    await user.type(horizon, '3')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('between 7 and 365')
    expect(calls.some((c) => c.method === 'PUT')).toBe(false)
  })

  test('a refusal from the API is said and nothing closes', async () => {
    show(ALL, (call) =>
      call.method === 'PUT'
        ? { status: 422, body: { detail: 'There is no reminder rule called x.' } }
        : undefined,
    )
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.click(await screen.findByRole('button', { name: 'Change' }))
    const dialog = await screen.findByRole('dialog', { name: 'Reminder times' })
    await within(dialog).findByLabelText('Passport, reminder 1: number')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('no reminder rule')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  test('Change is a button', async () => {
    show()
    const button = await screen.findByRole('button', { name: 'Change' })
    expect(button).toHaveClass('b', 's')
    expect(button).not.toHaveClass('link-button')
    expect(button.querySelector('svg.ic')).not.toBeNull()
  })

  test('the empty state is one group with its sentence and no button', async () => {
    // R73: one sheet with the existing sentence (pointing to Remind me) and no new button.
    show([])
    const sentence = await screen.findByText(
      'Nothing to deal with in the next 60 days. Add your own from the Remind me link on a list.',
    )
    const sheet = sentence.closest('section.group') as HTMLElement
    expect(sheet).not.toBeNull()
    expect(within(sheet).queryByRole('button')).toBeNull()
  })

  test('closing the sheet when its reminder leaves keeps it closed if the reminder returns', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: query.includes('max-width'),
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      })),
    )
    const comingUpMod = await import('./useComingUp.ts')
    let current = {
      read: { list: { reminders: [DEC], count_due_now: 1, handled_documents: [] }, horizon: 60 },
      error: null as string | null,
      reload: () => undefined,
      version: 0,
    }
    const spy = vi.spyOn(comingUpMod, 'useComingUp').mockImplementation(() => current)
    stubApi((call) => (call.path === '/v1/people' ? { body: PEOPLE } : undefined))
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      const { rerender } = render(<ComingUpPage onChanged={() => undefined} />)
      const more = await screen.findByRole('button', { name: 'Actions: Renew passport' })
      await user.click(more)
      expect(screen.getByRole('dialog')).toBeInTheDocument()

      // Reminder leaves the list.
      current = {
        ...current,
        read: { list: { reminders: [], count_due_now: 0, handled_documents: [] }, horizon: 60 },
        version: 1,
      }
      rerender(<ComingUpPage onChanged={() => undefined} />)
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

      // Reminder comes back later: sheet must stay closed.
      current = {
        ...current,
        read: { list: { reminders: [DEC], count_due_now: 1, handled_documents: [] }, horizon: 60 },
        version: 2,
      }
      rerender(<ComingUpPage onChanged={() => undefined} />)
      expect(await screen.findByRole('link', { name: 'Renew passport' })).toBeInTheDocument()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    } finally {
      spy.mockRestore()
      vi.unstubAllGlobals()
    }
  })

  test('updates grouping and status when local midnight passes while open', async () => {
    // 29 Nov 2026 23:59 -> reminder due 29 Nov moves from due today to overdue at 30 Nov 00:00.
    vi.setSystemTime(new Date(2026, 10, 29, 23, 59, 0))
    const dueNov29 = reminder({
      key: 'doc-mid:policy_renewal::2026-11-29',
      document_id: 'doc-mid',
      due: '2026-11-29',
      title: 'Renew midnight policy',
    })
    show([dueNov29])
    await screen.findByRole('link', { name: 'Renew midnight policy' })
    expect(screen.queryByRole('heading', { name: 'Overdue' })).not.toBeInTheDocument()

    await act(async () => {
      vi.setSystemTime(new Date(2026, 10, 30, 0, 1, 0))
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(await screen.findByRole('heading', { name: 'Overdue' })).toBeInTheDocument()
  })
})
