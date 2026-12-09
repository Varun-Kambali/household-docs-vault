import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { ReminderOut } from '../api/types.ts'
import { reminder } from '../test/api.ts'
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

function row() {
  const onAct = vi.fn<(kind: Kind, r: ReminderOut, until?: string) => void>()
  const onActions = vi.fn<(r: ReminderOut) => void>()
  render(
    <ul>
      <ReminderRow
        r={R}
        today="2026-11-29"
        owners={[]}
        busy={false}
        onAct={onAct}
        onActions={onActions}
      />
    </ul>,
  )
  return { onAct, onActions }
}

test('at the phone width a reminder is two lines and its actions open in the page sheet', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
  const { onAct, onActions } = row()
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
  expect(screen.queryByRole('button', { name: /^Done/ })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Snooze/ })).not.toBeInTheDocument()
  expect(document.querySelector('dialog')).toBeNull()
  await user.click(screen.getByRole('button', { name: `Actions: ${R.title}` }))
  expect(onActions).toHaveBeenCalledWith(R)
  expect(onAct).not.toHaveBeenCalled()
})

test('on the Mac the row keeps its actions in place and has no Actions button', () => {
  row()
  expect(screen.getByRole('button', { name: `Done: ${R.title}` })).toHaveClass('b', 's')
  expect(screen.queryByRole('button', { name: /^Actions:/ })).not.toBeInTheDocument()
})
