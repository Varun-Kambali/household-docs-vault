// One line on Signed-in devices while the reminders are kept in a Google calendar: when it was
// last brought up to date, or that it could not be and what follows from that. It shows nothing
// when Google Calendar is not connected, or when the answer cannot be had.
import { useCallback, useEffect, useState } from 'react'

import { api } from '../api/client.ts'
import type { GoogleCalendarOut } from '../api/types.ts'
import { useWake } from '../common/useWake.ts'
import { dayKey, formatClock, formatDay } from '../inbox/steps.ts'
import { Icon } from './icons.tsx'

// These pass without the owner; for any other the Mac's command says what to do.
const PASSES = new Set(['busy', 'google error', 'no connection'])

function when(iso: string): string {
  return dayKey(iso) === dayKey(new Date().toISOString()) ? formatClock(iso) : formatDay(iso)
}

export function GoogleCalendarLine() {
  const [found, setFound] = useState<GoogleCalendarOut | null>(null)
  const ask = useCallback(() => {
    api<GoogleCalendarOut>('/v1/google-calendar')
      .then(setFound)
      .catch(() => setFound(null))
  }, [])
  useEffect(ask, [ask])
  useWake(ask)

  const lastOk = found?.last_ok ?? null
  if (found?.state === 'waiting' || (found?.state === 'ok' && lastOk === null))
    return (
      <p className="devices-google">
        Google Calendar is connected. The first reminders are on their way.
      </p>
    )
  if (found?.state === 'ok' && lastOk !== null)
    return <p className="devices-google">Google Calendar: up to date, {when(lastOk)}</p>
  if (found?.state !== 'failed') return null // not connected, or an answer this page does not know
  return (
    <output className="serve-warning">
      <Icon name="cal" />
      <span>
        {found.problem === 'calendar missing'
          ? 'The Arca calendar is gone from Google Calendar, so its reminders no longer ring.'
          : lastOk === null
            ? 'Google Calendar could not be updated yet.'
            : `Google Calendar could not be updated since ${when(lastOk)}. Reminders already there still ring.`}{' '}
        {PASSES.has(found.problem ?? '') ? (
          'Arca tries again by itself.'
        ) : (
          <>
            To see what to do, run <code>uv run vault calendar status --app</code> on the Mac.
          </>
        )}
      </span>
    </output>
  )
}
