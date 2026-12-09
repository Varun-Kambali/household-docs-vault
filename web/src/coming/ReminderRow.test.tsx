import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { reminder } from '../test/api.ts'
import type { ReminderOut } from '../api/types.ts'
import { ReminderRow, type Kind } from './ReminderRow.tsx'

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(2026, 10, 29, 10) }))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const R = reminder({
  key: 'doc-a:policy_renewal::2026-12-02',
  due: '2026-12-02',
  title: 'Renew vehicle insurance policy, Tata AIG',
})

function row(onAct = vi.fn<(kind: Kind, r: ReminderOut, until?: string) => void>()) {
  render(
    <ul>
      <ReminderRow r={R} today="2026-11-29" owners={[]} busy={false} onAct={onAct} />
    </ul>,
  )
  return onAct
}

const phoneQuery = () =>
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))

test('at the phone width a reminder is two lines and its actions open in a sheet', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
  const onAct = row()
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
  expect(screen.queryByRole('button', { name: /^Done/ })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Snooze/ })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: `Actions: ${R.title}` }))
  const sheet = await screen.findByRole('dialog', { name: R.title })
  const filled = sheet.querySelectorAll('.b.p')
  expect(filled).toHaveLength(1)
  expect(filled[0]).toHaveTextContent('Done')
  expect(within(sheet).getByRole('button', { name: '1 week' })).toBeInTheDocument()
  expect(within(sheet).getByLabelText('Snooze until')).toBeInTheDocument()
  expect(within(sheet).getByRole('link', { name: /Add to calendar/ })).toBeInTheDocument()
  await user.click(within(sheet).getByRole('button', { name: 'Done' }))
  expect(onAct).toHaveBeenCalledWith('done', R)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

test('on the Mac the row keeps its actions in place and has no Actions button', () => {
  row()
  expect(screen.getByRole('button', { name: `Done: ${R.title}` })).toHaveClass('b', 's')
  expect(screen.queryByRole('button', { name: /^Actions:/ })).not.toBeInTheDocument()
})

test('in the phone sheet Snooze offers a week, a month and a date, and each closes the sheet', async () => {
  phoneQuery()
  const onAct = row()
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
  const open = () => user.click(screen.getByRole('button', { name: `Actions: ${R.title}` }))
  await open()
  await user.click(await screen.findByRole('button', { name: '1 week' }))
  expect(onAct).toHaveBeenLastCalledWith('snoozed', R, '2026-12-06')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await open()
  await user.click(await screen.findByRole('button', { name: '1 month' }))
  expect(onAct).toHaveBeenLastCalledWith('snoozed', R, '2026-12-29')
  await open()
  const dialog = await screen.findByRole('dialog')
  const date = within(dialog).getByLabelText('Snooze until')
  const go = within(dialog).getByRole('button', { name: 'Snooze to this date' })
  expect(go).toBeDisabled()
  await user.type(date, '2026-11-01')
  expect(within(dialog).getByText('Choose a date in that range.')).toBeInTheDocument()
  expect(go).toBeDisabled()
  await user.clear(date)
  await user.type(date, '2026-12-15')
  await user.click(go)
  expect(onAct).toHaveBeenLastCalledWith('snoozed', R, '2026-12-15')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

test('in the phone sheet a reminder you added has Remove, and Add to calendar closes the sheet', async () => {
  phoneQuery()
  const mine = reminder({
    key: 'doc-c:custom::2027-01-10:c3',
    rule: 'custom',
    due: '2027-01-10',
    title: 'Check lease deed',
    custom: true,
    calendar_link: 'https://example.test/cal',
  })
  const onAct = vi.fn<(kind: Kind, r: ReminderOut, until?: string) => void>()
  render(
    <ul>
      <ReminderRow r={mine} today="2026-11-29" owners={[]} busy={false} onAct={onAct} />
    </ul>,
  )
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
  await user.click(screen.getByRole('button', { name: `Actions: ${mine.title}` }))
  const dialog = await screen.findByRole('dialog')
  const link = within(dialog).getByRole('link', { name: /Add to calendar/ })
  expect(link).toHaveAttribute('href', 'https://example.test/cal')
  expect(link).toHaveAttribute('target', '_blank')
  await user.click(within(dialog).getByRole('button', { name: 'Remove' }))
  expect(onAct).toHaveBeenCalledWith('removed', mine)
})

test('a row that is busy does nothing from the phone sheet', async () => {
  phoneQuery()
  const onAct = vi.fn<(kind: Kind, r: ReminderOut, until?: string) => void>()
  render(
    <ul>
      <ReminderRow r={R} today="2026-11-29" owners={[]} busy={true} onAct={onAct} />
    </ul>,
  )
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
  await user.click(screen.getByRole('button', { name: `Actions: ${R.title}` }))
  await user.click(await screen.findByRole('button', { name: 'Done' }))
  expect(onAct).not.toHaveBeenCalled()
})
