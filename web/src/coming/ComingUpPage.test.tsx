import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { ReminderOut } from '../api/types.ts'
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
  title: 'Remember Lease deed',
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
      screen.getAllByRole('link', { name: /^(Renew|Remember)/ }).map((a) => a.textContent),
    ).toEqual([
      'Renew health policy, Care Health',
      'Renew vehicle insurance policy, Tata AIG',
      'Renew passport',
      'Remember Lease deed',
    ])
  })

  test('says what it covers, with a Change link', async () => {
    show()
    expect(await screen.findByText('4 in the next 60 days')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Change' })).toBeInTheDocument()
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
    expect(await row.findByText('Kavita Rao')).toBeInTheDocument()
    expect(row.getByText('Runs out in 3 days')).toBeInTheDocument()
    expect(
      within(rowOf('Renew health policy, Care Health')).getByText('Expired on 20 Nov 2026'),
    ).toBeInTheDocument()
    expect(within(rowOf('Remember Lease deed')).getByText('Due in 42 days')).toBeInTheDocument()
  })

  test('is empty with one sentence', async () => {
    show([])
    expect(await screen.findByText('Nothing due in the next 60 days.')).toBeInTheDocument()
  })

  test('says what failed and offers Try again', async () => {
    let fail = true
    show(ALL, (call) =>
      fail && call.path === '/v1/coming-up'
        ? { status: 500, body: { detail: 'The reminders could not be read.' } }
        : undefined,
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('The reminders could not be read.')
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
})

describe('Done', () => {
  test('hides the row after the line, and Undo brings it back', async () => {
    const { calls, onChanged } = show()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const title = 'Renew vehicle insurance policy, Tata AIG'
    await screen.findByRole('link', { name: title })
    await user.click(within(rowOf(title)).getByRole('button', { name: /^Done/ }))
    expect(writes(calls)[0]).toMatchObject({
      method: 'POST',
      path: `/v1/reminders/${encodeURIComponent(NOW.key)}/done`,
    })
    expect(onChanged).toHaveBeenCalled()
    expect(await screen.findByText(`Marked done: ${title}`)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(writes(calls)[1]).toMatchObject({
      method: 'DELETE',
      path: `/v1/reminders/${encodeURIComponent(NOW.key)}/state`,
    })
    expect(screen.queryByText(`Marked done: ${title}`)).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: title })).toBeInTheDocument()
  })

  test('the line stays for ten seconds and then the row goes', async () => {
    show()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const title = 'Renew vehicle insurance policy, Tata AIG'
    await screen.findByRole('link', { name: title })
    await user.click(within(rowOf(title)).getByRole('button', { name: /^Done/ }))
    await screen.findByText(`Marked done: ${title}`)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9000)
    })
    expect(screen.getByText(`Marked done: ${title}`)).toBeInTheDocument()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500)
    })
    expect(screen.queryByRole('link', { name: title })).not.toBeInTheDocument()
  })

  test('a refusal is said, and the row stays', async () => {
    show(ALL, (call) =>
      call.path.endsWith('/done')
        ? { status: 404, body: { detail: 'That reminder is not there.' } }
        : undefined,
    )
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: 'Renew passport' })
    await user.click(within(rowOf('Renew passport')).getByRole('button', { name: /^Done/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('That reminder is not there.')
    expect(screen.getByRole('link', { name: 'Renew passport' })).toBeInTheDocument()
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
  test('a reminder you added has Remove, not Done, and Undo makes it again', async () => {
    const { calls } = show()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await screen.findByRole('link', { name: 'Remember Lease deed' })
    const row = within(rowOf('Remember Lease deed'))
    expect(row.queryByRole('button', { name: /^Done/ })).not.toBeInTheDocument()
    await user.click(row.getByRole('button', { name: /^Remove/ }))
    expect(writes(calls)[0]).toMatchObject({ method: 'DELETE', path: '/v1/reminders/custom/3' })
    expect(await screen.findByText('Removed: Remember Lease deed')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(writes(calls)[1]).toMatchObject({
      method: 'POST',
      path: '/v1/reminders',
      body: { document_id: 'doc-c', due: '2027-01-10' },
    })
    expect(await screen.findByRole('link', { name: 'Remember Lease deed' })).toBeInTheDocument()
    expect(screen.queryByText('Removed: Remember Lease deed')).not.toBeInTheDocument()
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
    screen.getByRole('link', { name: 'Remember Lease deed' }).focus()
    await user.keyboard('d')
    expect(writes(calls)[1]).toMatchObject({ method: 'DELETE', path: '/v1/reminders/custom/3' })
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
})
