import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { GoogleCalendarOut } from '../api/types.ts'
import { formatClock, formatDay } from '../inbox/steps.ts'
import { stubApi } from '../test/api.ts'
import { GoogleCalendarLine } from './GoogleCalendarLine.tsx'

const NOW = new Date('2026-12-22T12:00:00Z')
const TODAY = '2026-12-22T09:12:00Z'
const YESTERDAY = '2026-12-21T09:12:00Z'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function says(body: Partial<GoogleCalendarOut>, status = 200) {
  return stubApi((call) =>
    call.path === '/v1/google-calendar'
      ? { status, body: { state: 'off', last_ok: null, problem: null, ...body } }
      : undefined,
  )
}

describe('the Google Calendar line', () => {
  test('not connected, or an answer that cannot be had, shows nothing', async () => {
    for (const status of [200, 500]) {
      const { calls } = says({}, status)
      const view = render(<GoogleCalendarLine />)
      await vi.waitFor(() => expect(calls).toHaveLength(1))
      await act(async () => undefined)
      expect(view.container).toBeEmptyDOMElement()
      view.unmount()
    }
  })

  test('an answer in another shape shows nothing and does not take the screen down', async () => {
    for (const body of [[], {}, { state: 'paused' }]) {
      const { calls } = stubApi(() => ({ body }))
      const view = render(<GoogleCalendarLine />)
      await vi.waitFor(() => expect(calls).toHaveLength(1))
      await act(async () => undefined)
      expect(view.container).toBeEmptyDOMElement()
      view.unmount()
    }
  })

  test('up to date says when: the time today, the day otherwise', async () => {
    says({ state: 'ok', last_ok: TODAY })
    const first = render(<GoogleCalendarLine />)
    expect(
      await screen.findByText(`Google Calendar: up to date, ${formatClock(TODAY)}`),
    ).toBeInTheDocument()
    expect(screen.queryByRole('status')).toBeNull()
    first.unmount()
    says({ state: 'ok', last_ok: YESTERDAY })
    render(<GoogleCalendarLine />)
    expect(
      await screen.findByText(`Google Calendar: up to date, ${formatDay(YESTERDAY)}`),
    ).toBeInTheDocument()
  })

  test('connected and nothing sent yet', async () => {
    says({ state: 'waiting' })
    render(<GoogleCalendarLine />)
    expect(
      await screen.findByText(/connected\. the first reminders are on their way/i),
    ).toBeVisible()
  })

  test('a failure that passes by itself says so and gives no command', async () => {
    says({ state: 'failed', last_ok: YESTERDAY, problem: 'no connection' })
    render(<GoogleCalendarLine />)
    const line = await screen.findByRole('status')
    expect(line).toHaveTextContent(
      `Google Calendar could not be updated since ${formatDay(YESTERDAY)}. Reminders already there still ring. Arca tries again by itself.`,
    )
    expect(line.querySelector('code')).toBeNull()
  })

  test('a failure the owner has to fix names the command to run on the Mac', async () => {
    for (const problem of ['wrong secret', 'sign in', 'bad request', 'not set up', 'unknown']) {
      says({ state: 'failed', last_ok: YESTERDAY, problem })
      const view = render(<GoogleCalendarLine />)
      const line = await screen.findByRole('status')
      expect(line).toHaveTextContent('Reminders already there still ring.')
      expect(line.querySelector('code')).toHaveTextContent('uv run vault calendar status --app')
      view.unmount()
    }
  })

  test('a deleted calendar is not said to ring', async () => {
    says({ state: 'failed', last_ok: YESTERDAY, problem: 'calendar missing' })
    render(<GoogleCalendarLine />)
    const line = await screen.findByRole('status')
    expect(line).toHaveTextContent(
      'The Arca calendar is gone from Google Calendar, so its reminders no longer ring.',
    )
    expect(line).not.toHaveTextContent('still ring')
    expect(line.querySelector('code')).toBeInTheDocument()
  })

  test('a first send that failed has no day to name', async () => {
    says({ state: 'failed', last_ok: null, problem: 'busy' })
    render(<GoogleCalendarLine />)
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Google Calendar could not be updated yet. Arca tries again by itself.',
    )
  })
})
