import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { ReminderOut } from '../api/types.ts'
import { reminder } from '../test/api.ts'
import type { Kind } from './ReminderRow.tsx'
import { ReminderSheet } from './ReminderSheet.tsx'

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(2026, 10, 29, 10) }))
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const R = reminder({
  key: 'doc-a:policy_renewal::2026-12-02',
  due: '2026-12-02',
  title: 'Renew vehicle insurance policy, Tata AIG',
})

function sheet(r: ReminderOut | null = R, busy = false) {
  const onAct = vi.fn<(kind: Kind, r: ReminderOut, until?: string) => void>()
  const onClose = vi.fn<() => void>()
  render(<ReminderSheet r={r} today="2026-11-29" busy={busy} onAct={onAct} onClose={onClose} />)
  return { onAct, onClose, user: userEvent.setup({ advanceTimers: vi.advanceTimersByTime }) }
}

test('opens titled with the reminder, Done the only filled button, snooze choices shown directly', async () => {
  sheet()
  const dialog = await screen.findByRole('dialog', { name: R.title })
  const filled = dialog.querySelectorAll('.b.p')
  expect(filled).toHaveLength(1)
  expect(filled[0]).toHaveTextContent('Done')
  expect(within(dialog).getByRole('button', { name: '1 week' })).toBeInTheDocument()
  expect(within(dialog).getByLabelText('Snooze until')).toBeInTheDocument()
  expect(within(dialog).getByRole('link', { name: /Add to calendar/ })).toBeInTheDocument()
})

test('is closed, with no content, when no reminder is given', () => {
  sheet(null)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Done' })).not.toBeInTheDocument()
})

test('Done closes the sheet and makes the call', async () => {
  const { onAct, onClose, user } = sheet()
  await user.click(await screen.findByRole('button', { name: 'Done' }))
  expect(onAct).toHaveBeenCalledWith('done', R)
  expect(onClose).toHaveBeenCalled()
})

test('Snooze offers a week, a month and a date, and each makes its call', async () => {
  const { onAct, onClose, user } = sheet()
  await user.click(await screen.findByRole('button', { name: '1 week' }))
  expect(onAct).toHaveBeenLastCalledWith('snoozed', R, '2026-12-06')
  await user.click(screen.getByRole('button', { name: '1 month' }))
  expect(onAct).toHaveBeenLastCalledWith('snoozed', R, '2026-12-29')
  const date = screen.getByLabelText('Snooze until')
  const go = screen.getByRole('button', { name: 'Snooze to this date' })
  expect(go).toBeDisabled()
  await user.type(date, '2026-11-01')
  expect(screen.getByText('Choose a date in that range.')).toBeInTheDocument()
  expect(go).toBeDisabled()
  await user.clear(date)
  await user.type(date, '2026-12-15')
  await user.click(go)
  expect(onAct).toHaveBeenLastCalledWith('snoozed', R, '2026-12-15')
  expect(onClose).toHaveBeenCalledTimes(3)
})

test('a reminder you added has Remove, and Add to calendar closes the sheet', async () => {
  const mine = reminder({
    key: 'doc-c:custom::2027-01-10:c3',
    rule: 'custom',
    due: '2027-01-10',
    title: 'Check lease deed',
    custom: true,
    calendar_link: 'https://example.test/cal',
  })
  const { onAct, onClose, user } = sheet(mine)
  const link = await screen.findByRole('link', { name: /Add to calendar/ })
  expect(link).toHaveAttribute('href', 'https://example.test/cal')
  expect(link).toHaveAttribute('target', '_blank')
  await user.click(link)
  expect(onClose).toHaveBeenCalledTimes(1)
  await user.click(screen.getByRole('button', { name: 'Remove' }))
  expect(onAct).toHaveBeenCalledWith('removed', mine)
})

test('a busy reminder keeps the sheet open and does nothing', async () => {
  const { onAct, onClose, user } = sheet(R, true)
  await user.click(await screen.findByRole('button', { name: 'Done' }))
  await user.click(screen.getByRole('button', { name: '1 week' }))
  expect(onAct).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()
  expect(screen.getByRole('dialog')).toBeInTheDocument()
})

test('while the reminder is busy its sheet buttons carry aria-disabled', async () => {
  sheet(R, true)
  for (const name of ['Done', '1 week', '1 month']) {
    expect(await screen.findByRole('button', { name })).toHaveAttribute('aria-disabled', 'true')
  }
})

test('when it is not busy they do not', async () => {
  sheet()
  expect(await screen.findByRole('button', { name: 'Done' })).not.toHaveAttribute('aria-disabled')
})
